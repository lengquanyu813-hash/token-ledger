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
        const mergedModels = { ...base.models };
        for (const [k, v] of Object.entries(custom.models)) {
          if (v && typeof v === 'object') {
            // Preserve base tiered/off-peak rules when user customizes base rates
            mergedModels[k] = mergedModels[k] && typeof mergedModels[k] === 'object'
              ? { ...mergedModels[k], ...v }
              : { ...v };
          }
        }
        base.models = mergedModels;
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

// Statutory Chinese public holidays (Asia/Shanghai dates) where DeepSeek official API applies all-day off-peak rates
const CN_PUBLIC_HOLIDAYS = new Set([
  // 2025
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02', '2025-02-03', '2025-02-04',
  '2025-04-04', '2025-04-05', '2025-04-06',
  '2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-05-05',
  '2025-05-31', '2025-06-01', '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-04', '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08',
  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
  // 2027 (fixed statutory dates)
  '2027-01-01', '2027-04-05', '2027-05-01', '2027-10-01', '2027-10-02', '2027-10-03',
]);

function toShanghaiDate(d) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${day}`;
}

function isOffPeakForSchedule(schedule, occurredAt, pricing = null) {
  if (!schedule || !occurredAt) return false;
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return false;
  const hour = d.getUTCHours();

  if (schedule === 'deepseek') {
    const dow = d.getUTCDay(); // 0=Sun, 6=Sat
    if (dow === 0 || dow === 6) return true;
    const shanghaiDate = toShanghaiDate(d);
    if (CN_PUBLIC_HOLIDAYS.has(shanghaiDate)) return true;
    if (Array.isArray(pricing?.cnPublicHolidays) && pricing.cnPublicHolidays.includes(shanghaiDate)) {
      return true;
    }
    // DeepSeek official API peak windows: Mon-Fri 01:00-04:00 UTC and 06:00-10:00 UTC (excluding Chinese public holidays)
    const inPeak = (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
    return !inPeak;
  }

  if (schedule === 'bailian-intl') {
    // Alibaba Cloud Model Studio (International) peak: daily 08:00-22:00 UTC+8 (00:00-14:00 UTC)
    // Off-peak: 22:00-08:00 UTC+8 (14:00-24:00 UTC)
    return hour >= 14;
  }

  return false;
}

export function estimateCostUsd(model, tokens, pricing, occurredAt = null, options = {}) {
  if (!model || !pricing || !pricing.models) return null;
  const normalizedModel = String(model).toLowerCase().trim();
  if (!normalizedModel || normalizedModel === 'unknown') return null;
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
  if (!options?.skipLongContext && rate.longContextThreshold && totalInput > rate.longContextThreshold) {
    inMult *= rate.longContextInputMultiplier || 1;
    outMult *= rate.longContextOutputMultiplier || 1;
  }

  const providerKey = options?.provider ? String(options.provider).toLowerCase().trim() : '';
  const providerSched = providerKey && rate.providerSchedules ? rate.providerSchedules[providerKey] : null;
  const effectiveSchedule = providerSched?.offPeakSchedule ?? rate.offPeakSchedule;
  const effectiveOffPeakMult = providerSched?.offPeakMultiplier ?? rate.offPeakMultiplier ?? 0.5;
  if (effectiveSchedule && isOffPeakForSchedule(effectiveSchedule, occurredAt, pricing)) {
    inMult *= effectiveOffPeakMult;
    outMult *= effectiveOffPeakMult;
  }

  const totalCacheWrite = tokens.cache_write_tokens || 0;
  const cw1h = Math.min(totalCacheWrite, Math.max(0, Number(options?.cacheWrite1hTokens) || 0));
  const cw5m = Math.max(0, totalCacheWrite - cw1h);
  const cw5mRate = rate.cacheWrite ?? rate.input ?? 0;
  const cw1hRate = rate.cacheWrite1h ?? cw5mRate;

  const inputCost = ((tokens.input_tokens || 0) / 1_000_000) * (rate.input || 0) * inMult;
  const cacheReadCost = ((tokens.cache_read_tokens || 0) / 1_000_000) * (rate.cacheRead ?? rate.input ?? 0) * inMult;
  const cacheWriteCost =
    ((cw5m / 1_000_000) * cw5mRate + (cw1h / 1_000_000) * cw1hRate) * inMult;
  const outputCost = ((tokens.output_tokens || 0) / 1_000_000) * (rate.output || 0) * outMult;

  return Math.round((inputCost + cacheReadCost + cacheWriteCost + outputCost) * 1_000_000) / 1_000_000;
}
