import { privateInsights, annotate } from '../core/private-insights.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  estimateCostUsd,
  getCustomPricingPath,
  loadPricing,
  PROJECT_ROOT,
  saveCustomPricing,
} from '../core/config.mjs';
import { normalizeTokens, toLocalDate } from '../core/normalize.mjs';
import { runSync } from '../collectors/registry.mjs';
import { buildStatsSnapshot, writeStatsSnapshot } from '../core/exporter.mjs';
import {
  parseImportPayload,
  importRecords,
  rollbackImportBatch,
  listImportBatches,
} from '../core/importer.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const MAX_BODY_BYTES = 20 * 1024 * 1024; // 20 MB for large CSV/JSON imports

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Payload too large'), { statusCode: 413 });
    }
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 });
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function serveStaticFile(res, staticDir, pathname) {
  const resolvedRoot = path.resolve(staticDir);
  if (!fs.existsSync(resolvedRoot)) {
    sendJson(res, 404, { error: 'Frontend build not found. Run `npm run build:web` first.' });
    return;
  }

  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path' });
    return;
  }

  let filePath = path.resolve(resolvedRoot, '.' + rel);
  if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for routes without file extension
    if (!path.extname(rel)) {
      filePath = path.join(resolvedRoot, 'index.html');
    } else {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const headers = { 'content-type': contentType };
  if (ext === '.html' || ext === '.webmanifest') {
    headers['cache-control'] = 'no-cache, no-store, must-revalidate';
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) sendJson(res, 500, { error: 'Failed to read static asset' });
    else res.end();
  });
  res.writeHead(200, headers);
  stream.pipe(res);
}

export function createLocalServer({ db, config, pricing, staticDir }) {
  const host = config.server?.host || '127.0.0.1';
  const defaultPort = config.server?.port ?? 4789;
  const timezone = config.timezone || 'Asia/Shanghai';
  const resolvedStaticDir = staticDir || path.join(PROJECT_ROOT, 'dist');

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${host}`);
      const pathname = urlObj.pathname;
      const method = req.method || 'GET';

      // Health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          mode: 'live',
          dbPath: db.dbPath,
          proxyPort: config.proxy?.port ?? 4790,
        });
        return;
      }

      if (pathname === '/api/private-insights' && (method === 'GET' || method === 'PUT')) {
        if (method === 'PUT') {
          if (!req.headers['content-type']?.startsWith('application/json')) {
            sendJson(res, 415, { error: '需要 JSON' });
            return;
          }
          annotate(db, await readJsonBody(req));
        }
        sendJson(res, 200, privateInsights(db, config, pricing));
        return;
      }

      // Live dashboard payload
      if (method === 'GET' && pathname === '/api/dashboard') {
        const stats = buildStatsSnapshot(db, config, { includeHidden: true });
        sendJson(res, 200, {
          mode: 'live',
          stats,
          syncRuns: db.listSyncRuns(24),
          importBatches: listImportBatches(db, 30),
          manualEvents: db.listManualEvents(100),
          agentsMeta: db.listAgentMeta(),
          pricing,
          proxyInfo: {
            host: config.proxy?.host || '127.0.0.1',
            port: config.proxy?.port ?? 4790,
            upstreams: Object.entries(config.proxy?.upstreams || {}).map(([alias, u]) => ({
              alias,
              protocol: u.protocol,
              baseUrl: u.baseUrl,
            })),
          },
        });
        return;
      }

      // Pricing GET/PUT
      if (method === 'GET' && pathname === '/api/pricing') {
        sendJson(res, 200, pricing);
        return;
      }

      if (method === 'PUT' && pathname === '/api/pricing') {
        const body = await readJsonBody(req);
        if (!body.models || typeof body.models !== 'object') {
          sendJson(res, 400, { error: 'Missing required field: models' });
          return;
        }
        const customPath = getCustomPricingPath(db.dbPath);
        saveCustomPricing(body.models, customPath);
        const refreshed = loadPricing(undefined, customPath);
        pricing.models = refreshed.models;
        const recalc = db.recalculateCosts(pricing);
        sendJson(res, 200, { ok: true, pricing, recalc });
        return;
      }

      if (method === 'POST' && pathname === '/api/pricing/recalc') {
        const customPath = getCustomPricingPath(db.dbPath);
        const refreshed = loadPricing(undefined, customPath);
        pricing.models = refreshed.models;
        pricing.updatedAt = refreshed.updatedAt;
        pricing.fxCnyPerUsd = refreshed.fxCnyPerUsd;
        const recalc = db.recalculateCosts(pricing);
        const exported = writeStatsSnapshot(db, config);
        sendJson(res, 200, { ok: true, recalc, exportPath: exported.outPath });
        return;
      }

      // Also serve live privacy-sanitized stats.json at /stats.json for easy ?mode=static preview
      if (method === 'GET' && pathname === '/stats.json') {
        const stats = buildStatsSnapshot(db, config, { includeHidden: false });
        sendJson(res, 200, stats);
        return;
      }

      // Trigger sync
      if (method === 'POST' && pathname === '/api/sync') {
        const body = await readJsonBody(req);
        const summary = await runSync({
          db,
          config,
          pricing,
          only: Array.isArray(body.only) ? body.only : null,
          force: Boolean(body.force),
        });
        if (summary.status !== 'ok') {
          sendJson(res, 200, { ...summary, exportPath: null });
          return;
        }
        const exported = writeStatsSnapshot(db, config);
        sendJson(res, 200, { ...summary, exportPath: exported.outPath });
        return;
      }

      // Ingest events (single or batch)
      if (method === 'POST' && pathname === '/api/events') {
        const body = await readJsonBody(req);
        const list = Array.isArray(body) ? body : (Array.isArray(body.events) ? body.events : [body]);
        if (list.length === 0) {
          sendJson(res, 400, { error: 'At least one event is required' });
          return;
        }

        const prepared = [];
        for (const item of list) {
          if (!item || typeof item !== 'object' || typeof item.agent !== 'string' || !item.agent.trim()) {
            sendJson(res, 400, { error: 'Each event must include a non-empty string "agent" field' });
            return;
          }
          const norm = normalizeTokens({
            input: item.input_tokens ?? item.inputTokens ?? item.input,
            cacheRead: item.cache_read_tokens ?? item.cacheReadTokens ?? item.cacheRead,
            cacheWrite: item.cache_write_tokens ?? item.cacheWriteTokens ?? item.cacheWrite,
            output: item.output_tokens ?? item.outputTokens ?? item.output,
            reasoning: item.reasoning_tokens ?? item.reasoningTokens ?? item.reasoning,
            mode: item.mode || 'disjoint',
          });
          if (norm.total_tokens <= 0) {
            sendJson(res, 400, { error: 'Each event must have positive total_tokens' });
            return;
          }
          const occurredAt = item.occurred_at || new Date().toISOString();
          const model = item.model || 'unknown';
          const provider = item.provider || 'custom';
          prepared.push({
            event_key: item.event_key || `ingest:${crypto.randomUUID()}`,
            occurred_at: occurredAt,
            local_date: item.local_date || toLocalDate(occurredAt, timezone),
            agent: item.agent.trim(),
            agent_display_name: item.agent_display_name || config.agents?.[item.agent]?.displayName || item.agent.trim(),
            source: 'api-ingest',
            provider,
            model,
            ...norm,
            estimated_cost_usd:
              item.estimated_cost_usd !== undefined
                ? item.estimated_cost_usd
                : estimateCostUsd(model, norm, pricing, occurredAt, { provider }),
            note: item.note ?? null,
          });
        }

        const resUpsert = db.upsertEvents(prepared);
        sendJson(res, 200, resUpsert);
        return;
      }

      // Create manual event
      if (method === 'POST' && pathname === '/api/manual') {
        const body = await readJsonBody(req);
        if (typeof body.agent !== 'string' || !body.agent.trim()) {
          sendJson(res, 400, { error: 'Missing required field: agent' });
          return;
        }
        const norm = normalizeTokens({
          input: body.input_tokens,
          cacheRead: body.cache_read_tokens,
          cacheWrite: body.cache_write_tokens,
          output: body.output_tokens,
          reasoning: body.reasoning_tokens,
          mode: 'disjoint',
        });
        if (norm.total_tokens <= 0) {
          sendJson(res, 400, { error: 'Total tokens must be greater than 0' });
          return;
        }
        const occurredAt = body.occurred_at || (body.local_date ? `${body.local_date}T12:00:00Z` : new Date().toISOString());
        const isDateOnly = !body.occurred_at && Boolean(body.local_date);
        const model = body.model || 'unknown';
        const provider = body.provider || 'custom';
        const row = db.createManualEvent(
          {
            occurred_at: occurredAt,
            local_date: body.local_date || toLocalDate(occurredAt, timezone),
            agent: body.agent.trim(),
            agent_display_name: body.agent_display_name || body.agent.trim(),
            provider,
            model,
            ...norm,
            estimated_cost_usd:
              body.estimated_cost_usd !== undefined && body.estimated_cost_usd !== null && body.estimated_cost_usd !== ''
                ? Number(body.estimated_cost_usd)
                : estimateCostUsd(model, norm, pricing, isDateOnly ? null : occurredAt, {
                    provider,
                    skipLongContext: true,
                  }),
            note: body.note ?? null,
          },
          timezone
        );
        sendJson(res, 201, row);
        return;
      }

      // Update / delete manual event
      const manualMatch = pathname.match(/^\/api\/manual\/(\d+)$/);
      if (manualMatch) {
        const id = Number(manualMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = db.updateManualEvent(id, body, timezone, pricing);
          if (!updated) {
            sendJson(res, 404, { error: 'Manual event not found' });
            return;
          }
          sendJson(res, 200, updated);
          return;
        }
        if (method === 'DELETE') {
          const ok = db.deleteManualEvent(id);
          if (!ok) {
            sendJson(res, 404, { error: 'Manual event not found (automatic events cannot be deleted here)' });
            return;
          }
          sendJson(res, 200, { ok: true, deletedId: id });
          return;
        }
      }

      // Import records
      if (method === 'POST' && pathname === '/api/import') {
        const body = await readJsonBody(req);
        if (!body.content || typeof body.content !== 'string') {
          sendJson(res, 400, { error: 'Missing required field: content' });
          return;
        }
        const parsed = parseImportPayload(body.content, body.format || 'auto');
        const resImport = importRecords(db, parsed.records, {
          format: parsed.format,
          strategy: body.strategy || 'skip-overlap',
          mode: body.mode === 'inclusive-input' ? 'inclusive-input' : 'disjoint',
          fileName: body.fileName || null,
          pricing,
          timezone,
        });
        sendJson(res, 200, resImport);
        return;
      }

      // Rollback import batch
      const rbMatch = pathname.match(/^\/api\/import\/([^/]+)\/rollback$/);
      if (method === 'POST' && rbMatch) {
        const batchId = decodeURIComponent(rbMatch[1]);
        const rb = rollbackImportBatch(db, batchId);
        sendJson(res, 200, rb);
        return;
      }

      // Update agent metadata
      const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
      if (method === 'PATCH' && agentMatch) {
        const agentId = decodeURIComponent(agentMatch[1]);
        const body = await readJsonBody(req);
        const updated = db.upsertAgentMeta(agentId, body);
        sendJson(res, 200, updated);
        return;
      }

      // Export static snapshot (restrict custom outPath to project directory or configured exportPath)
      if (method === 'POST' && pathname === '/api/export') {
        const body = await readJsonBody(req);
        let targetOut = config.exportPath;
        if (body.outPath) {
          const resolved = path.resolve(PROJECT_ROOT, String(body.outPath));
          const allowedRoot = path.resolve(PROJECT_ROOT);
          const allowedDefault = path.resolve(config.exportPath);
          if (
            resolved !== allowedDefault &&
            !resolved.startsWith(allowedRoot + path.sep)
          ) {
            sendJson(res, 400, { error: 'outPath must be within project directory' });
            return;
          }
          targetOut = resolved;
        }
        const out = writeStatsSnapshot(db, config, targetOut);
        sendJson(res, 200, {
          ok: true,
          outPath: out.outPath,
          totalTokens: out.snapshot.summary.totalTokens,
          generatedAt: out.snapshot.generatedAt,
        });
        return;
      }

      // Safe DB backup
      if (method === 'POST' && pathname === '/api/backup') {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const dest = path.join(path.dirname(db.dbPath), 'backups', `token-ledger-${stamp}.db`);
        const backupPath = db.safeBackupDb(dest);
        sendJson(res, 200, { ok: true, backupPath });
        return;
      }

      // Static frontend serving
      if (method === 'GET') {
        serveStaticFile(res, resolvedStaticDir, pathname);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = err?.statusCode || 500;
      sendJson(res, status, { error: err?.message || String(err) });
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
