# AGENTS.md — Full Project Context for Codex & AI Agents

This file gives Codex (and any future AI agent) complete architectural, data, and deployment context for **Token Ledger** (`token-ledger`).

## 1. What This Project Is
**Token Ledger** is a local-first, long-term AI Agent token consumption recorder and interactive dashboard built for Windows (Node.js 24+, zero native C++ backend dependencies).

- **Local Source of Truth**: A WAL-mode SQLite master ledger (`data/token-ledger.db`, gitignored) that permanently archives deduplicated token usage events from all local AI agents and self-called APIs, so historical usage is never lost when agents auto-prune old logs (e.g., Claude Code's 30-day cleanup).
- **Public / Website Snapshot**: A strictly privacy-sanitized aggregated JSON file (`public-data/stats.json`) containing only dates, agent names, models, and token counts — **zero prompts, zero code, zero file paths, zero notes, zero session IDs**.
- **Dual-Mode Interactive Web UI** (`web/`):
  - **Live Mode** (`npm run serve` -> `http://127.0.0.1:4789`): Fetches `/api/dashboard`, includes Sync Now, Collector Health, Manual CRUD, CSV/JSON/`ccusage` Import & Rollback, Proxy Config snippets, Agent export visibility toggles, and SQLite backup.
  - **Static Website Mode** (`VITE_STATIC_MODE=true` -> `dist-static/`): Pure static SPA (`base: './'`) reading `./stats.json` (or `?data=<url>`), hiding all local write/management controls. Deployed automatically via GitHub Actions to **GitHub Pages**.
  - **UI Conventions**: GitHub Primer Dark/Light aesthetic, Chinese display units (`万` / `亿` / `万亿`, never Latin `K/M/B`), `Inter` + `Noto Sans SC` + `JetBrains Mono` typography, GitHub-style agent share bar and 365-day contribution heatmap.

## 2. Repository Map
- `config/ledger.config.json`: Ports (`4789` server, `4790` proxy), timezone (`Asia/Shanghai`), collector paths, agent metadata, named proxy upstreams (`openai`, `anthropic`, `gemini`, `deepseek`, `openrouter`).
- `config/pricing.json`: Optional per-1M token USD reference rates (unknown models record `estimated_cost_usd = null` and render as `—`, never `$0.00`).
- `src/core/`:
  - `normalize.mjs`: Mutually-exclusive token accounting invariant (`total_tokens = input_tokens + cache_read_tokens + cache_write_tokens + output_tokens`; `reasoning_tokens` is a sub-metric of `output_tokens` and never double-counted).
  - `config.mjs`: Config/pricing loader with `%USERPROFILE%`/`%APPDATA%` expansion and `TOKEN_LEDGER_DB` override.
  - `db.mjs`: Node 24 `node:sqlite` (`DatabaseSync`) migrations (`usage_events`, `file_checkpoints`, `sync_runs`, `import_batches`, `agent_metadata`), idempotent upserts, manual CRUD, `VACUUM INTO` backup, and `withReadOnlySqliteCopy` (copies DB + `-wal` + `-shm` to temp dir so running apps are never locked).
  - `exporter.mjs`: Builds privacy-sanitized `stats.json` (`schemaVersion: 1`), excluding `superseded_by_batch_id IS NOT NULL` and `include_in_export = 0`.
  - `importer.mjs`: Parses CSV/JSON/`ccusage --json`, enforces overlap reconciliation (`skip-overlap` default across both `local-log` and prior `import` batches; `replace-range` supersedes with `superseded_by_batch_id`), and atomic `rollbackImportBatch`.
- `src/collectors/`:
  - `claude-code.mjs`: `%USERPROFILE%\.claude\projects\**\*.jsonl` (disjoint fields; deduplicates streaming chunks by `message.id`).
  - `codex.mjs`: `%USERPROFILE%\.codex\sessions\**\*.jsonl.zst` (Node 24 `zstdDecompressSync`) + `state_5.sqlite` model enrichment (`inclusive-input`; handles counter resets via `segmentIdx` so resumed/compacted sessions never lose tokens).
  - `antigravity.mjs`: `%USERPROFILE%\.gemini\antigravity\brain\*\.system_generated\logs\transcript.jsonl` (disjoint fields; keyed by `antigravity:<convId>:<step_index>`).
  - `cursor.mjs`: `%APPDATA%\Cursor\User\globalStorage\state.vscdb` (`cursorDiskKV` `bubbleId:*` via `withReadOnlySqliteCopy`).
  - `deepseek-harness.mjs`: `%USERPROFILE%\.dsh\sessions\**\session.v4.jsonl.zstd` (concatenated multi-frame zstd decompression; tracks `request/header` model/provider switches and `assistant/message` disjoint `usage`; keyed by `dsh:<sessionId>:<seq>`).
  - `registry.mjs`: `runSync` orchestrator with file checkpoint skipping (`file_size` + `mtime_ms`) and per-collector error isolation.
- `src/server/`:
  - `proxy.mjs`: `127.0.0.1:4790` named-upstream transparent proxy (`/proxy/<agent>/<upstream>/<path>`), SSRF allowlist, SSE line-buffered usage extraction, `stream_options` HTTP 400 fallback retry, `content-encoding` stripping.
  - `app.mjs`: `127.0.0.1:4789` local management API + static UI server.
- `bin/token-ledger.mjs`: CLI (`sync`, `serve`, `proxy`, `export`, `import`, `rollback`, `backup`, `status`).
- `scripts/`:
  - `build-static.mjs`: Builds `dist-static/` with `VITE_STATIC_MODE=true` and fresh `stats.json`.
  - `run-sync.ps1`, `run-hidden.vbs`, `install-scheduler.ps1`, `uninstall-scheduler.ps1`: Non-admin Windows Task Scheduler silent 30-minute background sync (`TokenLedgerSync`), supporting `-ExportPath` and optional `-GitPublish` to auto-push `public-data/stats.json`.
  - `install-proxy-startup.ps1`, `uninstall-proxy-startup.ps1`: Optional silent logon task for local API proxy.
  - `generate-icon.ps1`, `launch-desktop.ps1`, `install-desktop.ps1`, `uninstall-desktop.ps1`: Lightweight Windows standalone desktop app launcher (Edge/Chrome `--app` mode with isolated profile, auto-start/auto-stop local backend, multi-resolution `assets/token-ledger.ico`, Desktop + Start Menu shortcuts).
- `.github/workflows/pages.yml`: CI test + static build + automatic GitHub Pages deployment using `public-data/stats.json`.
- `docs/superpowers/`: Original approved design spec and implementation plan.

## 3. Integrating into the User's Personal Website (Notes for Codex)
When embedding or linking this tracker in the user's personal website repository, you have three zero-backend options:
1. **Direct Link / Subdomain / Iframe**: Link to or embed the live GitHub Pages URL (`https://<owner>.github.io/token-ledger/`).
2. **Fetch Live Data JSON**: Fetch `https://<owner>.github.io/token-ledger/stats.json` (schema v1: `summary`, `agents`, `models`, `daily`, `dailyByAgentModel`) into any custom widget on the personal site.
3. **Subpath Drop-in**: Copy `dist-static/` directly into e.g. `public/tokens/` of the personal website (uses relative `base: './'`), and pass `-ExportPath "<personal-site>/public/tokens/stats.json"` to `scripts/install-scheduler.ps1`.

## 4. Verification Commands
```powershell
npm test                                 # 23/23 Node built-in tests
npx tsc -p web/tsconfig.json --noEmit    # Strict TypeScript check
npm run sync                             # Incremental local agent sync
npm run status                           # Print grand total & per-agent summary
npm run build:web                        # Build Live Mode UI -> dist/
npm run build:static                     # Build Static Website bundle -> dist-static/
```
