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

export function getCustomPricingPath(dbPath) {
  const baseDir = dbPath ? path.dirname(dbPath) : path.join(PROJECT_ROOT, 'data');
  return path.join(baseDir, 'pricing.custom.json');
}

export function loadPricing(pricingPath, customPath) {
  const target = pricingPath || path.join(PROJECT_ROOT, 'config', 'pricing.json');
  const base = fs.existsSync(target)
    ? JSON.parse(fs.readFileSync(target, 'utf8'))
    : { currency: 'USD', unit: 'per_1m_tokens', models: {} };

  const customTarget = customPath || getCustomPricingPath();
  if (fs.existsSync(customTarget)) {
    try {
      const custom = JSON.parse(fs.readFileSync(customTarget, 'utf8'));
      if (custom && typeof custom.models === 'object') {
        base.models = { ...base.models, ...custom.models };
      }
    } catch {
      // Ignore malformed custom pricing override
    }
  }
  return base;
}

export function saveCustomPricing(modelsPatch, customPath) {
  const target = customPath || getCustomPricingPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let existing = { currency: 'USD', unit: 'per_1m_tokens', models: {} };
  if (fs.existsSync(target)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (parsed && typeof parsed.models === 'object') existing = parsed;
    } catch {}
  }

  const nextModels = { ...existing.models };
  for (const [k, v] of Object.entries(modelsPatch || {})) {
    const key = String(k || '').trim().toLowerCase();
    if (!key) continue;
    if (v === null) {
      delete nextModels[key];
    } else if (v && typeof v === 'object') {
      nextModels[key] = {
        input: Math.max(0, Number(v.input) || 0),
        cacheRead: Math.max(0, Number(v.cacheRead ?? v.input) || 0),
        cacheWrite: Math.max(0, Number(v.cacheWrite ?? v.input) || 0),
        output: Math.max(0, Number(v.output) || 0),
      };
    }
  }

  const out = { currency: 'USD', unit: 'per_1m_tokens', models: nextModels };
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, target);
  return out;
}

function isDeepSeekOffPeak(occurredAt) {
  if (!occurredAt) return false;
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return false;
  const dow = d.getUTCDay(); // 0=Sun, 6=Sat
  if (dow === 0 || dow === 6) return true;
  const hour = d.getUTCHours();
  // DeepSeek peak windows: Mon-Fri 01:00-04:00 UTC and 06:00-10:00 UTC
  const inPeak = (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
  return !inPeak;
}

export function estimateCostUsd(model, tokens, pricing, occurredAt = null) {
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

  const totalInput =
    (tokens.input_tokens || 0) +
    (tokens.cache_read_tokens || 0) +
    (tokens.cache_write_tokens || 0);

  let inMult = 1;
  let outMult = 1;
  if (rate.longContextThreshold && totalInput > rate.longContextThreshold) {
    inMult *= rate.longContextInputMultiplier || 1;
    outMult *= rate.longContextOutputMultiplier || 1;
  }
  if (rate.offPeakSchedule === 'deepseek' && isDeepSeekOffPeak(occurredAt)) {
    const m = rate.offPeakMultiplier ?? 0.5;
    inMult *= m;
    outMult *= m;
  }

  const inputCost = ((tokens.input_tokens || 0) / 1_000_000) * (rate.input || 0) * inMult;
  const cacheReadCost = ((tokens.cache_read_tokens || 0) / 1_000_000) * (rate.cacheRead ?? rate.input ?? 0) * inMult;
  const cacheWriteCost = ((tokens.cache_write_tokens || 0) / 1_000_000) * (rate.cacheWrite ?? rate.input ?? 0) * inMult;
  const outputCost = ((tokens.output_tokens || 0) / 1_000_000) * (rate.output || 0) * outMult;

  return Math.round((inputCost + cacheReadCost + cacheWriteCost + outputCost) * 1_000_000) / 1_000_000;
}
