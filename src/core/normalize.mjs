import crypto from 'node:crypto';

function toNonNegInt(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/**
 * Normalize raw token counts into mutually-exclusive fields where:
 * total_tokens = input_tokens + cache_read_tokens + cache_write_tokens + output_tokens
 * reasoning_tokens is a sub-metric of output_tokens and is NOT added again into total_tokens.
 */
export function normalizeTokens(raw = {}) {
  const mode = raw.mode || 'disjoint';
  const cacheRead = toNonNegInt(raw.cacheRead ?? raw.cache_read_tokens ?? raw.cached_input_tokens ?? 0);
  const cacheWrite = toNonNegInt(raw.cacheWrite ?? raw.cache_write_tokens ?? raw.cache_creation_input_tokens ?? raw.cache_write_input_tokens ?? 0);
  const rawInput = toNonNegInt(raw.input ?? raw.input_tokens ?? raw.prompt_tokens ?? 0);
  const output = toNonNegInt(raw.output ?? raw.output_tokens ?? raw.completion_tokens ?? 0);
  const reasoning = toNonNegInt(raw.reasoning ?? raw.reasoning_tokens ?? raw.reasoning_output_tokens ?? 0);

  const input = mode === 'inclusive-input'
    ? Math.max(0, rawInput - cacheRead - cacheWrite)
    : rawInput;

  const total = input + cacheRead + cacheWrite + output;

  return {
    input_tokens: input,
    cache_read_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
    output_tokens: output,
    reasoning_tokens: reasoning,
    total_tokens: total,
  };
}

/**
 * Convert an ISO timestamp (or Date/epoch ms) into YYYY-MM-DD in the given IANA timezone.
 */
export function toLocalDate(input, timezone = 'Asia/Shanghai') {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

export function sha256Short(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}
