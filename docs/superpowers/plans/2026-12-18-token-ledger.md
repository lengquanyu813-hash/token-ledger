# Token Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `token-ledger`, a stable, zero-friction, long-term AI Agent token recorder with SQLite persistence, verified local agent collectors (Claude Code, Codex, Antigravity, Cursor), a multi-upstream local API proxy and REST ingest API, overlap-safe import/rollback, Windows Task Scheduler silent sync, and a dual-mode interactive Web UI that exports a privacy-safe static website bundle for later deployment with Codex.

**Architecture:** The backend runs as zero-native-dependency ESM on Node 24 using built-in `node:sqlite` (`DatabaseSync`), `node:zlib` (`zstdDecompressSync`), `node:http`, and `node:test`. All token sources normalize into mutually exclusive token columns in a single WAL-mode SQLite master ledger (`data/token-ledger.db`) keyed by deterministic `event_key`, then export a privacy-sanitized `public-export/stats.json` consumed identically by both the local live server (`127.0.0.1:4789`) and the static website bundle (`dist-static/`).

**Tech Stack:** Node.js 24+ (ESM, `node:sqlite`, `node:zlib`, `node:http`, `node:test`), Vite + React 19 + TypeScript (frontend with custom responsive SVG visualizations and CSS variables), PowerShell 5.1 (Windows Task Scheduler automation).

**Spec:** `docs/superpowers/specs/2026-12-18-token-ledger-design.md`

## Global Constraints

- Target repository path: `%USERPROFILE%\.gemini\antigravity\scratch\token-ledger` (must handle Windows non-ASCII / CJK user paths safely everywhere).
- Backend runtime: Node 24 ESM with zero native C++ addon dependencies (use `node:sqlite` and `node:zlib` `zstdDecompressSync`).
- Unified mutually-exclusive token invariant: `total_tokens = input_tokens + cache_read_tokens + cache_write_tokens + output_tokens`; `reasoning_tokens` is a sub-metric of `output_tokens` and MUST NOT be added again into `total_tokens`.
- Network isolation: `serve` (`127.0.0.1:4789`) and `proxy` (`127.0.0.1:4790`) MUST bind strictly to `127.0.0.1`.
- Proxy SSRF safety: only configured named upstream aliases (`/proxy/<agent>/<upstream>/<path>`) are allowed; never forward arbitrary URLs from request headers.
- Privacy boundary: `stats.json` MUST NEVER contain prompts, code, conversation titles, local file paths, repository names, `session_hash`, `note`, or API keys, and MUST exclude rows where `superseded_by_batch_id IS NOT NULL` or agents with `include_in_export = 0`.
- Read-only safety on external SQLite DBs: never open Cursor/Codex SQLite files directly in writable mode; copy DB + `-wal`/`-shm` sidecars to a temp directory and clean up in `finally`.
- Pricing is optional and non-blocking: unknown models record tokens with `estimated_cost_usd = null`.

## Review Focus

1. **Mid-write truncated/malformed JSONL lines** when Claude Code or Antigravity is actively writing during background `sync` — collector must skip only the bad line, ingest all valid lines, and exit cleanly without aborting other files (pinned in Task 2).
2. **Codex `.jsonl.zst` repeated or reset `total_token_usage` events** — collector must compute strictly positive monotonic deltas, clamp non-increasing resets without negative tokens, and never double-count repeated identical totals (pinned in Task 2).
3. **Locked external SQLite DBs with active `-wal` / `-shm` sidecars** (Cursor `state.vscdb`, Codex `state_5.sqlite`) — temp snapshot copy helper must include `-wal` and `-shm` if present, open read-only, and remove temp files even when queries throw (pinned in Task 1 & Task 2).
4. **SSE chunks split across arbitrary TCP boundaries** in the local API proxy — proxy must stream raw bytes transparently to the caller while incrementally line-buffering SSE frames across chunk boundaries to extract `usage` without dropping or mutating response bytes (pinned in Task 4).
5. **Empty ledger, null cost estimates, and nested subpath hosting** (e.g., `/tokens/` static deployment) in the frontend — `aggregate.ts` and React UI must handle 0 events, `estimatedCostUsd: null`, and relative `./stats.json` paths cleanly with zero runtime exceptions (pinned in Task 6).

---

## File Structure

- `package.json`, `.gitignore`: ESM package config, CLI bin entry, npm scripts, frontend devDependencies.
- `config/ledger.config.json`: Default ports (`4789`, `4790`), collector paths, timezone, named proxy upstreams (`openai`, `anthropic`, `gemini`, `deepseek`, `openrouter`), default agent display metadata.
- `config/pricing.json`: Optional per-1M token USD reference pricing table.
- `src/core/config.mjs`: Config/pricing loading, env override resolution, model price matching (`estimateCostUsd`).
- `src/core/normalize.mjs`: Mutually-exclusive token normalization, local-date conversion, deterministic short SHA-256 hashing.
- `src/core/db.mjs`: SQLite lifecycle (`openLedgerDb`), migrations (`usage_events`, `file_checkpoints`, `sync_runs`, `import_batches`, `agent_metadata`), event upserts, manual CRUD, safe DB backup, safe external SQLite temp copy helper.
- `src/collectors/claude-code.mjs`: Claude Code `.jsonl` collector with streaming `message.id` deduplication.
- `src/collectors/codex.mjs`: Codex `.jsonl.zst`/`.jsonl` collector using `zstdDecompressSync`, cumulative delta tracking, and `state_5.sqlite` model enrichment.
- `src/collectors/antigravity.mjs`: Antigravity `transcript.jsonl` collector.
- `src/collectors/cursor.mjs`: Cursor `state.vscdb` `cursorDiskKV` collector with zero-token diagnostics.
- `src/collectors/registry.mjs`: `runSync` orchestrator with `file_checkpoints` skipping and per-collector error isolation.
- `src/core/importer.mjs`: Auto/CSV/JSON/`ccusage` parser, `skip-overlap` and `replace-range` reconciliation, `import_batches` creation, `rollbackBatch`.
- `src/core/exporter.mjs`: Privacy-sanitized `stats.json` builder and atomic file writer.
- `src/server/proxy.mjs`: `127.0.0.1:4790` multi-upstream transparent proxy with SSE/non-SSE usage extraction and `stream_options` HTTP 400 fallback retry.
- `src/server/app.mjs`: `127.0.0.1:4789` HTTP server serving Web UI + REST management/ingest APIs.
- `bin/token-ledger.mjs`: Unified CLI (`sync`, `serve`, `proxy`, `export`, `import`, `rollback`, `backup`, `status`).
- `web/*`: Vite + React 19 + TypeScript dual-mode interactive dashboard (`Live Mode` & `Static Website Mode`).
- `scripts/*.ps1`: Windows Task Scheduler silent `sync` install/uninstall and optional logon `proxy` startup install/uninstall scripts.
- `DEPLOY_HANDOFF.md`: Concise handoff guide for Codex to deploy `dist-static/` + `stats.json` to the user's personal website.

---

### Task 1: Project Scaffold, Config, Normalization & SQLite Ledger Core

**Files:**
- Create: `package.json`, `.gitignore`
- Create: `config/ledger.config.json`, `config/pricing.json`
- Create: `src/core/config.mjs`
- Create: `src/core/normalize.mjs`
- Create: `src/core/db.mjs`
- Test: `tests/core.test.mjs`

**Interfaces:**
- Consumes: Node 24 built-ins (`node:sqlite`, `node:fs`, `node:path`, `node:crypto`, `node:os`).
- Produces:
  - `loadConfig(overrides?: Partial<LedgerConfig>): LedgerConfig` in `src/core/config.mjs`
  - `loadPricing(pricingPath?: string): PricingTable` and `estimateCostUsd(model: string, tokens: NormalizedTokens, pricing: PricingTable): number | null` in `src/core/config.mjs`
  - `normalizeTokens(raw: RawTokenInput): NormalizedTokens` (`{ input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, total_tokens }`) in `src/core/normalize.mjs`
  - `toLocalDate(isoTimestamp: string, timezone?: string): string` (`YYYY-MM-DD`) and `sha256Short(value: string): string` in `src/core/normalize.mjs`
  - `openLedgerDb(dbPath: string): LedgerDb` in `src/core/db.mjs` exposing:
    - `db` (`DatabaseSync`), `close()`
    - `upsertEvents(events: UsageEventInput[]): { inserted: number, updated: number, tokensAdded: number }`
    - `getFileCheckpoint(collector: string, filePath: string): { file_size: number, mtime_ms: number } | null`
    - `setFileCheckpoint(collector: string, filePath: string, fileSize: number, mtimeMs: number): void`
    - `recordSyncRun(run: SyncRunInput): number`
    - `listSyncRuns(limit?: number): SyncRunRow[]`
    - `createManualEvent(input: ManualEventInput): UsageEventRow`
    - `updateManualEvent(id: number, patch: Partial<ManualEventInput>): UsageEventRow | null`
    - `deleteManualEvent(id: number): boolean`
    - `listManualEvents(limit?: number): UsageEventRow[]`
    - `upsertAgentMeta(agentId: string, meta: Partial<AgentMetaInput>): AgentMetaRow`
    - `listAgentMeta(): AgentMetaRow[]`
    - `safeBackupDb(destPath: string): string`
  - `withReadOnlySqliteCopy(sourceDbPath: string, fn: (readonlyDb: DatabaseSync) => T): T` in `src/core/db.mjs`

- [ ] **Step 1: Scaffold `package.json`, `.gitignore`, `config/ledger.config.json`, `config/pricing.json`**

Create `package.json` with `"type": "module"`, `"bin": { "token-ledger": "./bin/token-ledger.mjs" }`, and scripts `test`, `sync`, `serve`, `proxy`, `export`, `import`, `rollback`, `backup`, `status`, `build:web`, `build:static`. Create `.gitignore` ignoring `node_modules/`, `data/`, `public-export/`, `dist/`, `dist-static/`. Populate `config/ledger.config.json` with ports `4789`/`4790`, timezone `"Asia/Shanghai"`, default collector paths using `%USERPROFILE%`/`%APPDATA%` expansion tokens, and the 5 named proxy upstreams (`openai`, `anthropic`, `gemini`, `deepseek`, `openrouter` with `protocol` and `injectStreamUsage`). Populate `config/pricing.json` with per-1M USD rates for common Claude, OpenAI/Codex, Gemini, and DeepSeek models.

- [ ] **Step 2: Write failing tests in `tests/core.test.mjs`**

Cover:
1. `normalizeTokens` enforces mutually-exclusive addition (`total_tokens = input + cache_read + cache_write + output`), never adds `reasoning_tokens` into `total_tokens`, clamps negatives to 0, and supports `mode: "inclusive-input"` (subtracting `cache_read + cache_write` from raw `input` for Codex/OpenAI) vs `mode: "disjoint"` (Claude/Antigravity).
2. `toLocalDate("2026-12-18T17:30:00Z", "Asia/Shanghai")` returns `"2026-12-19"`.
3. `estimateCostUsd` returns accurate USD for known models (with prefix/exact match) and `null` for unknown models.
4. `openLedgerDb` creates all 5 tables (`usage_events`, `file_checkpoints`, `sync_runs`, `import_batches`, `agent_metadata`) in WAL mode, idempotently upserts `usage_events` by `event_key` (updating token counts when an existing `event_key` gets a larger `output_tokens` without duplicating rows), performs manual event create/update/delete (rejecting edits/deletes on non-`manual` rows), and `safeBackupDb` produces a readable standalone SQLite file.
5. **Review Focus #3**: `withReadOnlySqliteCopy` copies a WAL-mode SQLite file along with its `-wal` and `-shm` sidecars to a temp folder, sees uncommitted-to-main WAL rows, and deletes the temp directory even when `fn` throws.

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/core.test.mjs`
Expected: FAIL with module not found errors for `src/core/*`.

- [ ] **Step 4: Implement `src/core/normalize.mjs`, `src/core/config.mjs`, and `src/core/db.mjs`**

Implement exact exported signatures listed in Interfaces using `node:sqlite` (`DatabaseSync`), `VACUUM INTO` (with fallback checkpoint + copy) for `safeBackupDb`, and `fs.mkdtempSync` + `try/finally` cleanup for `withReadOnlySqliteCopy`. Ensure `updateManualEvent` and `deleteManualEvent` strictly filter `WHERE id = ? AND source = 'manual'`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/core.test.mjs`
Expected: All tests PASS.

- [ ] **Step 6: Commit**

```powershell
git add package.json .gitignore config/ src/core/config.mjs src/core/normalize.mjs src/core/db.mjs tests/core.test.mjs
git commit -m "feat: add core config, token normalization, and SQLite ledger"
```

---

### Task 2: Local Agent Collectors (Claude Code, Codex, Antigravity, Cursor) & Sync Orchestrator

**Files:**
- Create: `src/collectors/claude-code.mjs`
- Create: `src/collectors/codex.mjs`
- Create: `src/collectors/antigravity.mjs`
- Create: `src/collectors/cursor.mjs`
- Create: `src/collectors/registry.mjs`
- Test: `tests/collectors.test.mjs`

**Interfaces:**
- Consumes: `LedgerDb`, `withReadOnlySqliteCopy`, `normalizeTokens`, `toLocalDate`, `sha256Short`, `estimateCostUsd`, `LedgerConfig`, `PricingTable`.
- Produces:
  - Each collector module exports `{ id: string, displayName: string, collect(ctx: CollectorContext): Promise<CollectorResult> }` where `CollectorContext = { db, config, pricing, logger? }` and `CollectorResult = { collector: string, status: 'ok'|'partial'|'error', filesScanned: number, filesSkipped: number, eventsUpserted: number, tokensAdded: number, diagnostics?: string[], errorMessage?: string }`.
  - `runSync({ db, config, pricing, collectors?, only?, force? }): Promise<SyncSummary>` in `src/collectors/registry.mjs`.

- [ ] **Step 1: Write failing tests in `tests/collectors.test.mjs`**

Build isolated temp-directory fixture tests for all 4 collectors + orchestrator:
1. **Claude Code**: Fixture `.jsonl` with two lines sharing the same `message.id` (first chunk `output_tokens: 100`, final chunk `output_tokens: 302`, `input_tokens: 1000`, `cache_read_input_tokens: 500`, `cache_creation_input_tokens: 200`, model `deepseek-v4-pro`) + **Review Focus #1** truncated invalid JSON trailing line. Assert exactly 1 event inserted with `total_tokens === 2002`, `output_tokens === 302`, status `'ok'`. Re-running sync skips unchanged file via checkpoint and adds 0 tokens.
2. **Codex**: Fixture `.jsonl.zst` (compressed with `zlib.zstdCompressSync`) + fixture `state_5.sqlite` (`threads` table supplying `model: "gpt-5-codex"`). Include:
   - Event 1: `total_token_usage = { input_tokens: 28863, cached_input_tokens: 14976, cache_write_input_tokens: 0, output_tokens: 323, reasoning_output_tokens: 50, total_tokens: 29186 }`
   - Event 2 (**Review Focus #2**): exact duplicate of Event 1's `total_token_usage`
   - Event 3: `total_token_usage = { input_tokens: 63993, cached_input_tokens: 43520, cache_write_input_tokens: 0, output_tokens: 553, reasoning_output_tokens: 80, total_tokens: 64546 }`
   - Event 4 (**Review Focus #2**): non-monotonic reset with smaller total `{ input_tokens: 100, cached_input_tokens: 0, output_tokens: 10, total_tokens: 110 }`
   Assert no negative values, exact 2 positive delta events (`29186` and `35360`), normalized `input_tokens` excludes `cached_input_tokens`, `reasoning_tokens` not double-counted in `total_tokens`, and model enriched from `state_5.sqlite`.
3. **Antigravity**: Fixture `brain/<convId>/.system_generated/logs/transcript.jsonl` with two steps (`input_tokens: 2432, cache_read_tokens: 5410, output_tokens: 1348`) + **Review Focus #1** corrupt trailing line. Assert `event_key === "antigravity:<convId>:<step_index>"` and `total_tokens === 9190`.
4. **Cursor**: Fixture WAL-mode `state.vscdb` with `cursorDiskKV` containing 2 `bubbleId:*` rows (one with `{ inputTokens: 1200, outputTokens: 350 }` and one with `{ inputTokens: 0, outputTokens: 0 }`). Assert 1 event inserted (`total_tokens === 1550`), zero-token row skipped, diagnostics reports 1 zero-token bubble, and source DB stays unlocked.
5. **Orchestrator (`runSync`)**: Passing a mock throwing collector alongside valid collectors records `status: 'error'` in `sync_runs` for the failing one while still completing and persisting the healthy collectors.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/collectors.test.mjs`
Expected: FAIL with module not found errors.

- [ ] **Step 3: Implement all 4 collectors and `src/collectors/registry.mjs`**

Implement exact mapping, deduplication, `file_checkpoints` skip logic (bypassed when `force: true`), `zlib.zstdDecompressSync`, `withReadOnlySqliteCopy` for Cursor and Codex `state_5.sqlite`, and resilient line-by-line JSONL parsing.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/collectors.test.mjs`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/collectors/ tests/collectors.test.mjs
git commit -m "feat: add local collectors for Claude Code, Codex, Antigravity, Cursor and sync orchestrator"
```

---

### Task 3: Privacy-Safe Snapshot Exporter & Overlap-Safe Importer with Batch Rollback

**Files:**
- Create: `src/core/exporter.mjs`
- Create: `src/core/importer.mjs`
- Test: `tests/import-export.test.mjs`

**Interfaces:**
- Consumes: `LedgerDb`, `normalizeTokens`, `toLocalDate`, `estimateCostUsd`, `LedgerConfig`, `PricingTable`.
- Produces:
  - `buildStatsSnapshot(db: LedgerDb, config: LedgerConfig): StatsSnapshot` in `src/core/exporter.mjs`
  - `writeStatsSnapshot(db: LedgerDb, config: LedgerConfig, outPath?: string): { outPath: string, snapshot: StatsSnapshot }` in `src/core/exporter.mjs`
  - `parseImportPayload(rawText: string, format?: 'auto'|'csv'|'json'|'ccusage'): ParsedImportRecord[]` in `src/core/importer.mjs`
  - `importRecords(db: LedgerDb, records: ParsedImportRecord[], options: { format: string, strategy?: 'skip-overlap'|'replace-range', fileName?: string, pricing?: PricingTable, timezone?: string }): ImportResult` in `src/core/importer.mjs`
  - `rollbackImportBatch(db: LedgerDb, batchId: string): { batchId: string, deletedCount: number, restoredCount: number }` in `src/core/importer.mjs`
  - `listImportBatches(db: LedgerDb, limit?: number): ImportBatchRow[]` in `src/core/importer.mjs`

- [ ] **Step 1: Write failing tests in `tests/import-export.test.mjs`**

Cover:
1. **Privacy sanitization in `buildStatsSnapshot`**: Insert events containing `note: "secret client billing"`, `session_hash: "abc123"`, and an agent marked `include_in_export = 0` in `agent_metadata`. Assert serialized `stats.json` conforms to `schemaVersion: 1`, contains `summary`, `agents`, `models`, `daily`, `dailyByAgentModel`, excludes the hidden agent completely, and does NOT contain `"secret client billing"` or `"abc123"` anywhere in the JSON string.
2. **Atomic write**: `writeStatsSnapshot` writes via temp file + rename to the requested `outPath` (including creating parent dirs).
3. **`skip-overlap` import**: With an existing `local-log` event for `('claude-code', '2026-12-10')`, importing a `ccusage` JSON containing `2026-12-10` and `2026-12-11` inserts only `2026-12-11` (`inserted: 1, skipped: 1`) and records a batch in `import_batches`.
4. **`replace-range` import + rollback**: With an existing `local-log` event for `('cursor', '2026-11-15', total: 500)`, importing a CSV with `strategy: 'replace-range'` for `('cursor', '2026-11-15', total: 50000)` marks the old row `superseded_by_batch_id = batchId`, makes `buildStatsSnapshot` report `50000` (not `50500`), and then calling `rollbackImportBatch(db, batchId)` deletes the imported row, clears `superseded_by_batch_id`, and restores `buildStatsSnapshot` back to `500`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/import-export.test.mjs`
Expected: FAIL with module not found errors.

- [ ] **Step 3: Implement `src/core/exporter.mjs` and `src/core/importer.mjs`**

Implement CSV (handling quoted fields and BOM), JSON array/object, and `ccusage` (`daily` array with `modelBreakdowns`) parsing, transaction-wrapped `importRecords` and `rollbackImportBatch`, and single-pass SQL aggregations in `buildStatsSnapshot` filtering `WHERE superseded_by_batch_id IS NULL`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/import-export.test.mjs`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/core/exporter.mjs src/core/importer.mjs tests/import-export.test.mjs
git commit -m "feat: add privacy-safe stats exporter and overlap-safe importer with batch rollback"
```

---

### Task 4: Local Transparent API Proxy (Multi-Upstream & SSE Usage Extraction)

**Files:**
- Create: `src/server/proxy.mjs`
- Test: `tests/proxy.test.mjs`

**Interfaces:**
- Consumes: `LedgerDb`, `LedgerConfig`, `PricingTable`, `normalizeTokens`, `toLocalDate`, `estimateCostUsd`.
- Produces:
  - `createProxyServer({ db, config, pricing }): { server: http.Server, start(port?: number): Promise<{ host: string, port: number }>, stop(): Promise<void> }` in `src/server/proxy.mjs`
  - `extractUsageFromResponse(protocol: 'openai'|'anthropic'|'gemini', payload: object): { model: string, tokens: NormalizedTokens } | null` in `src/server/proxy.mjs`

- [ ] **Step 1: Write failing tests in `tests/proxy.test.mjs`**

Spin up a local mock upstream HTTP server (`127.0.0.1:0`) and test `createProxyServer` (`127.0.0.1:0`):
1. **SSRF & route safety**: Requesting `/proxy/my-agent/unknown-upstream/v1/chat/completions` returns HTTP 404 JSON error without issuing any outbound request.
2. **OpenAI / DeepSeek non-streaming**: `POST /proxy/research-bot/deepseek/v1/chat/completions` forwards Authorization header and body, returns upstream JSON unchanged, and records `agent: 'research-bot'`, `provider: 'deepseek'`, `source: 'api-proxy'`, normalized tokens (`prompt_tokens - cached_tokens`, `cached_tokens`, `completion_tokens`, `reasoning_tokens`).
3. **OpenAI SSE streaming with split chunks (Review Focus #4)**: Upstream sends SSE frames deliberately split mid-line across multiple `res.write` chunks; proxy injects `stream_options: { include_usage: true }` (when configured), streams exact bytes to client, and records exact `usage` from the final chunk.
4. **HTTP 400 `stream_options` fallback retry**: Mock upstream rejects requests containing `stream_options` with HTTP 400 (`"Unknown parameter: stream_options"`); proxy retries once with the original unmodified body and returns HTTP 200 to the caller.
5. **Anthropic Messages (non-streaming & SSE `message_start` + `message_delta`)** and **Gemini `generateContent` (`usageMetadata`)**: Both record exact mutually-exclusive tokens under the path `<agent>` name.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/proxy.test.mjs`
Expected: FAIL with module not found error.

- [ ] **Step 3: Implement `src/server/proxy.mjs`**

Bind strictly to `127.0.0.1`. Parse `/proxy/<agent>/<upstream>/<rest>`, look up `upstream` in `config.proxy.upstreams`, forward using `http`/`https` (or `fetch` streaming), handle SSE line-buffering cleanly across arbitrary chunk boundaries, implement 400 `stream_options` retry before headers are sent to the caller, and never fail the client response if SQLite logging encounters an error.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/proxy.test.mjs`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/proxy.mjs tests/proxy.test.mjs
git commit -m "feat: add multi-upstream local API proxy with SSE usage extraction"
```

---

### Task 5: Local HTTP Server & Complete CLI

**Files:**
- Create: `src/server/app.mjs`
- Create: `bin/token-ledger.mjs`
- Test: `tests/server-cli.test.mjs`

**Interfaces:**
- Consumes: `LedgerDb`, `loadConfig`, `loadPricing`, `runSync`, `buildStatsSnapshot`, `writeStatsSnapshot`, `parseImportPayload`, `importRecords`, `rollbackImportBatch`, `listImportBatches`, `createProxyServer`.
- Produces:
  - `createLocalServer({ db, config, pricing, staticDir? }): { server: http.Server, start(port?: number): Promise<{ host: string, port: number }>, stop(): Promise<void> }` in `src/server/app.mjs`
  - CLI executable `bin/token-ledger.mjs` supporting: `sync`, `serve`, `proxy`, `export`, `import`, `rollback`, `backup`, `status`.

- [ ] **Step 1: Write failing tests in `tests/server-cli.test.mjs`**

Cover:
1. `GET /api/health` returns `{ ok: true, mode: 'live' }` and server binds strictly to `127.0.0.1`.
2. `POST /api/events` accepts single or batch events, validates required fields (400 on invalid), and persists idempotently.
3. `POST /api/manual`, `PUT /api/manual/:id`, `DELETE /api/manual/:id` create, update, and delete manual records, while attempting to delete a non-manual event returns 404.
4. `POST /api/import` + `POST /api/import/:batchId/rollback` + `PATCH /api/agents/:agentId` + `POST /api/export` + `POST /api/backup` + `GET /api/dashboard` all return expected JSON shapes and update DB/files.
5. CLI subprocess test (`execFileSync(process.execPath, ['bin/token-ledger.mjs', ...])` with temp `TOKEN_LEDGER_DB`): runs `import`, `status`, `export --out <tmp>`, `backup --out <tmp>`, and `rollback <batchId>` with exit code 0 and verified outputs.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/server-cli.test.mjs`
Expected: FAIL with module not found error.

- [ ] **Step 3: Implement `src/server/app.mjs` and `bin/token-ledger.mjs`**

Serve built frontend assets from `staticDir` (`dist/` fallback) with SPA index fallback, safe path-traversal rejection, clean JSON error handling, and full CLI argument parsing using `node:util` `parseArgs`. On `sync`, automatically invoke `writeStatsSnapshot` (and support `--out <path>` and `--force`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/server-cli.test.mjs`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/app.mjs bin/token-ledger.mjs tests/server-cli.test.mjs
git commit -m "feat: add local management HTTP server and full CLI"
```

---

### Task 6: Dual-Mode Interactive Web UI & Static Website Build

**Files:**
- Create: `web/index.html`, `web/vite.config.ts`, `web/tsconfig.json`
- Create: `web/src/types.ts`
- Create: `web/src/utils/aggregate.ts`, `web/src/utils/dataSource.ts`
- Create: `web/src/components/HeaderBar.tsx`
- Create: `web/src/components/KpiCards.tsx`
- Create: `web/src/components/TrendChart.tsx`
- Create: `web/src/components/BreakdownPanels.tsx`
- Create: `web/src/components/ActivityHeatmap.tsx`
- Create: `web/src/components/AgentTable.tsx`
- Create: `web/src/components/ManageDrawer.tsx`
- Create: `web/src/App.tsx`, `web/src/main.tsx`, `web/src/styles.css`
- Create: `scripts/build-static.mjs` (builds `dist-static/` with `VITE_STATIC_MODE=true` and copies latest `stats.json` into `dist-static/stats.json`)
- Test: `tests/web-aggregate.test.mjs`

**Interfaces:**
- Consumes: `StatsSnapshot` (`public-export/stats.json` schema v1) and Live Mode `/api/*` endpoints from Task 5.
- Produces:
  - `filterAndAggregate(snapshot: StatsSnapshot, filter: DashboardFilter): DerivedDashboardData` in `web/src/utils/aggregate.ts`
  - `npm run build:web` -> `dist/` (served by `src/server/app.mjs`)
  - `npm run build:static` -> `dist-static/` (pure static site with `base: './'` + `stats.json`, zero live-mode controls)

- [ ] **Step 1: Install frontend devDependencies (`vite`, `react`, `react-dom`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`)**

Run: `npm install -D vite react react-dom @vitejs/plugin-react typescript @types/react @types/react-dom`
Expected: Clean install with `package-lock.json`.

- [ ] **Step 2: Write failing tests in `tests/web-aggregate.test.mjs`**

Test `filterAndAggregate` (Node 24 natively strips TypeScript types when importing `.ts`!) covering:
1. Cross-filtering by `range` (`7d`, `30d`, `90d`, `1y`, `all`), `agent`, and `model` recalculates `summary`, `agents`, `models`, `series` (`day`/`week`/`month`/`year`), and `heatmap` accurately from `dailyByAgentModel`.
2. **Review Focus #5**: Empty snapshot (`dailyByAgentModel: []`, `agents: []`), models with `costUsd: null`, and CJK agent names produce valid zeroed outputs with zero `NaN`/`Infinity` and no exceptions.
3. Token formatting helper formats `0`, `950`, `12_400` (`12.4K`), `3_450_000` (`3.45M`), `1_280_000_000` (`1.28B`).

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/web-aggregate.test.mjs`
Expected: FAIL with module not found error.

- [ ] **Step 4: Implement `web/` application, `scripts/build-static.mjs`, and `web/vite.config.ts`**

Build a crisp, modern, bilingual-ready Chinese-first interactive dashboard with dark/light mode (`prefers-color-scheme` + toggle):
- `HeaderBar`: title, range pills (`7天` / `30天` / `90天` / `1年` / `全部`), Agent & Model filters, Cost toggle, Theme toggle, plus Live-mode-only `立即同步` and `数据管理` buttons.
- `KpiCards`: Total Tokens, Fresh Input vs Cache Read/Write (with cache hit ratio), Output vs Reasoning, Active Agents & Active Days (optional Estimated Cost when toggled on).
- `TrendChart`: Interactive SVG stacked bar / line chart with granularity toggle (`日`/`周`/`月`/`年`) and stack mode (`按 Agent` / `按 Token 类型`) + rich floating hover tooltips.
- `BreakdownPanels`: Per-Agent interactive donut + ranked progress bars and Per-Model ranked breakdown; clicking any Agent or Model cross-filters the entire dashboard (click again to clear).
- `ActivityHeatmap`: 365-day GitHub-style calendar heatmap with 5 intensity buckets and hover tooltip showing date, total tokens, and top agents.
- `AgentTable`: Sortable detailed breakdown table per Agent with expandable per-model rows and source badges (`本机日志` / `API 代理` / `API 上报` / `批量导入` / `手动录入`).
- `ManageDrawer` (rendered ONLY in Live Mode): Collector health table + `立即同步`, Manual entry form & edit/delete table, Import panel (file upload / paste, `skip-overlap` vs `replace-range`, batch list with one-click rollback), Proxy & REST setup snippets (copyable `BASE_URL` for OpenAI/DeepSeek/Anthropic/Gemini and `curl`), Agent visibility toggle (`公开到网站`), Export `stats.json` and Backup SQLite buttons.
- `web/vite.config.ts`: `base: './'` so `dist-static/` works at any subpath (e.g., `/tokens/`).

- [ ] **Step 5: Run unit tests and both Vite builds**

Run: `node --test tests/web-aggregate.test.mjs` and `npm run build:web` and `npm run build:static`
Expected: Tests PASS; `dist/index.html` and `dist-static/index.html` exist with relative `./assets/` references.

- [ ] **Step 6: Commit**

```powershell
git add package.json package-lock.json web/ scripts/build-static.mjs tests/web-aggregate.test.mjs
git commit -m "feat: add dual-mode interactive Web UI and static website build"
```

---

### Task 7: Windows Task Scheduler Automation Scripts & Codex Deployment Handoff

**Files:**
- Create: `scripts/run-sync-hidden.vbs` (or PowerShell hidden launcher avoiding console flash on Windows Task Scheduler)
- Create: `scripts/install-scheduler.ps1`
- Create: `scripts/uninstall-scheduler.ps1`
- Create: `scripts/install-proxy-startup.ps1`
- Create: `scripts/uninstall-proxy-startup.ps1`
- Create: `DEPLOY_HANDOFF.md`
- Create: `README.md`

**Interfaces:**
- Consumes: `bin/token-ledger.mjs` (`sync`, `proxy`, `export`, `serve`) and `npm run build:static`.
- Produces:
  - One-click Windows Task Scheduler registration (`TokenLedgerSync`, default `-IntervalMinutes 30`, optional `-ExportPath`, optional `-DryRun` flag for safe testing).
  - Optional logon startup task (`TokenLedgerProxy`, `-Port 4790`, optional `-DryRun`).
  - `DEPLOY_HANDOFF.md` documenting static bundle (`dist-static/`), `stats.json` schema v1, and scheduled `-ExportPath` wiring for Codex.

- [ ] **Step 1: Write PowerShell automation scripts and documentation**

Ensure all `.ps1` scripts work on Windows PowerShell 5.1 (no PS7-only syntax), handle non-ASCII/CJK paths safely (`%USERPROFILE%\...`) with proper quoting, rotate `data/sync.log` when exceeding 2 MB, and support `-DryRun` so they can be verified without mutating the OS scheduler until requested. Write `DEPLOY_HANDOFF.md` and `README.md`.

- [ ] **Step 2: Validate PowerShell syntax and `-DryRun` execution**

Run PowerShell AST parser check on all `scripts/*.ps1` and execute `scripts/install-scheduler.ps1 -DryRun` and `scripts/install-proxy-startup.ps1 -DryRun`.
Expected: Zero parse errors; both dry-run invocations print exact scheduled task commands with valid resolved `node.exe` and `bin/token-ledger.mjs` paths.

- [ ] **Step 3: Commit**

```powershell
git add scripts/*.ps1 scripts/*.vbs DEPLOY_HANDOFF.md README.md
git commit -m "feat: add Windows Task Scheduler scripts and Codex deployment handoff docs"
```

---

### Task 8: Full Test Suite, Real Local Data Sync, Static Export & Browser UI Verification

**Files:**
- Verify all tests across `tests/*.test.mjs`
- Run real `sync`, `status`, `build:static` against the user's real local agent logs (non-destructive read-only scan into `data/token-ledger.db`)
- Verify Live Mode UI and Static Website Mode UI in the browser

- [ ] **Step 1: Run complete automated test suite**

Run: `npm test`
Expected: Every test across `tests/core.test.mjs`, `tests/collectors.test.mjs`, `tests/import-export.test.mjs`, `tests/proxy.test.mjs`, `tests/server-cli.test.mjs`, `tests/web-aggregate.test.mjs` PASSES with 0 failures.

- [ ] **Step 2: Run real `sync`, `status`, and `build:static` on this machine**

Run: `npm run sync`, then `npm run status`, then `npm run build:static`
Expected:
- All detected local collectors (Claude Code, Codex, Antigravity, Cursor) finish without errors.
- Running `npm run sync` a second time immediately after adds `0` duplicate tokens (idempotency verified on real data!).
- `public-export/stats.json` and `dist-static/stats.json` are generated and verified to contain zero local paths or prompt text.

- [ ] **Step 3: Start local server and visually verify Live Mode & Static Mode in browser**

Start `serve` on `127.0.0.1:4789`, inspect Live Mode dashboard (KPI cards, per-agent ranking, trend chart, heatmap, click-to-filter, Manage drawer, theme switch) and `?mode=static` (confirming all local management controls hide cleanly), verify zero console/network errors, then stop the temporary verification server.

- [ ] **Step 4: Ask user whether to activate the Windows 30-minute background scheduler now**

Report exact synced totals per agent, test/build verification results, and offer to run `scripts/install-scheduler.ps1` right away (or let the user inspect first).
