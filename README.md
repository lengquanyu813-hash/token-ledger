# Token Ledger

本地优先、长期持久化、零原生编译依赖的 AI Agent Token 总账记录器与交互式看板（支持一键部署 GitHub Pages）。

> 给 Codex / AI 助手的完整上下文请直接阅读 [AGENTS.md](./AGENTS.md) 与 [DEPLOY_HANDOFF.md](./DEPLOY_HANDOFF.md)。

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
  - Windows 计划任务每 30 分钟后台静默同步，可选 `-GitPublish` 自动将零隐私的 `public-data/stats.json` 推送到 GitHub 触发 Pages 自动更新。

## 快速开始

```powershell
# 1. 增量同步本机所有 Agent 日志并导出快照
npm run sync

# 2. 终端查看汇总状态
npm run status

# 3. 启动本地交互式 Web 看板 (http://127.0.0.1:4789)
npm run serve

# 4. 可选：启动本地 API 代理 (http://127.0.0.1:4790)
npm run proxy

# 5. 开启 Windows 每 30 分钟后台静默同步（加 -GitPublish 可同时自动更新 GitHub Pages 数据）
.\scripts\install-scheduler.ps1 -IntervalMinutes 30 -GitPublish

# 6. 一键安装 Windows 桌面端快捷方式（桌面 + 开始菜单，带独立窗口与自定义图标）
npm run install:desktop

# 7. 构建个人网站纯静态部署包 (dist-static/)
npm run build:static
```
