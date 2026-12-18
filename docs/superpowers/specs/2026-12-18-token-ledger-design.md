# Token Ledger — AI Agent 长期 Token 记录器设计文档

> **项目代号**：`token-ledger`
> **目标目录**：`%USERPROFILE%\.gemini\antigravity\scratch\token-ledger`（后续可由 Codex 集成并部署至个人网站）
> **状态**：待确认（确认后进入实施计划与开发）

---

## 1. 意图与背景（Why）

使用者在日常开发与工作流中同时使用多种 AI Agent（包括本机的 Claude Code、OpenAI Codex、Antigravity、Cursor、GitHub Copilot、OpenClaw 等，以及自己通过 API 调用的脚本与自建 Agent）。目前的痛点在于：

1. **数据高度割裂**：每个 Agent 将日志存放在各自的私有目录、SQLite 数据库或压缩文件中，甚至不同厂商的 Token 字段语义互不兼容（例如含缓存 vs 不含缓存）。
2. **原始日志会过期丢失**：部分工具（如 Claude Code）默认约 30 天自动清理旧会话日志，仅靠实时扫描无法实现真正的「长期记录」。
3. **自调 API 与本机 Agent 难以合账**：本地扫描看不到自己调用的外部 API / 自建 Agent。
4. **希望稳定、无感且可部署到个人网站**：平时不需要手动记账或常驻重型桌面软件，不追求毫秒级实时刷新，但要求长期运行稳定，并且最终产出的交互式 UI 与脱敏汇总数据能够平滑部署到个人网站（后续与 Codex 协作完成上线）。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
1. **永久、幂等的本地总账（SQLite）**：所有来源的 Token 记录标准化并去重后持久化至本地单文件 SQLite 数据库（`data/token-ledger.db`），原工具清理日志后历史记录永久保留。
2. **开箱即用的本机 Agent 自动采集**：内置并实测验证以下本机采集器（Collector）：
   - **Claude Code**：增量解析 `~/.claude/projects/**/*.jsonl`
   - **OpenAI Codex**：原生解压并增量解析 `~/.codex/sessions/**/*.jsonl.zst`（及 `.jsonl`），结合 `~/.codex/state_5.sqlite` 补全模型名等元信息
   - **Antigravity**：增量解析 `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`
   - **Cursor**：安全只读解析 `%APPDATA%\Cursor\User\globalStorage\state.vscdb` 中的 `cursorDiskKV`（`bubbleId:*`）
   - **可扩展插件接口**：预留标准化 Collector 接口（支持后续扩展 OpenClaw、Gemini CLI、Copilot 或外部 `ccusage` JSON 导入）。
3. **覆盖「自己调用的 API」与其它渠道**：
   - **轻量本地透明代理（Local Proxy）**：支持官方及第三方兼容上游（OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter 及自定义中转，通过配置文件注册命名上游），自动截取非流式与 SSE 流式响应中的精确 `usage` 写入总账。
   - **REST 事件上报接口**：`POST /api/events`，供本机自定义脚本与自建 Agent 轻量打点上报单条/批量 Token 消耗。
   - **UI 手动补录 & JSON/CSV/ccusage 批量导入**：覆盖网页对话、历史账单或未在本地落盘精确 Token 的闭源工具，并具备**重叠检测**与**批次一键回滚**能力。
4. **稳定且无感的 Windows 后台同步**：
   - 提供单次执行即退出的 `sync` CLI 命令（增量扫描 + 生成隐私脱敏静态快照 `stats.json`）。
   - 提供一键注册/卸载 **Windows 计划任务（Task Scheduler）** 的 PowerShell 脚本（默认每 30 分钟后台静默执行，无弹窗、不常驻内存、重启自恢复）；同时为需要长期使用本地 API 代理的用户提供可选的开机静默拉起脚本。
5. **双模式交互式 Web UI（本地可用 + 个人网站直出）**：
   - **本地管理模式（Live Mode）**：连接本地 Node API，支持实时查看、一键触发同步、查看各采集器状态、手动录入/编辑/删除、批次导入与回滚、复制代理接入配置、导出脱敏 `stats.json`、生成安全数据库备份。
   - **静态网站模式（Static Website Mode）**：打包为纯静态资源（`dist-static/`），仅通过拉取同源或配置的 `stats.json` 即可完整渲染全部交互图表，自动隐藏本地管理/写入入口。后续无论个人网站是静态托管（GitHub Pages / Cloudflare Pages / Vercel）还是 VPS 服务端部署，均可直接复用。
6. **面向个人网站公开展示的隐私隔离**：
   - 导出给前端静态站点的 `stats.json` **严格只包含聚合统计与非敏感维度**（日期、Agent 名称、来源类别、模型名称、各类 Token 数量、可选估算费用），**绝不包含任何 Prompt、代码、对话标题、本地文件路径、仓库名、备注或 API Key**。

### 非目标（Non-Goals）
- 不做 Prompt / 对话内容存档、审计或 Trace 调试工具。
- 不做毫秒级 WebSocket 实时流式大屏，也不打包重型 Electron/Tauri 桌面客户端。
- 本阶段**不执行个人网站线上部署**（留待下一步配合 Codex 根据个人网站与 GitHub 上下文完成），本阶段确保产出的静态包与数据契约完全就绪。
- 本阶段**不做跨机器共享写入同一个 SQLite 文件**（单机本地独占写入最稳；若后续需多设备汇总，应通过部署后的服务端 API 或各自导出合并实现）。
- 不伪造精确度：对于本机未落盘精确 Token 的闭源客户端（如 Copilot 仅记录运行日志而无 Token 数），在状态面板如实标注，引导通过代理或手动/导入补全，绝不编造虚假数据。

### 反目标（Anti-Goals）
- **绝不锁死或损坏其它 Agent 正在使用的 SQLite 数据库**（Cursor / Codex / Antigravity 的 DB 一律以只读方式或先复制到临时目录再读取，避免与运行中的客户端发生 WAL 锁冲突）。
- **绝不因重复同步或重叠导入导致双倍记账**（每个事件有确定性幂等键 `event_key`，正确处理 Claude 同 `message.id` 多行流式块与 Codex 累计 `total_token_usage` 重复发射；批量导入默认检测并跳过重叠日期/模型）。
- **绝不把本地管理接口暴露到公网或局域网**（`serve` 与 `proxy` 严格绑定 `127.0.0.1` 回环地址，无远程未授权访问风险）。
- **绝不把 WAL 模式的活数据库直接放在网盘同步目录多端写入**（提供安全的只读快照备份命令导出单文件副本至同步盘/备份目录）。
- **绝不因 Windows 非 ASCII 用户路径（如包含中文字符的 `%USERPROFILE%`）或原生 C++ 编译链失败而无法运行**（充分利用本机 Node 24 内置 `node:sqlite` 与 `node:zlib` 的 `zstdDecompressSync`，实现后端零原生编译依赖）。

---

## 3. 备选方案对比与选型结论

在方案评审阶段对比了 3 种架构，最终选定 **方案 A**：

| 方案 | 核心思路 | 权衡与取舍 |
|---|---|---|
| **方案 A（已选定）**：自建统一 SQLite 账本 + 双轨采集 + 双模式静态友好 Web UI | 本机 Windows 定时任务静默增量归档各 Agent 日志至 SQLite，同时通过本地代理/REST/手动导入接住自调 API；输出纯静态前端与脱敏 `stats.json` 供本地浏览及后续部署个人网站。 | 唯一同时满足「历史追溯 + 长期不丢 + 本机与自调 API 合账 + 无感后台 + 个人网站即插即用」的方案；需维护模块化采集器（已针对本机真实日志格式逐一实测验证）。 |
| **方案 B**：直接套用 GitHub 开源工具（`TokenTracker` / `ccusage`）+ 胶水脚本 | 复用社区维护的日志解析器，外挂脚本合并自调 API。 | 本机工具与自调 API 易割裂为两套系统，且长期归档策略、脱敏静态导出结构与 UI 定制受限于上游项目。（但方案 A 保留导入 `ccusage` JSON 的兼容能力以吸收其长尾覆盖优势。） |
| **方案 C**：全流量本地 LLM 代理网关为主 | 所有工具改 `BASE_URL` 走代理实时抓 `usage`。 | 无法追溯历史消耗，且 Cursor 订阅模式、Antigravity、Copilot 等不开放自定义 `BASE_URL` 的内置 Agent 无法覆盖。 |

---

## 4. 系统架构与核心设计

### 4.1 整体架构与运行拓扑（单机优先 · `127.0.0.1` 隔离）

```mermaid
flowchart LR
  subgraph Sources["数据源"]
    CC["Claude Code (~/.claude)"]
    CX["Codex (~/.codex/*.zst + sqlite)"]
    AG["Antigravity (~/.gemini/antigravity)"]
    CU["Cursor (state.vscdb)"]
    EXT["ccusage / CSV / JSON / 手动录入"]
    API["自建 Agent / API 脚本"]
  end

  subgraph LocalCore["本机核心 (Node 24 · 仅监听 127.0.0.1)"]
    COL["增量采集器 (Collectors)"]
    PRX["本地代理 (:4790) & 上报 API (:4789)"]
    DB[("SQLite 总账\ndata/token-ledger.db")]
    EXP["隐私脱敏聚合导出器"]
    SRV["本地 Web 服务 (:4789)"]
  end

  subgraph Automation["无感自动化 (Windows)"]
    SCH["计划任务: 每 30 分钟静默 sync"]
    OPT["可选: 开机静默启动 proxy"]
  end

  subgraph Outputs["交互界面与网站产物"]
    LUI["本地交互看板 (Live Mode)"]
    STAT["静态网站包 (dist-static/ + stats.json)\n供后续 Codex 部署到个人网站"]
  end

  CC & CX & AG & CU & EXT --> COL
  API --> PRX
  SCH -.定时触发.-> COL
  OPT -.可选按需.-> PRX
  COL --> DB
  PRX --> DB
  DB --> SRV --> LUI
  DB --> EXP --> STAT
```

**运行生命周期约定（我的设计决策，便于你核对）**：
- **默认无常驻**：`sync` 通过 Windows 计划任务每 30 分钟跑一次即退出，平时零常驻进程；需要看看板或管理数据时按需执行 `npm run serve`（`127.0.0.1:4789`）。
- **本地代理按需或可选自启**：如果你日常有自写脚本要走本地代理（`127.0.0.1:4790`），既可以随时手动启动 `npm run proxy`，也可以运行可选的 `scripts/install-proxy-startup.ps1` 让它开机静默驻留后台并自动滚动日志。
- **网络隔离**：`serve` 和 `proxy` 默认强制绑定 `127.0.0.1`（不对外网或局域网开放），保证管理端操作（导出、导入、删除、备份）绝对安全。

---

### 4.2 统一 Token 记账口径（关键不变量）

不同 AI 平台对 `input_tokens` 是否包含缓存、`output_tokens` 是否包含推理 Token 的定义不同。系统在入库时强制归一化为**互斥可加的统一模型**，避免跨 Agent 汇总时重复计算：

| 标准字段 | 语义定义 | 是否计入 `total_tokens` |
|---|---|---|
| `input_tokens` | **非缓存的新增输入 Token**（Uncached / Fresh Input） | 是 |
| `cache_read_tokens` | 命中缓存的输入 Token（Cache Read） | 是 |
| `cache_write_tokens` | 写入缓存的输入 Token（Cache Creation / Write） | 是 |
| `output_tokens` | 模型生成的总输出 Token（含推理输出） | 是 |
| `reasoning_tokens` | 输出中属于推理/思考部分的子计数（用于细分展示，若来源未提供则为 0） | **否**（已包含在 `output_tokens` 中，不重复累加） |
| `total_tokens` | 严格定义为 `input_tokens + cache_read_tokens + cache_write_tokens + output_tokens` | 汇总值 |

#### 各本机采集器的实测映射与去重规则

1. **Claude Code (`claude-code`)**
   - **路径**：`%USERPROFILE%\.claude\projects\**\*.jsonl`（可通过配置覆盖）
   - **口径映射**：原始 `input_tokens` 本身不含缓存；映射为 `input_tokens = usage.input_tokens`, `cache_write_tokens = usage.cache_creation_input_tokens`, `cache_read_tokens = usage.cache_read_input_tokens`, `output_tokens = usage.output_tokens`。
   - **去重关键规则**：实测发现 Claude Code 同一条助手消息（相同 `message.id`）会在流式输出过程中写入多行 JSONL。采集器按 `event_key = "claude:" + (message.id || requestId || fileHash + line)` 合并/Upsert，保留该 `message.id` 对应的最大 `output_tokens`（或最后一行完整状态），杜绝多行重复计数。
2. **OpenAI Codex (`codex`)**
   - **路径**：`%USERPROFILE%\.codex\sessions\**\*.jsonl.zst`（及未压缩 `.jsonl` 和 `archived_sessions`），辅以 `%USERPROFILE%\.codex\state_5.sqlite`（只读拷贝后从 `threads` 表提取 `id -> model / model_provider / rollout_path`）。
   - **解压**：使用 Node 24 内置 `zlib.zstdDecompressSync` 原生解压 `.zst`。
   - **口径映射**：实测发现 Codex 的 `input_tokens` **包含** `cached_input_tokens`（且 `total_tokens == input_tokens + output_tokens`）。归一化公式：
     - `cache_read_tokens = raw.cached_input_tokens || 0`
     - `cache_write_tokens = raw.cache_write_input_tokens || 0`
     - `input_tokens = Math.max(0, (raw.input_tokens || 0) - cache_read_tokens - cache_write_tokens)`
     - `output_tokens = raw.output_tokens || 0`
     - `reasoning_tokens = raw.reasoning_output_tokens || 0`
   - **去重关键规则**：实测 Codex 会在 `event_msg` (`payload.type === "token_count"`) 中周期性重复发射相同的 `total_token_usage`。采集器按单个 rollout 文件顺序跟踪 `total_token_usage` 的**单调递增差值（delta）**，仅在累计值严格增长时生成一条事件（`event_key = "codex:" + sessionId + ":" + cumulativeTotalTokens`），彻底避免重复发射导致的重复记账；若某次 turn 未带 `model`，回退使用 `turn_context.payload.model` 或 `state_5.sqlite` 中对应 thread 的 `model`。
3. **Antigravity (`antigravity`)**
   - **路径**：`%USERPROFILE%\.gemini\antigravity\brain\*\.system_generated\logs\transcript.jsonl`
   - **口径映射**：实测 `input_tokens` 与 `cache_read_tokens` 互斥（出现 `input_tokens < cache_read_tokens`）。映射为 `input_tokens = row.input_tokens || 0`, `cache_read_tokens = row.cache_read_tokens || 0`, `cache_write_tokens = 0`, `output_tokens = row.output_tokens || 0`，模型取 `row.model`，时间取 `row.created_at`。
   - **去重规则**：`event_key = "antigravity:" + conversationId + ":" + step_index`。
4. **Cursor (`cursor`)**
   - **路径**：`%APPDATA%\Cursor\User\globalStorage\state.vscdb`（只读拷贝至临时目录后打开，避免与运行中的 Cursor 锁冲突）。
   - **口径映射**：扫描 `cursorDiskKV` 表中 `key LIKE 'bubbleId:%'`，解析 JSON 中 `tokenCount.inputTokens`、`tokenCount.outputTokens`（跳过均为 0 的空记录）、`modelInfo.modelName`、`createdAt`。
   - **去重规则**：`event_key = "cursor:" + kvKey`。
   - **诚实降级说明**：若 Cursor 某些订阅版模型本地只记 `0`（仅云端计费），采集器如实记录非零部分并在采集器诊断信息中提示，用户亦可通过 CSV/手动导入补全月度账单。

---

### 4.3 本地代理与自调 API 接入设计（支持第三方兼容上游）

结合你本机已使用 DeepSeek 等第三方兼容接口的实际情况，本地代理采用**配置式命名上游路由**（禁止通过任意未授权请求头转发，杜绝 SSRF）：

- **路由协议**：`http://127.0.0.1:4790/proxy/<agent-name>/<upstream-alias>/<provider-path>`
  - 示例（OpenAI / DeepSeek / OpenRouter 兼容）：`BASE_URL = http://127.0.0.1:4790/proxy/my-agent/deepseek/v1`
  - 示例（Anthropic 兼容）：`BASE_URL = http://127.0.0.1:4790/proxy/my-agent/anthropic`
  - 示例（Google Gemini）：`BASE_URL = http://127.0.0.1:4790/proxy/my-agent/gemini`
- **内置命名上游表**（`config/ledger.config.json` 中可自由增删改）：
  - `openai` → `https://api.openai.com`（协议：`openai`）
  - `anthropic` → `https://api.anthropic.com`（协议：`anthropic`）
  - `gemini` → `https://generativelanguage.googleapis.com`（协议：`gemini`）
  - `deepseek` → `https://api.deepseek.com`（协议：`openai`）
  - `openrouter` → `https://openrouter.ai/api`（协议：`openai`）
  - 支持用户新增任意自定义中转别名（指定 `baseUrl`、`protocol: openai|anthropic|gemini`、`injectStreamUsage: boolean`）。
- **SSE 流式 `usage` 处理策略**：
  - OpenAI 协议的 `/chat/completions` 在 `stream: true` 时，默认仅对配置了 `injectStreamUsage: true` 的上游（如 `openai`、`deepseek`、`openrouter`）在请求体未显式声明 `stream_options` 时安全注入 `stream_options: { include_usage: true }`；
  - 若上游返回 HTTP 400 且提示不支持 `stream_options`，代理自动回退以原始请求体透传一次，绝不影响客户端正常调用；若响应中无 `usage` 字段则静默跳过记录并在代理日志提示。
- **REST 上报接口（`POST /api/events`）**：
  - 接收单条或数组 JSON 事件（`agent`, `model`, `occurred_at`, `input_tokens`, `cache_read_tokens`, `cache_write_tokens`, `output_tokens`, `reasoning_tokens`, 可选 `event_key` / `provider` / `note`），按统一口径校验并幂等入库。

---

### 4.4 导入重叠策略、手动修改与批次回滚

为了防止导入外部账单（如 `ccusage --json`、Cursor 账单 CSV）与本机自动采集器发生双倍记账，同时允许误操作回退：

1. **导入重叠处理（默认防重，可选覆盖）**：
   - **默认模式 `skip-overlap`**：导入前自动检查每个 `(agent, local_date)` 是否已存在 `local-log` 记录；若已存在则自动跳过该条目并在导入结果中明确汇报「已导入 X 条、跳过重叠 Y 条」。
   - **显式模式 `replace-range`**：面向权威月度账单（例如用 Cursor 账单补全本地 `0` Token 的订阅用量），允许针对指定 `(agent, startDate..endDate)` 将该区间内旧的 `local-log` 行标记为 `superseded_by_batch_id = <batchId>`（统计查询自动过滤被替代行），同时写入本次导入批次。
2. **批次追踪与一键回滚**：
   - 每次批量导入生成一条 `import_batches` 记录（批次 ID、来源类型、文件名、导入时间、条数、重叠策略）；
   - Live Mode UI 与 CLI（`rollback <batchId>`）均支持一键回滚：删除该批次插入的行，并自动恢复被该批次标记为 `superseded_by_batch_id` 的原始行。
3. **手动录入记录支持编辑与删除**：
   - 自动采集的 `local-log` 与 `api-proxy` 事件默认只读以保证账本严肃性；用户通过 UI 手动添加的 `manual` 记录支持随时编辑或删除。

---

### 4.5 SQLite 数据库设计（长期持久化层）

数据库文件默认存于项目内 `data/token-ledger.db`（支持通过环境变量 `TOKEN_LEDGER_DB` 指定到任意本机目录；备份至网盘请使用内置 `backup` 命令生成安全单文件快照，勿直接把活数据库放云盘多端同时写入），开启 `WAL` 模式，使用 Node 24 内置 `node:sqlite`。

核心表结构：

1. **`usage_events`（核心明细账本）**
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `event_key` TEXT NOT NULL UNIQUE（幂等去重主键）
   - `occurred_at` TEXT NOT NULL（ISO-8601 UTC 时间戳）
   - `local_date` TEXT NOT NULL（`YYYY-MM-DD`，按本地时区计算）
   - `agent` TEXT NOT NULL（标准化 Agent 标识，如 `claude-code`、`codex`、`antigravity`、`cursor`、`my-research-agent` 等）
   - `agent_display_name` TEXT NOT NULL
   - `source` TEXT NOT NULL（`local-log` | `api-proxy` | `api-ingest` | `import` | `manual`）
   - `provider` TEXT NOT NULL DEFAULT `'unknown'`
   - `model` TEXT NOT NULL DEFAULT `'unknown'`
   - `session_hash` TEXT（可选，单向 SHA-256 截断的匿名会话标识，绝不存路径或标题）
   - `input_tokens` INTEGER NOT NULL DEFAULT 0
   - `cache_read_tokens` INTEGER NOT NULL DEFAULT 0
   - `cache_write_tokens` INTEGER NOT NULL DEFAULT 0
   - `output_tokens` INTEGER NOT NULL DEFAULT 0
   - `reasoning_tokens` INTEGER NOT NULL DEFAULT 0
   - `total_tokens` INTEGER NOT NULL DEFAULT 0
   - `estimated_cost_usd` REAL（基于本地参考单价表计算；未知模型为 `NULL`）
   - `import_batch_id` TEXT（可选，关联 `import_batches.id`）
   - `superseded_by_batch_id` TEXT（可选，非空表示已被权威导入批次替代，聚合统计自动排除）
   - `note` TEXT（仅手动补录备注，永不导出至 `stats.json`）
   - `ingested_at` TEXT NOT NULL
   - 索引：`(local_date)`, `(agent, local_date)`, `(model, local_date)`, `(occurred_at)`, `(import_batch_id)`, `(superseded_by_batch_id)`

2. **`file_checkpoints`（增量文件扫描检查点）**
   - `collector`, `file_path`, `file_size`, `mtime_ms`, `last_synced_at` — 未变动文件直接跳过，确保每 30 分钟同步在 1~2 秒内完成。

3. **`sync_runs`（采集健康审计）**
   - 记录每次采集器的开始/结束时间、状态（`ok` | `partial` | `error`）、扫描文件数、写入事件数、新增 Token 与错误信息。

4. **`import_batches`（导入批次审计与回滚支持）**
   - `id` TEXT PRIMARY KEY, `created_at`, `format` (`csv` | `json` | `ccusage`), `strategy` (`skip-overlap` | `replace-range`), `inserted_count`, `skipped_count`, `superseded_count`, `rolled_back_at`

5. **`agent_metadata`（Agent 展示配置）**
   - 自定义展示名、主题色、分类（`local-agent` | `api-agent` | `other`）以及 `include_in_export`（默认 `1`，允许隐藏个别不希望公开到个人网站的自定义 Agent）。

---

### 4.6 个人网站数据契约：`stats.json` 静态快照

每次运行 `sync`（或点击 UI 中的「导出静态快照」）自动生成 `public-export/stats.json`。该文件为**纯统计、零隐私**结构化 JSON，且附带 `dailyByAgentModel` 维度，使纯静态前端无需任何后端即可在浏览器内存里对任意「时间范围 × Agent × Model」组合进行精确交叉过滤与重算：

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-18T08:00:00Z",
  "timezone": "Asia/Shanghai",
  "summary": {
    "totalTokens": 128450920,
    "inputTokens": 31200000,
    "cacheReadTokens": 84100000,
    "cacheWriteTokens": 4850000,
    "outputTokens": 8300920,
    "reasoningTokens": 1950000,
    "estimatedCostUsd": 142.38,
    "totalEvents": 9412,
    "activeDays": 186,
    "firstDate": "2026-05-09",
    "lastDate": "2026-12-18"
  },
  "agents": [
    {
      "id": "codex",
      "name": "OpenAI Codex",
      "category": "local-agent",
      "sources": ["local-log"],
      "totalTokens": 62100000,
      "inputTokens": 18000000,
      "cacheReadTokens": 40000000,
      "cacheWriteTokens": 0,
      "outputTokens": 4100000,
      "reasoningTokens": 1200000,
      "estimatedCostUsd": 65.12,
      "events": 4120,
      "firstDate": "2026-05-28",
      "lastDate": "2026-12-18"
    }
  ],
  "models": [
    {
      "model": "gemini-4-hydrogen-tiered-high",
      "provider": "google",
      "totalTokens": 38200000,
      "inputTokens": 11000000,
      "cacheReadTokens": 24000000,
      "cacheWriteTokens": 0,
      "outputTokens": 3200000,
      "reasoningTokens": 0,
      "estimatedCostUsd": 0,
      "events": 2028
    }
  ],
  "daily": [
    {
      "date": "2026-12-18",
      "totalTokens": 2450100,
      "inputTokens": 510000,
      "cacheReadTokens": 1720000,
      "cacheWriteTokens": 40100,
      "outputTokens": 180000,
      "reasoningTokens": 35000,
      "estimatedCostUsd": 3.42,
      "events": 142,
      "byAgent": {
        "antigravity": { "total": 1250000, "input": 260000, "cacheRead": 890000, "cacheWrite": 0, "output": 100000 },
        "codex": { "total": 1200100, "input": 250000, "cacheRead": 830000, "cacheWrite": 40100, "output": 80000 }
      }
    }
  ],
  "dailyByAgentModel": [
    { "date": "2026-12-18", "agent": "antigravity", "model": "gemini-4-hydrogen-tiered-high", "total": 1250000, "input": 260000, "cacheRead": 890000, "cacheWrite": 0, "output": 100000, "reasoning": 0, "costUsd": 0, "events": 48 }
  ]
}
```

---

### 4.7 交互式 Web UI 设计

```text
+-------------------------------------------------------------------------+
| Token Ledger · AI Agent 长期消耗总账   [7D][30D][90D][1Y][全部] [深/浅]  |
| 筛选: [全部 Agent v]  [全部模型 v]  [显示估算费用 开关]  (上次同步: 15:30)|
+-------------------------------------------------------------------------+
| [ 总 Token 消耗 ]   [ 有效输入/缓存命中 ]  [ 总输出 / 推理 ]  [ 活跃 Agent ]|
|   128.45 M             31.2M / 84.1M        8.3M / 1.95M        5 个    |
+-------------------------------------------------------------------------+
|  长期趋势图 (堆叠柱状 / 折线，可切 日/周/月/年 · 按Agent/按Token类型)     |
|  ▓▓▓ ▓▓▓▓ ▓▓▓▓▓ ▓▓▓ ▓▓▓▓▓▓ ...                                         |
+------------------------------------+------------------------------------+
|  各 Agent 消耗排行与占比           |  各模型消耗分布                     |
|  ■ OpenAI Codex     62.1M (48.3%)  |  ■ gemini-4-hydrogen...  38.2M     |
|  ■ Antigravity      38.2M (29.7%)  |  ■ gpt-5-codex           31.5M     |
|  ■ Claude Code      21.4M (16.7%)  |  ■ deepseek-v4-pro       19.8M     |
|  ■ Cursor            4.1M ( 3.2%)  |  ■ claude-sonnet-...      8.4M     |
|  ■ Custom API        2.6M ( 2.0%)  |  (点击任意条目联动过滤全局图表)      |
+------------------------------------+------------------------------------+
|  年度活动热力图 (GitHub 风格日历，悬停显示当日总 Token 与 Top Agents)     |
|  ░▒▓██▒░░▒▓█▓▒░...                                                      |
+-------------------------------------------------------------------------+
|  各 Agent 详细账单表 (支持排序、展开查看各模型明细、来源标签)              |
+-------------------------------------------------------------------------+
|  [仅本地管理模式可见] 数据管理抽屉：                                      |
|   - 一键立即同步 & 各采集器健康状态（扫描文件数 / 新增条数 / 错误提示）    |
|   - 手动补录（支持编辑/删除）& JSON/CSV/ccusage 导入（含重叠检测与回滚）   |
|   - API 代理 & REST 上报配置指引（可一键复制各厂商 BASE_URL / 代码片段）   |
|   - 一键导出 stats.json 静态快照 & 生成安全 SQLite 备份文件               |
+-------------------------------------------------------------------------+
```

**双模式自动探测**：
- **本地 Live Mode**：访问本地服务 `http://127.0.0.1:4789`，从 `/api/dashboard` 加载实时聚合数据，显示完整管理与同步工具。
- **静态个人网站 Mode**：通过 `npm run build:static` 输出相对路径（`base: './'`）纯静态包 `dist-static/`，自动从 `./stats.json`（或配置文件/URL 参数指定的数据源）加载，隐藏所有本地写入与管理按钮。

---

### 4.8 无感后台同步、CLI 与 Codex 部署衔接

| 命令 | 用途 |
|---|---|
| `sync` | 增量运行全部已启用的本机采集器 → 写入 SQLite → 自动重新导出脱敏 `stats.json` |
| `serve` | 启动本地 Web UI + 管理 API（`127.0.0.1:4789`） |
| `proxy` | 启动轻量本地透明 API 代理（`127.0.0.1:4790`） |
| `export [--out <path>]` | 导出脱敏 `stats.json`（支持直接指定输出到个人网站数据路径） |
| `import <file> [--format auto\|csv\|json\|ccusage] [--strategy skip-overlap\|replace-range]` | 命令行批量导入 |
| `rollback <batchId>` | 回滚指定导入批次 |
| `backup [--out <path>]` | 使用 SQLite 安全备份 API 导出单文件冷备副本（可安全存往网盘） |
| `status` | 终端打印总计、各 Agent 汇总与最近同步健康状态 |

**Windows 计划任务脚本**：
- `scripts/install-scheduler.ps1`：注册 Windows 计划任务 `TokenLedgerSync`，每 30 分钟无弹窗后台静默执行 `sync`（支持自定义 `-IntervalMinutes` 与 `-ExportPath`），滚动日志写入 `data/sync.log`。
- `scripts/uninstall-scheduler.ps1`：一键干净卸载。
- `scripts/install-proxy-startup.ps1` / `uninstall-proxy-startup.ps1`（可选）：需要后台常驻本地 API 代理时一键配置开机静默拉起。

**个人网站部署交接文档（`DEPLOY_HANDOFF.md`）**：
- 项目完成后自动生成一份面向 Codex 的部署交接说明，清晰列出静态构建产物路径（`dist-static/`）、`stats.json` 契约以及自动刷新脚本参数，方便你下一步直接配合 Codex 接入个人 GitHub 仓库与个人网站。

---

## 5. 本设计的决策边界

### 已与用户确认的部分
- 采用 **方案 A**（自建统一 SQLite 长期总账 + 本机 Agent 采集 + 自调 API 接入 + 交互式 Web UI）。
- 目标涵盖本机所有主要 AI Agent 及外部自调 API，强调**长期持久化、稳定、无感、非强实时**。
- 先完整策划并制作好本地 Token 记录器及静态导出产物；个人网站线上部署留待下一步配合 Codex 完成。

### 我替你拍板的几个关键工程默认项（请审阅时顺带确认）
1. **单机安全隔离**：本阶段 `serve`（`:4789`）和 `proxy`（`:4790`）严格仅绑定 `127.0.0.1`，默认无常驻进程（仅 Windows 计划任务每 30 分钟静默 `sync`），另提供可选脚本让 `proxy` 开机自启；数据库备份通过 `backup` 命令生成独立副本，不把 WAL 活库直接放网盘多端写入。
2. **第三方 API 代理路由**：鉴于你本机已在用 DeepSeek 等兼容接口，代理采用 `/proxy/<agent>/<upstream>/...` 配置式命名上游（内置 OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter，支持自定义中转），并对不支持 `stream_options.include_usage` 的上游自动回退透传。
3. **导入防重与回滚**：批量导入默认跳过与本机日志重叠的日期（`skip-overlap`），也支持权威账单覆盖（`replace-range`）与一键批次回滚；手动录入记录支持编辑与删除。

### 留给实现者（Builder）自由裁量的部分
- 具体前端技术栈选型（建议 Vite + React + TypeScript + 轻量图表组件/ECharts，确保静态打包体积小、交互顺滑）。
- 视觉配色系统、字体排版与微交互细节（要求深浅双色、现代仪表盘质感、中文界面清晰易读）。
- 模块目录拆分、内部辅助工具与单元测试 fixture 组织方式。
