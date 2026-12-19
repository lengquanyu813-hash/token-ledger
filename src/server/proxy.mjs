import crypto from 'node:crypto';
import http from 'node:http';
import { estimateCostUsd } from '../core/config.mjs';
import { normalizeTokens, toLocalDate } from '../core/normalize.mjs';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'content-encoding',
]);

export function extractUsageFromResponse(protocol, payload, fallbackModel = 'unknown') {
  if (!payload || typeof payload !== 'object') return null;

  if (protocol === 'openai') {
    const usage = payload.usage || payload.response?.usage;
    if (!usage || typeof usage !== 'object') return null;
    const model = payload.model || payload.response?.model || fallbackModel;
    const rawInput = usage.prompt_tokens ?? usage.input_tokens ?? 0;
    const cacheRead =
      usage.prompt_tokens_details?.cached_tokens ??
      usage.input_tokens_details?.cached_tokens ??
      usage.prompt_cache_hit_tokens ??
      0;
    const cacheWrite =
      usage.prompt_tokens_details?.cache_write_tokens ??
      usage.input_tokens_details?.cache_write_tokens ??
      usage.cache_creation_input_tokens ??
      0;
    const output = usage.completion_tokens ?? usage.output_tokens ?? 0;
    const reasoning =
      usage.completion_tokens_details?.reasoning_tokens ??
      usage.output_tokens_details?.reasoning_tokens ??
      0;
    const tokens = normalizeTokens({
      input: rawInput,
      cacheRead,
      cacheWrite,
      output,
      reasoning,
      mode: 'inclusive-input',
    });
    return tokens.total_tokens > 0 ? { model, tokens } : null;
  }

  if (protocol === 'anthropic') {
    const usage = payload.usage || payload.message?.usage;
    if (!usage || typeof usage !== 'object') return null;
    const model = payload.model || payload.message?.model || fallbackModel;
    const tokens = normalizeTokens({
      input: usage.input_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
      reasoning: 0,
      mode: 'disjoint',
    });
    return tokens.total_tokens > 0 ? { model, tokens } : null;
  }

  if (protocol === 'gemini') {
    const meta = payload.usageMetadata;
    if (!meta || typeof meta !== 'object') return null;
    const model = payload.modelVersion || fallbackModel;
    const thoughts = Number(meta.thoughtsTokenCount) || 0;
    const candidates = Number(meta.candidatesTokenCount) || 0;
    // Gemini API candidatesTokenCount excludes thoughtsTokenCount, while both are billed as output tokens
    const tokens = normalizeTokens({
      input: meta.promptTokenCount ?? 0,
      cacheRead: meta.cachedContentTokenCount ?? 0,
      cacheWrite: 0,
      output: candidates + thoughts,
      reasoning: thoughts,
      mode: 'inclusive-input',
    });
    return tokens.total_tokens > 0 ? { model, tokens } : null;
  }

  return null;
}

function createSseAccumulator(protocol, fallbackModel) {
  let lineBuffer = '';
  let model = fallbackModel;
  let anthropicUsage = {
    input_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    output_tokens: 0,
  };
  let latestExtracted = null;

  function processLine(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    let obj;
    try {
      obj = JSON.parse(dataStr);
    } catch {
      return;
    }

    if (obj.model) model = obj.model;
    if (obj.message?.model) model = obj.message.model;
    if (obj.modelVersion) model = obj.modelVersion;

    if (protocol === 'anthropic') {
      if (obj.type === 'message_start' && obj.message?.usage) {
        const u = obj.message.usage;
        anthropicUsage.input_tokens = Math.max(anthropicUsage.input_tokens, Number(u.input_tokens) || 0);
        anthropicUsage.cache_read_input_tokens = Math.max(
          anthropicUsage.cache_read_input_tokens,
          Number(u.cache_read_input_tokens) || 0
        );
        anthropicUsage.cache_creation_input_tokens = Math.max(
          anthropicUsage.cache_creation_input_tokens,
          Number(u.cache_creation_input_tokens) || 0
        );
        anthropicUsage.output_tokens = Math.max(anthropicUsage.output_tokens, Number(u.output_tokens) || 0);
      } else if (obj.type === 'message_delta' && obj.usage) {
        const u = obj.usage;
        if (u.input_tokens !== undefined) {
          anthropicUsage.input_tokens = Math.max(anthropicUsage.input_tokens, Number(u.input_tokens) || 0);
        }
        if (u.cache_read_input_tokens !== undefined) {
          anthropicUsage.cache_read_input_tokens = Math.max(
            anthropicUsage.cache_read_input_tokens,
            Number(u.cache_read_input_tokens) || 0
          );
        }
        if (u.cache_creation_input_tokens !== undefined) {
          anthropicUsage.cache_creation_input_tokens = Math.max(
            anthropicUsage.cache_creation_input_tokens,
            Number(u.cache_creation_input_tokens) || 0
          );
        }
        anthropicUsage.output_tokens = Math.max(anthropicUsage.output_tokens, Number(u.output_tokens) || 0);
      }
      const tokens = normalizeTokens({
        input: anthropicUsage.input_tokens,
        cacheRead: anthropicUsage.cache_read_input_tokens,
        cacheWrite: anthropicUsage.cache_creation_input_tokens,
        output: anthropicUsage.output_tokens,
        mode: 'disjoint',
      });
      if (tokens.total_tokens > 0) {
        latestExtracted = { model, tokens };
      }
      return;
    }

    const extracted = extractUsageFromResponse(protocol, obj, model);
    if (extracted) {
      latestExtracted = extracted;
    }
  }

  return {
    push(chunkText) {
      lineBuffer += chunkText;
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const l of lines) processLine(l);
    },
    finish() {
      if (lineBuffer.trim()) processLine(lineBuffer);
      return latestExtracted;
    },
  };
}

function buildForwardHeaders(reqHeaders) {
  const out = {};
  for (const [k, v] of Object.entries(reqHeaders)) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk) || lk === 'x-token-agent' || lk === 'accept-encoding') continue;
    if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  // Request uncompressed upstream payloads so SSE/JSON parsing works reliably
  out['accept-encoding'] = 'identity';
  return out;
}

function extractGeminiModelFromPath(restPath) {
  const m = restPath.match(/models\/([^/:?]+)/i);
  return m ? m[1] : 'unknown';
}

export function createProxyServer({ db, config, pricing }) {
  const host = config.proxy?.host || '127.0.0.1';
  const defaultPort = config.proxy?.port ?? 4790;
  const timezone = config.timezone || 'Asia/Shanghai';

  function recordUsage(agent, provider, model, tokens) {
    try {
      const occurredAt = new Date().toISOString();
      db.upsertEvents([
        {
          event_key: `proxy:${crypto.randomUUID()}`,
          occurred_at: occurredAt,
          local_date: toLocalDate(occurredAt, timezone),
          agent,
          agent_display_name: config.agents?.[agent]?.displayName || agent,
          source: 'api-proxy',
          provider,
          model: model || 'unknown',
          ...tokens,
          estimated_cost_usd: estimateCostUsd(model, tokens, pricing, occurredAt, { provider }),
        },
      ]);
    } catch {
      // Never break proxied API response on local DB write error
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${host}`);
      if (urlObj.pathname === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: 'token-ledger-proxy' }));
        return;
      }

      const match = urlObj.pathname.match(/^\/proxy\/([^/]+)\/([^/]+)(\/.*)?$/);
      if (!match) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'Invalid proxy route. Expected /proxy/<agent>/<upstream>/<provider-path>',
          })
        );
        return;
      }

      const pathAgent = decodeURIComponent(match[1]);
      const headerAgent = req.headers['x-token-agent'] ? String(req.headers['x-token-agent']).trim() : '';
      const agent = headerAgent || pathAgent;
      const upstreamAlias = decodeURIComponent(match[2]);
      const restPath = (match[3] || '/') + urlObj.search;

      const upstreamCfg = config.proxy?.upstreams?.[upstreamAlias];
      if (!upstreamCfg || !upstreamCfg.baseUrl) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: `Unknown upstream alias: ${upstreamAlias}. Configure it in config/ledger.config.json`,
          })
        );
        return;
      }

      const chunks = [];
      for await (const c of req) chunks.push(c);
      const originalBodyBuf = Buffer.concat(chunks);
      let forwardBodyBuf = originalBodyBuf;
      let injectedStreamUsage = false;
      let reqModel = upstreamCfg.protocol === 'gemini' ? extractGeminiModelFromPath(restPath) : 'unknown';

      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (originalBodyBuf.length > 0 && contentType.includes('application/json')) {
        try {
          const parsedBody = JSON.parse(originalBodyBuf.toString('utf8'));
          if (parsedBody.model) reqModel = parsedBody.model;
          if (
            upstreamCfg.protocol === 'openai' &&
            upstreamCfg.injectStreamUsage === true &&
            parsedBody.stream === true &&
            restPath.includes('chat/completions') &&
            !parsedBody.stream_options
          ) {
            const mutated = { ...parsedBody, stream_options: { include_usage: true } };
            forwardBodyBuf = Buffer.from(JSON.stringify(mutated), 'utf8');
            injectedStreamUsage = true;
          }
        } catch {
          // Leave non-JSON body untouched
        }
      }

      const targetUrl = `${upstreamCfg.baseUrl.replace(/\/+$/, '')}${restPath.startsWith('/') ? '' : '/'}${restPath}`;
      const fwdHeaders = buildForwardHeaders(req.headers);

      async function sendUpstream(bodyToSend) {
        const init = {
          method: req.method,
          headers: fwdHeaders,
        };
        if (req.method !== 'GET' && req.method !== 'HEAD' && bodyToSend.length > 0) {
          init.body = bodyToSend;
        }
        return fetch(targetUrl, init);
      }

      let upstreamRes = await sendUpstream(forwardBodyBuf);

      // Automatic HTTP 400 fallback if an OpenAI-compatible relay rejects stream_options
      if (injectedStreamUsage && upstreamRes.status === 400) {
        const errText = await upstreamRes.text();
        if (/stream_options|include_usage/i.test(errText)) {
          upstreamRes = await sendUpstream(originalBodyBuf);
        } else {
          const outHeaders = { 'content-type': upstreamRes.headers.get('content-type') || 'application/json' };
          res.writeHead(400, outHeaders);
          res.end(errText);
          return;
        }
      }

      const respHeaders = {};
      upstreamRes.headers.forEach((v, k) => {
        if (!HOP_BY_HOP.has(k.toLowerCase())) respHeaders[k] = v;
      });
      const respContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();

      if (respContentType.includes('text/event-stream') && upstreamRes.body) {
        res.writeHead(upstreamRes.status, respHeaders);
        const acc = createSseAccumulator(upstreamCfg.protocol, reqModel);
        const decoder = new TextDecoder('utf-8');
        const reader = upstreamRes.body.getReader();
        const onClientClose = () => {
          reader.cancel().catch(() => {});
        };
        res.once('close', onClientClose);

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!res.writableEnded) res.write(Buffer.from(value));
            acc.push(decoder.decode(value, { stream: true }));
          }
          acc.push(decoder.decode());
        } finally {
          res.off('close', onClientClose);
          if (!res.writableEnded) res.end();
        }

        if (upstreamRes.ok) {
          const extracted = acc.finish();
          if (extracted) {
            recordUsage(agent, upstreamAlias, extracted.model, extracted.tokens);
          }
        }
        return;
      }

      // Non-streaming response
      const respBuf = Buffer.from(await upstreamRes.arrayBuffer());
      res.writeHead(upstreamRes.status, respHeaders);
      res.end(respBuf);

      if (upstreamRes.ok && respContentType.includes('application/json')) {
        try {
          const json = JSON.parse(respBuf.toString('utf8'));
          const extracted = extractUsageFromResponse(upstreamCfg.protocol, json, reqModel);
          if (extracted) {
            recordUsage(agent, upstreamAlias, extracted.model, extracted.tokens);
          }
        } catch {
          // Ignore malformed JSON responses
        }
      }
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `Proxy error: ${err?.message || String(err)}` }));
      } else {
        res.end();
      }
    }
  });

  return {
    server,
    start(port = defaultPort) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const addr = server.address();
          resolve({ host, port: addr.port });
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
