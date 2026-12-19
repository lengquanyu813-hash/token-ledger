import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { openLedgerDb } from '../src/core/db.mjs';
import { loadConfig, loadPricing } from '../src/core/config.mjs';
import { createProxyServer } from '../src/server/proxy.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-proxy-'));
}

function startMockUpstream(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

describe('Local multi-upstream transparent API proxy', () => {
  it('rejects unknown upstream alias with 404 (SSRF protection) and proxies OpenAI/DeepSeek non-streaming, split-chunk SSE, 400 stream_options fallback, Anthropic, and Gemini', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    let proxy = null;
    let upstream = null;
    let strictUpstreamCalls = 0;

    try {
      upstream = await startMockUpstream(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const bodyText = Buffer.concat(chunks).toString('utf8');
        const body = bodyText ? JSON.parse(bodyText) : {};

        // 1. DeepSeek / OpenAI non-streaming
        if (req.url === '/v1/chat/completions' && !body.stream) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-1',
              model: 'deepseek-chat',
              choices: [{ message: { role: 'assistant', content: 'hi' } }],
              usage: {
                prompt_tokens: 1000,
                prompt_tokens_details: { cached_tokens: 400 },
                completion_tokens: 250,
                completion_tokens_details: { reasoning_tokens: 50 },
                total_tokens: 1250,
              },
            })
          );
          return;
        }

        // 2. OpenAI SSE streaming with deliberately split TCP chunks
        if (req.url === '/v1/chat/completions' && body.stream && req.headers['x-test-mode'] === 'sse-split') {
          assert.equal(body.stream_options?.include_usage, true);
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          const fullSse =
            'data: {"id":"cmpl-2","model":"gpt-5","choices":[{"delta":{"content":"hel"}}]}\n\n' +
            'data: {"id":"cmpl-2","model":"gpt-5","choices":[],"usage":{"prompt_tokens":800,"prompt_tokens_details":{"cached_tokens":300},"completion_tokens":120,"total_tokens":920}}\n\n' +
            'data: [DONE]\n\n';
          // Split right inside the JSON usage frame
          const mid = Math.floor(fullSse.length * 0.6);
          res.write(fullSse.slice(0, mid));
          setTimeout(() => {
            res.write(fullSse.slice(mid));
            res.end();
          }, 15);
          return;
        }

        // 3. Strict relay rejecting stream_options with HTTP 400
        if (req.url === '/v1/chat/completions' && body.stream && req.headers['x-test-mode'] === 'reject-stream-options') {
          strictUpstreamCalls++;
          if (body.stream_options) {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Unknown parameter: stream_options' } }));
            return;
          }
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end('data: {"id":"cmpl-3","model":"custom-relay","choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
          return;
        }

        // 4. Anthropic SSE streaming (message_start + message_delta)
        if (req.url === '/v1/messages' && body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_ant_1","model":"claude-sonnet-4","usage":{"input_tokens":500,"cache_creation_input_tokens":100,"cache_read_input_tokens":200,"output_tokens":1}}}\n\n'
          );
          res.write(
            'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":180}}\n\n'
          );
          res.end();
          return;
        }

        // 5. Gemini non-streaming generateContent (gzip-compressed upstream body to test content-encoding stripping)
        if (req.url.includes(':generateContent')) {
          const payload = JSON.stringify({
            modelVersion: 'gemini-2.5-pro',
            usageMetadata: {
              promptTokenCount: 2000,
              cachedContentTokenCount: 600,
              candidatesTokenCount: 400,
              thoughtsTokenCount: 100,
            },
          });
          res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
          res.end(zlib.gzipSync(Buffer.from(payload, 'utf8')));
          return;
        }

        res.writeHead(404);
        res.end('not found');
      });

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({
        proxy: {
          host: '127.0.0.1',
          port: 0,
          upstreams: {
            deepseek: { baseUrl: upstream.url, protocol: 'openai', injectStreamUsage: true },
            openai: { baseUrl: upstream.url, protocol: 'openai', injectStreamUsage: true },
            anthropic: { baseUrl: upstream.url, protocol: 'anthropic', injectStreamUsage: false },
            gemini: { baseUrl: upstream.url, protocol: 'gemini', injectStreamUsage: false },
          },
        },
      });
      const pricing = loadPricing();
      proxy = createProxyServer({ db: ledger, config, pricing });
      const { host, port } = await proxy.start(0);
      assert.equal(host, '127.0.0.1');
      const base = `http://${host}:${port}`;

      // 1. Unknown upstream alias -> 404
      const badRes = await fetch(`${base}/proxy/my-bot/evil-host/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(badRes.status, 404);

      // 2. DeepSeek non-streaming
      const r1 = await fetch(`${base}/proxy/research-bot/deepseek/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(r1.status, 200);
      const j1 = await r1.json();
      assert.equal(j1.id, 'chatcmpl-1');

      // 3. OpenAI split-chunk SSE
      const r2 = await fetch(`${base}/proxy/coder-bot/openai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-mode': 'sse-split' },
        body: JSON.stringify({ model: 'gpt-5', stream: true, messages: [] }),
      });
      assert.equal(r2.status, 200);
      const sseText = await r2.text();
      assert.ok(sseText.includes('[DONE]'));

      // 4. HTTP 400 stream_options fallback retry
      const r3 = await fetch(`${base}/proxy/relay-bot/openai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-mode': 'reject-stream-options' },
        body: JSON.stringify({ model: 'custom-relay', stream: true, messages: [] }),
      });
      assert.equal(r3.status, 200);
      assert.equal(strictUpstreamCalls, 2);
      assert.ok((await r3.text()).includes('custom-relay'));

      // 5. Anthropic SSE
      const r4 = await fetch(`${base}/proxy/claude-script/anthropic/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-sonnet-4', stream: true, messages: [] }),
      });
      assert.equal(r4.status, 200);
      await r4.text();

      // 6. Gemini non-streaming (compressed upstream body must NOT keep stale content-encoding header)
      const r5 = await fetch(`${base}/proxy/gemini-script/gemini/v1beta/models/gemini-2.5-pro:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [] }),
      });
      assert.equal(r5.status, 200);
      assert.equal(r5.headers.get('content-encoding'), null);
      const j5 = await r5.json();
      assert.equal(j5.modelVersion, 'gemini-2.5-pro');

      // Verify persisted usage_events
      const rows = ledger.db.prepare('SELECT * FROM usage_events ORDER BY id ASC').all();
      assert.equal(rows.length, 4); // deepseek, openai sse, anthropic sse, gemini (relay-bot had no usage field)

      const byAgent = Object.fromEntries(rows.map((r) => [r.agent, r]));
      assert.equal(byAgent['research-bot'].input_tokens, 600);
      assert.equal(byAgent['research-bot'].cache_read_tokens, 400);
      assert.equal(byAgent['research-bot'].output_tokens, 250);
      assert.equal(byAgent['research-bot'].reasoning_tokens, 50);
      assert.equal(byAgent['research-bot'].total_tokens, 1250);

      assert.equal(byAgent['coder-bot'].input_tokens, 500);
      assert.equal(byAgent['coder-bot'].cache_read_tokens, 300);
      assert.equal(byAgent['coder-bot'].output_tokens, 120);
      assert.equal(byAgent['coder-bot'].total_tokens, 920);

      assert.equal(byAgent['claude-script'].input_tokens, 500);
      assert.equal(byAgent['claude-script'].cache_write_tokens, 100);
      assert.equal(byAgent['claude-script'].cache_read_tokens, 200);
      assert.equal(byAgent['claude-script'].output_tokens, 180);
      assert.equal(byAgent['claude-script'].total_tokens, 980);

      assert.equal(byAgent['gemini-script'].input_tokens, 1400);
      assert.equal(byAgent['gemini-script'].cache_read_tokens, 600);
      assert.equal(byAgent['gemini-script'].output_tokens, 500);
      assert.equal(byAgent['gemini-script'].reasoning_tokens, 100);
      assert.equal(byAgent['gemini-script'].total_tokens, 2500);
      // Verify Gemini thinking tokens are billed at the output token rate
      // gemini-2.5-pro: 1400/1M * 1.25 + 600/1M * 0.31 + 500/1M * 10 = 0.00175 + 0.000186 + 0.005 = 0.006936
      assert.equal(byAgent['gemini-script'].estimated_cost_usd, 0.006936);
    } finally {
      if (proxy) await proxy.stop();
      if (upstream) await upstream.close();
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
