import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

export function expandEnvPath(p) {
  if (typeof p !== 'string') return p;
  return p.replace(/%([^%]+)%/g, (_, key) => {
    if (process.env[key]) return process.env[key];
    if (key.toUpperCase() === 'USERPROFILE') return os.homedir();
    return `%${key}%`;
  });
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const out = Array.isArray(target) ? [...target] : { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function loadConfig(overrides = {}) {
  const defaultPath = path.join(PROJECT_ROOT, 'config', 'ledger.config.json');
  const configPath = process.env.TOKEN_LEDGER_CONFIG || defaultPath;
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const merged = deepMerge(raw, overrides);

  // Resolve paths
  const rawDbPath = process.env.TOKEN_LEDGER_DB || merged.dbPath || 'data/token-ledger.db';
  merged.dbPath = path.isAbsolute(rawDbPath) ? rawDbPath : path.resolve(PROJECT_ROOT, expandEnvPath(rawDbPath));

  const rawExportPath = merged.exportPath || 'public-export/stats.json';
  merged.exportPath = path.isAbsolute(rawExportPath) ? rawExportPath : path.resolve(PROJECT_ROOT, expandEnvPath(rawExportPath));

  if (merged.collectors) {
    for (const c of Object.values(merged.collectors)) {
      if (c && typeof c === 'object') {
        for (const key of ['projectsDir', 'codexDir', 'brainDir', 'stateDbPath', 'logsDir', 'dshDir']) {
          if (typeof c[key] === 'string') {
            c[key] = expandEnvPath(c[key]);
          }
        }
      }
    }
  }

  // Enforce loopback default unless explicitly overridden in tests
  merged.server = merged.server || {};
  merged.server.host = merged.server.host || '127.0.0.1';
  merged.server.port = Number(merged.server.port || 4789);

  merged.proxy = merged.proxy || {};
  merged.proxy.host = merged.proxy.host || '127.0.0.1';
  merged.proxy.port = Number(merged.proxy.port || 4790);
  merged.proxy.upstreams = merged.proxy.upstreams || {};

  return merged;
}

export function loadPricing(pricingPath) {
  const target = pricingPath || path.join(PROJECT_ROOT, 'config', 'pricing.json');
  if (!fs.existsSync(target)) {
    return { currency: 'USD', unit: 'per_1m_tokens', models: {} };
  }
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

export function estimateCostUsd(model, tokens, pricing) {
  if (!model || !pricing || !pricing.models) return null;
  const normalizedModel = String(model).toLowerCase().trim();
  const entries = Object.entries(pricing.models);

  // Exact match first, then longest prefix match
  let rate = pricing.models[normalizedModel];
  if (!rate) {
    let bestKey = '';
    for (const [key, val] of entries) {
      const k = key.toLowerCase();
      if (normalizedModel.startsWith(k) && k.length > bestKey.length) {
        bestKey = k;
        rate = val;
      }
    }
  }
  if (!rate) return null;

  const inputCost = ((tokens.input_tokens || 0) / 1_000_000) * (rate.input || 0);
  const cacheReadCost = ((tokens.cache_read_tokens || 0) / 1_000_000) * (rate.cacheRead ?? rate.input ?? 0);
  const cacheWriteCost = ((tokens.cache_write_tokens || 0) / 1_000_000) * (rate.cacheWrite ?? rate.input ?? 0);
  const outputCost = ((tokens.output_tokens || 0) / 1_000_000) * (rate.output || 0);

  return Math.round((inputCost + cacheReadCost + cacheWriteCost + outputCost) * 1_000_000) / 1_000_000;
}
