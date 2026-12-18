# Token Ledger — 个人网站部署交接文档（供后续与 Codex 协作使用）

本项目已完成本地长期 Token 记录器与双模式交互式 Web UI 的构建。下一步配合 Codex 部署到你的个人网站时，可以直接按以下契约无缝集成：

## 1. 可直接部署的静态产物

运行以下命令即可生成完整的纯静态前端与最新脱敏统计数据：

```powershell
npm run sync
npm run build:static
```

产物位于 `dist-static/`：
- `dist-static/index.html`（已配置相对路径 `base: './'`，可直接挂载至任意子路径如 `/tokens/` 或独立子域名）
- `dist-static/assets/*`（打包后体积仅 ~82 KB gzipped）
- `dist-static/stats.json`（隐私脱敏的汇总数据，**不含任何 Prompt、代码、本地路径、会话标题或备注**）

静态构建版（`VITE_STATIC_MODE=true`）会自动隐藏所有本机写入/管理按钮，以纯只读交互模式运行，支持：
- 时间范围切换（7天 / 30天 / 90天 / 1年 / 全部）
- 按 Agent、按模型交叉联动筛选
- 日 / 周 / 月 / 年趋势堆叠图、各 Agent 占比环形图、365 天活跃热力图、可展开明细表、深浅色切换

## 2. 持续更新个人网站数据的两种方式（交给 Codex 选择适配）

### 方式 1：定时把 `stats.json` 导出到个人网站仓库并推送（推荐，适合静态站）
在注册 Windows 计划任务时，传入 `-ExportPath` 直接指向个人网站仓库中的静态数据文件（例如 `public/tokens/stats.json`）：

```powershell
.\scripts\install-scheduler.ps1 -IntervalMinutes 30 -ExportPath "D:\path\to\your-site\public\tokens\stats.json"
```

后续再由 Codex 配置定时 `git commit && git push`（或通过对象存储 / R2 / GitHub API 更新单个 `stats.json` 文件），即可实现个人网站上的 Token 数据长期自动刷新。

### 方式 2：自定义外部 JSON 数据源 URL
静态页面支持通过查询参数指定外部 `stats.json` 地址（例如挂在 R2 / GitHub Raw / Gist）：
`https://yoursite.com/tokens/?data=https://cdn.yoursite.com/token-stats.json`

## 3. `stats.json` 数据契约（`schemaVersion: 1`）

顶级字段：`schemaVersion`, `generatedAt`, `timezone`, `summary`, `agents`, `models`, `daily`, `dailyByAgentModel`。
前端在浏览器中基于 `dailyByAgentModel` 做全维度实时重算，无需后端数据库即可支持任意筛选组合。
