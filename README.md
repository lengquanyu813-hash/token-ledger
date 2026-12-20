# Token Ledger

本地优先、长期持久化、零原生编译依赖的 AI Agent Token 总账记录器与交互式看板（支持一键部署 GitHub Pages）。

> 给 Codex / AI 助手的完整上下文请直接阅读 [AGENTS.md](./AGENTS.md) 与 [DEPLOY_HANDOFF.md](./DEPLOY_HANDOFF.md)。

## 2.0 使用说明

- 首页顶部的全账本概览和年度报告独立于图表筛选，按账本时区使用自然日。上周同期从周一算起，长短月会按两个月共有天数比较。费用为 API 参考估算，不代表实际订阅账单。
- 本地分析按工作目录末级名称归类 Codex 和可读取工作目录的 Claude Code 会话。同名目录会合并，其他工具可手动归类。项目与未知模型的本地标注保存在数据库旁的 `.labels.json` 文件，清空标注恢复默认。不会改写原始用量、模型或已导出的快照。时段统计使用本地日志和 API 的事件时间，缺少时间的日志可能使用文件修改时间。
- 覆盖导入按工具和日期替代本地日志、API 记录及旧导入。仅在持有完整日用量时使用，手动记录独立保留。覆盖冲突回滚整个批次，多次覆盖应从最新批次开始回滚。
- 自动同步不完整时返回非零状态并保留前一份导出。普通 JSONL 增量采集会校验旧前缀，可丢弃的状态存放于 `.offsets`。压缩文件变化后仍完整解压。
- 每个自然日首次成功同步后，在数据库旁的 `.backups` 目录校验并保留最近 7 份日备份和 4 份周备份。周备份为该周首次成功同步的副本。手动备份独立保存。备份仅包含 SQLite，迁移时另存本地标签、定价配置。
- 恢复演练时先将备份复制到新的目录，在独立终端把 `TOKEN_LEDGER_DB` 指向该副本，运行 `npm run status` 核对总量。确认后再安排正式切换，保留旧库及其 WAL 文件。

## 核心特性
- **永久 SQLite 总账（Node 24 内置 `node:sqlite`）**：幂等去重长期存档，原工具清理 30 天日志后历史不丢。
- **开箱支持 5 大本机 AI Agent**：
  - **OpenAI Codex**（`~/.codex/sessions/**/*.jsonl.zst` 原生解压 + `state_5.sqlite` 模型补全 + 会话重置分段去重）
  - **Antigravity**（`~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`）
  - **Claude Code**（`~/.claude/projects/**/*.jsonl`，流式 `message.id` 自动去重）
  - **DeepSeek Harness**（`~/.dsh/sessions/**/session.v4.jsonl.zstd` 多帧 zstd 原生解压 + 子代理合并 + 模型切换追踪）
  - **Cursor**（安全只读拷贝 `%APPDATA%\Cursor\User\globalStorage\state.vscdb`）
- **覆盖自调 API & 其它渠道**：
  - 多上游本地透明代理（`127.0.0.1:4790`，内置 OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter，支持自定义中转与 SSE 流式解析）
  - REST 上报接口（`POST http://127.0.0.1:4789/api/events`）
  - 手动补录（可编辑/删除）& CSV / JSON / `ccusage` 批量导入（防重叠 + 批次一键回滚）
- **GitHub Primer 风格交互看板（中文化数字单位）**：
  - 全站统一中文数字单位（`万` / `亿` / `万亿`），`Inter` + `Noto Sans SC` + `JetBrains Mono` 字体排版。
  - 双模式自动切换：本机管理模式（`Live Mode`）与纯静态网站模式（`Static Website Mode`）。
- **无感后台同步 & GitHub Pages 自动部署**：
  - 可选 Windows 计划任务。默认每 30 分钟在本地同步一次，自动发布需另行启用。

## 快速开始

### 1. 准备环境

以下步骤以 Windows PowerShell 为例。需要 Git、Node.js 24 或更高版本（推荐 24 LTS）及随附的 npm。首次克隆和安装依赖需要联网。先在终端确认版本，若找不到命令，请安装对应工具并重新打开终端。

```powershell
git --version
node --version
npm --version
```

本机已有受支持工具的使用日志即可采集，无需装齐五种工具或配置 API 密钥。没有日志时，可以启动看板后手动补录或导入数据。

### 2. 克隆、安装和构建

在准备存放项目的目录执行以下命令。已有本地副本时，直接进入包含 `package.json` 的项目根目录，从 `npm ci` 开始。

```powershell
git clone https://github.com/lengquanyu813-hash/token-ledger.git
cd token-ledger
npm ci
npm run build:web
```

`npm ci` 按已提交的 `package-lock.json` 安装依赖，会重建现有 `node_modules`。本地服务从 `dist/` 提供看板，首次启动前及更新前端后都要运行 `npm run build:web`。

### 3. 同步并打开本地看板

```powershell
npm run sync
npm run status
npm run serve
```

同步会读取配置的本机日志，将记录写入 `data/token-ledger.db`。用 `status` 查看汇总。服务启动后保持终端运行，在浏览器打开 [本地看板](http://127.0.0.1:4789/)，按 `Ctrl+C` 停止服务。下次直接运行 `npm run serve` 即可。需要更新数据时可在看板内同步。

如果看板没有记录，先看同步输出中的采集状态，再对照 [采集配置](./config/ledger.config.json) 检查日志路径。克隆仓库带来的公开快照不会自动导入本机总账。

### 可选功能

- 本地 API 代理可在另一个终端运行 `npm run proxy`，默认监听 `127.0.0.1:4790`。
- 如需 Windows 桌面和开始菜单快捷方式，运行 `npm run install:desktop`。
- 仅在本机定时采集可运行 `.\scripts\install-scheduler.ps1 -IntervalMinutes 30`。已有同名发布任务时，先核对原配置。
- `npm run build:static` 生成只读版 `dist-static/`，其中包含统计快照。构建本身不会发布。

## public-data 的公开范围

| 位置 | 用途与可见范围 |
| --- | --- |
| `data/`、`public-export/stats.json` | 本地总账及默认同步导出的快照。Git 默认忽略这两个位置，常规 `npm run sync` 不会推送。 |
| `public-data/stats.json` | Git 跟踪的公开快照。这个仓库公开，任何人均可下载文件并查看历史版本。Pages 工作流直接复制该文件到站点根目录的 `stats.json`，不会再次过滤。 |

**公开快照会披露使用规律。** 其中包含生成时间、时区、活跃日期、Agent 标识和显示名、分类、颜色、来源类型、模型、服务商、各类 Token 数量、事件数和估算费用。可按日期、Agent 和模型交叉查看，即使当天只有一条记录。

[导出器](./src/core/exporter.mjs) 排除被替代的记录和设为不导出的 Agent，不导出提示词、代码、原始日志路径、会话标识或备注字段。自定义名称、模型和服务商等文本会保留原值，请勿在这些字段填写私人信息或凭据。修改可见性只影响之后生成的快照，不能撤回已公开的历史版本。

只在本地使用时无需启用 `-GitPublish`。此选项只在干净的 `main` 工作区、无未推送提交且远端地址唯一时尝试发布。脚本使用临时 Git 索引，基于远端 `main` 仅提交公开快照。只有 `generatedAt` 变化时跳过，不再对当前工作区执行 rebase，默认发布冷却时间为 120 分钟。自动发布使用隐私邮箱，且只允许沿用上一份公开快照已有的字段和文本标签。新增工具、模型、服务商或自定义名称时会暂停发布，需要先检查并手工发布一份认可的公开快照。首次发布也需手动审核。推送到 main 会触发 Pages 部署，即使只改了文档。启用前请确认远端归属、待推送提交和要公开的字段。
