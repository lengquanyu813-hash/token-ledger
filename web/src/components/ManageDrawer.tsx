import React, { useState } from 'react';
import type { LiveDashboardPayload } from '../types.ts';
import { formatExact, formatTokens } from '../utils/aggregate.ts';

interface Props {
  open: boolean;
  live: LiveDashboardPayload;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

type TabKey = 'sync' | 'manual' | 'import' | 'pricing' | 'proxy' | 'agents';

export const ManageDrawer: React.FC<Props> = ({ open, live, onClose, onRefresh }) => {
  const [tab, setTab] = useState<TabKey>('sync');
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Pricing editor form
  const [pModel, setPModel] = useState('');
  const [pInput, setPInput] = useState('1.0');
  const [pCacheRead, setPCacheRead] = useState('0.1');
  const [pCacheWrite, setPCacheWrite] = useState('1.0');
  const [pOutput, setPOutput] = useState('5.0');

  // Manual form (create & inline edit)
  const [editingId, setEditingId] = useState<number | null>(null);
  const [mAgent, setMAgent] = useState('chatgpt-web');
  const [mModel, setMModel] = useState('gpt-5');
  const [mDate, setMDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mInput, setMInput] = useState('0');
  const [mCacheRead, setMCacheRead] = useState('0');
  const [mOutput, setMOutput] = useState('0');
  const [mNote, setMNote] = useState('');

  // Import form
  const [impFormat, setImpFormat] = useState<'auto' | 'csv' | 'json' | 'ccusage'>('auto');
  const [impStrategy, setImpStrategy] = useState<'skip-overlap' | 'replace-range'>('skip-overlap');
  const [impMode, setImpMode] = useState<'disjoint' | 'inclusive-input'>('disjoint');
  const [impContent, setImpContent] = useState('');
  const [impFileName, setImpFileName] = useState('');

  if (!open) return null;

  async function runAction(fn: () => Promise<string>) {
    setBusy(true);
    setStatusMsg('');
    try {
      const msg = await fn();
      setStatusMsg(msg);
      await onRefresh();
    } catch (err) {
      setStatusMsg(`操作失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSync(force = false) {
    await runAction(async () => {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '同步失败');
      if (data.status === 'busy') return '已有同步任务运行中';
      if (data.status && data.status !== 'ok') return '本次采集不完整，未更新静态快照。请查看下方诊断。';
      return `同步完成：新增 ${formatExact(data.totalTokensAdded)} tokens，并已刷新静态快照`;
    });
  }

  async function handleExport() {
    await runAction(async () => {
      const res = await fetch('/api/export', { method: 'POST', body: '{}' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '导出失败');
      return `已导出隐私脱敏静态快照：${data.outPath}（总计 ${formatTokens(data.totalTokens)}）`;
    });
  }

  async function handleBackup() {
    await runAction(async () => {
      const res = await fetch('/api/backup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '备份失败');
      return `SQLite 安全冷备已生成：${data.backupPath}`;
    });
  }

  function resetManualForm() {
    setEditingId(null);
    setMAgent('chatgpt-web');
    setMModel('gpt-5');
    setMDate(new Date().toISOString().slice(0, 10));
    setMInput('0');
    setMCacheRead('0');
    setMOutput('0');
    setMNote('');
  }

  function startEditManual(ev: LiveDashboardPayload['manualEvents'][number]) {
    setEditingId(ev.id);
    setMAgent(ev.agent);
    setMModel(ev.model);
    setMDate(ev.local_date);
    setMInput(String(ev.input_tokens));
    setMCacheRead(String(ev.cache_read_tokens));
    setMOutput(String(ev.output_tokens));
    setMNote(ev.note || '');
  }

  async function handleSaveManual(e: React.FormEvent) {
    e.preventDefault();
    const isEdit = editingId !== null;
    await runAction(async () => {
      const url = isEdit ? `/api/manual/${editingId}` : '/api/manual';
      const method = isEdit ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agent: mAgent,
          model: mModel,
          local_date: mDate,
          input_tokens: Number(mInput) || 0,
          cache_read_tokens: Number(mCacheRead) || 0,
          output_tokens: Number(mOutput) || 0,
          note: mNote || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isEdit ? '更新失败' : '录入失败'));
      resetManualForm();
      return isEdit
        ? `已更新手动条目 #${data.id}（${formatExact(data.total_tokens)} tokens）`
        : `已记录手动条目 #${data.id}（${formatExact(data.total_tokens)} tokens）`;
    });
  }

  async function handleDeleteManual(id: number) {
    await runAction(async () => {
      const res = await fetch(`/api/manual/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('删除失败');
      if (editingId === id) resetManualForm();
      return `已删除手动记录 #${id}`;
    });
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    await runAction(async () => {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          format: impFormat,
          strategy: impStrategy,
          mode: impMode,
          fileName: impFileName || 'paste-import',
          content: impContent,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '导入失败');
      setImpContent('');
      return `导入批次 ${data.batchId} 完成：新增 ${data.insertedCount} 条，跳过重叠 ${data.skippedCount} 条，替代 ${data.supersededCount} 条`;
    });
  }

  async function handleRollback(batchId: string) {
    await runAction(async () => {
      const res = await fetch(`/api/import/${encodeURIComponent(batchId)}/rollback`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '回滚失败');
      return `已回滚 ${batchId}：删除 ${data.deletedCount} 条，恢复原记录 ${data.restoredCount} 条`;
    });
  }

  async function handleSavePricing(e: React.FormEvent) {
    e.preventDefault();
    const key = pModel.trim().toLowerCase();
    if (!key) return;
    await runAction(async () => {
      const res = await fetch('/api/pricing', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          models: {
            [key]: {
              input: Number(pInput) || 0,
              cacheRead: Number(pCacheRead) || 0,
              cacheWrite: Number(pCacheWrite) || 0,
              output: Number(pOutput) || 0,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存单价失败');
      return `已保存 ${key} 单价并重算历史费用（更新 ${data.recalc?.updated ?? 0} 条记录）`;
    });
  }

  async function handleRecalcCosts() {
    await runAction(async () => {
      const res = await fetch('/api/pricing/recalc', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '重算失败');
      return `已按最新价表重算参考费用（更新 ${data.recalc?.updated ?? 0} 条，保护手工/导入 ${data.recalc?.skippedProtected ?? 0} 条）`;
    });
  }

  async function handleToggleExport(agent: string, currentInclude: number) {
    await runAction(async () => {
      const next = currentInclude ? false : true;
      const res = await fetch(`/api/agents/${encodeURIComponent(agent)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ includeInExport: next }),
      });
      if (!res.ok) throw new Error('更新失败');
      return `已将 ${agent} 设为${next ? '公开导出至个人网站' : '仅本地可见（不导出至 stats.json）'}`;
    });
  }

  const proxyBase = `http://${live.proxyInfo.host}:${live.proxyInfo.port}`;
  const localOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4789';

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <h2>本机数据管理</h2>
            <p className="card-sub">仅本机 Live Mode 可见 · 静态部署至个人网站时自动隐藏</p>
          </div>
          <button className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="drawer-tabs">
          {[
            ['sync', '采集与导出'],
            ['manual', '手动补录'],
            ['import', '批量导入/回滚'],
            ['pricing', '模型单价'],
            ['proxy', 'API 代理接入'],
            ['agents', '公开可见性'],
          ].map(([k, label]) => (
            <button
              key={k}
              className={`pill ${tab === k ? 'active' : ''}`}
              onClick={() => setTab(k as TabKey)}
            >
              {label}
            </button>
          ))}
        </div>

        {statusMsg && <div className="status-banner">{statusMsg}</div>}

        <div className="drawer-body">
          {tab === 'sync' && (
            <div className="stack">
              <div className="action-row">
                <button className="btn btn-primary" disabled={busy} onClick={() => handleSync(false)}>
                  增量同步本机 Agent
                </button>
                <button className="btn btn-secondary" disabled={busy} onClick={() => handleSync(true)}>
                  全量重扫校验
                </button>
                <button className="btn btn-secondary" disabled={busy} onClick={handleExport}>
                  导出 stats.json
                </button>
                <button className="btn btn-ghost" disabled={busy} onClick={handleBackup}>
                  备份 SQLite
                </button>
              </div>

              <h3>最近同步健康状态</h3>
              <div className="table-wrap">
                <table className="ledger-table compact">
                  <thead>
                    <tr>
                      <th>采集器</th>
                      <th>状态</th>
                      <th className="num">扫描文件</th>
                      <th className="num">新增 Token</th>
                      <th>时间 / 诊断</th>
                    </tr>
                  </thead>
                  <tbody>
                    {live.syncRuns.slice(0, 12).map((r) => (
                      <tr key={r.id}>
                        <td className="mono">{r.collector}</td>
                        <td>
                          <span className={`status-pill st-${r.status}`}>{r.status}</span>
                        </td>
                        <td className="num mono">{r.files_scanned}</td>
                        <td className="num mono">+{formatTokens(r.tokens_added)}</td>
                        <td className="cell-sub">
                          {new Date(r.finished_at).toLocaleString('zh-CN', { hour12: false })}
                          {r.error_message && <div className="err-text">{r.error_message}</div>}
                          {r.diagnostics?.length > 0 && <div>{r.diagnostics.join(' | ')}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'manual' && (
            <div className="stack">
              <form className="form-grid" onSubmit={handleSaveManual}>
                <label>
                  <span>Agent 名称</span>
                  <input value={mAgent} onChange={(e) => setMAgent(e.target.value)} required />
                </label>
                <label>
                  <span>模型</span>
                  <input value={mModel} onChange={(e) => setMModel(e.target.value)} required />
                </label>
                <label>
                  <span>日期</span>
                  <input type="date" value={mDate} onChange={(e) => setMDate(e.target.value)} required />
                </label>
                <label>
                  <span>新增输入 Token</span>
                  <input type="number" min="0" value={mInput} onChange={(e) => setMInput(e.target.value)} />
                </label>
                <label>
                  <span>缓存读取 Token</span>
                  <input type="number" min="0" value={mCacheRead} onChange={(e) => setMCacheRead(e.target.value)} />
                </label>
                <label>
                  <span>输出 Token</span>
                  <input type="number" min="0" value={mOutput} onChange={(e) => setMOutput(e.target.value)} />
                </label>
                <label className="span-2">
                  <span>备注（仅本地保留，绝不导出至个人网站）</span>
                  <input value={mNote} onChange={(e) => setMNote(e.target.value)} placeholder="可选备注" />
                </label>
                <div className="span-2 action-row">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {editingId !== null ? `更新记录 #${editingId}` : '保存手动记录'}
                  </button>
                  {editingId !== null && (
                    <button type="button" className="btn btn-ghost" disabled={busy} onClick={resetManualForm}>
                      取消编辑
                    </button>
                  )}
                </div>
              </form>

              <h3>已录入的手动记录 ({live.manualEvents.length})</h3>
              <div className="table-wrap">
                <table className="ledger-table compact">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>Agent / 模型</th>
                      <th className="num">总 Token</th>
                      <th>备注</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {live.manualEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="mono">{ev.local_date}</td>
                        <td>
                          <strong>{ev.agent}</strong> <span className="cell-sub mono">{ev.model}</span>
                        </td>
                        <td className="num mono">{formatExact(ev.total_tokens)}</td>
                        <td className="cell-sub">{ev.note || '—'}</td>
                        <td className="num">
                          <button
                            className="btn btn-ghost btn-sm"
                            disabled={busy}
                            onClick={() => startEditManual(ev)}
                          >
                            编辑
                          </button>{' '}
                          <button
                            className="btn btn-ghost btn-sm"
                            disabled={busy}
                            onClick={() => handleDeleteManual(ev.id)}
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'import' && (
            <div className="stack">
              <form className="form-grid" onSubmit={handleImport}>
                <label>
                  <span>格式</span>
                  <select value={impFormat} onChange={(e) => setImpFormat(e.target.value as typeof impFormat)}>
                    <option value="auto">自动识别 (CSV / JSON / ccusage)</option>
                    <option value="csv">CSV</option>
                    <option value="json">JSON</option>
                    <option value="ccusage">ccusage --json</option>
                  </select>
                </label>
                <label>
                  <span>与本机日志重叠策略</span>
                  <select value={impStrategy} onChange={(e) => setImpStrategy(e.target.value as typeof impStrategy)}>
                    <option value="skip-overlap">跳过已有本机日志的日期（防双倍记账）</option>
                    <option value="replace-range">以导入账单覆盖对应日期（可回滚）</option>
                  </select>
                </label>
                <label className="span-2">
                  <span>输入 Token 口径</span>
                  <select value={impMode} onChange={(e) => setImpMode(e.target.value as typeof impMode)}>
                    <option value="disjoint">互斥口径（input_tokens 不含缓存，如 Claude / ccusage）</option>
                    <option value="inclusive-input">包含缓存口径（input_tokens 已含 cache_read，如 OpenAI / Cursor 账单）</option>
                  </select>
                </label>
                <label className="span-2">
                  <span>选择文件或直接粘贴内容</span>
                  <input
                    type="file"
                    accept=".csv,.json,.txt"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setImpFileName(file.name);
                      file.text().then(setImpContent);
                    }}
                  />
                </label>
                <label className="span-2">
                  <span>导入文本内容</span>
                  <textarea
                    rows={5}
                    value={impContent}
                    onChange={(e) => setImpContent(e.target.value)}
                    placeholder="date,agent,model,input_tokens,cache_read_tokens,output_tokens&#10;2026-12-18,cursor,claude-sonnet-4,50000,10000,8000"
                    required
                  />
                </label>
                <div className="span-2">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    执行导入
                  </button>
                </div>
              </form>

              <h3>导入批次记录（支持一键回滚）</h3>
              <div className="table-wrap">
                <table className="ledger-table compact">
                  <thead>
                    <tr>
                      <th>批次</th>
                      <th>格式 / 策略</th>
                      <th className="num">新增/跳过/覆盖</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {live.importBatches.map((b) => (
                      <tr key={b.id}>
                        <td className="mono cell-sub">
                          {b.id}
                          <div>{b.file_name || ''}</div>
                        </td>
                        <td>
                          {b.format} · {b.strategy}
                        </td>
                        <td className="num mono">
                          {b.inserted_count} / {b.skipped_count} / {b.superseded_count}
                        </td>
                        <td className="num">
                          {b.rolled_back_at ? (
                            <span className="cell-sub">已回滚</span>
                          ) : (
                            <button
                              className="btn btn-ghost btn-sm"
                              disabled={busy}
                              onClick={() => handleRollback(b.id)}
                            >
                              回滚批次
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'pricing' && (
            <div className="stack">
              <p className="card-sub">
                自定义模型参考单价（单位：美元 / 百万 Token，支持前缀匹配），保存后会自动持久化到本机 <code>data/pricing.custom.json</code> 并立即重算历史估算费用：
              </p>
              <form className="form-grid" onSubmit={handleSavePricing}>
                <label className="span-2">
                  <span>模型名或前缀（点击下方列表可快速填入）</span>
                  <input
                    value={pModel}
                    onChange={(e) => setPModel(e.target.value)}
                    placeholder="例如 gpt-6.2-sol 或 qwen4-max"
                    required
                  />
                </label>
                <label>
                  <span>新增输入 ($ / 1M)</span>
                  <input type="number" step="0.01" min="0" value={pInput} onChange={(e) => setPInput(e.target.value)} />
                </label>
                <label>
                  <span>缓存读取 ($ / 1M)</span>
                  <input type="number" step="0.01" min="0" value={pCacheRead} onChange={(e) => setPCacheRead(e.target.value)} />
                </label>
                <label>
                  <span>缓存写入 ($ / 1M)</span>
                  <input type="number" step="0.01" min="0" value={pCacheWrite} onChange={(e) => setPCacheWrite(e.target.value)} />
                </label>
                <label>
                  <span>输出 ($ / 1M)</span>
                  <input type="number" step="0.01" min="0" value={pOutput} onChange={(e) => setPOutput(e.target.value)} />
                </label>
                <div className="span-2 action-row">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    保存单价并重算历史费用
                  </button>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleRecalcCosts}>
                    按最新价表重算全部参考费
                  </button>
                </div>
              </form>

              <h3>账本中已出现的模型 ({live.stats.models.length})</h3>
              <div className="table-wrap">
                <table className="ledger-table compact">
                  <thead>
                    <tr>
                      <th>模型</th>
                      <th className="num">总 Token</th>
                      <th className="num">当前参考费 ($)</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {live.stats.models.map((m) => (
                      <tr key={`${m.model}-${m.provider}`}>
                        <td className="mono">{m.model}</td>
                        <td className="num mono">{formatTokens(m.totalTokens)}</td>
                        <td className="num mono">
                          {m.estimatedCostUsd !== null ? `$${m.estimatedCostUsd.toFixed(2)}` : '未配置'}
                        </td>
                        <td className="num">
                          <button
                            className="btn btn-ghost btn-sm"
                            type="button"
                            onClick={() => {
                              setPModel(m.model);
                              const modelsMap = live.pricing?.models || {};
                              const lower = m.model.toLowerCase().trim();
                              let matched = modelsMap[lower];
                              if (!matched) {
                                let bestKey = '';
                                for (const [k, v] of Object.entries(modelsMap)) {
                                  const lk = k.toLowerCase();
                                  if (lower.startsWith(lk) && lk.length > bestKey.length) {
                                    bestKey = lk;
                                    matched = v;
                                  }
                                }
                              }
                              if (matched) {
                                setPInput(String(matched.input));
                                setPCacheRead(String(matched.cacheRead));
                                setPCacheWrite(String(matched.cacheWrite ?? matched.input));
                                setPOutput(String(matched.output));
                              }
                            }}
                          >
                            编辑单价
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'proxy' && (
            <div className="stack">
              <p className="card-sub">
                启动本地代理 <code>npm run proxy</code>（仅监听 <code>{proxyBase}</code>），将自建 Agent 或脚本的 <code>BASE_URL</code> 指向对应路径即可自动记录每次 API 调用的精确 Token。<strong>注意：请勿对已开启本地日志采集的工具（Claude Code / Codex / DeepSeek Harness）同时配置本地代理，避免双轨重复记账。</strong>
              </p>
              <div className="code-block">
                <div className="code-title">OpenAI / DeepSeek / OpenRouter 兼容示例</div>
                <pre>{`# 路径格式: ${proxyBase}/proxy/<自定义Agent名>/<上游别名>/v1
OPENAI_BASE_URL=${proxyBase}/proxy/my-agent/deepseek/v1
OPENAI_BASE_URL=${proxyBase}/proxy/my-agent/openai/v1`}</pre>
              </div>
              <div className="code-block">
                <div className="code-title">Anthropic / Gemini 代理示例</div>
                <pre>{`ANTHROPIC_BASE_URL=${proxyBase}/proxy/my-claude-bot/anthropic
GEMINI_BASE_URL=${proxyBase}/proxy/my-gemini-bot/gemini`}</pre>
              </div>
              <div className="code-block">
                <div className="code-title">轻量 REST 直接上报（适合任意脚本/语言）</div>
                <pre>{`curl -X POST ${localOrigin}/api/events \\
  -H "Content-Type: application/json" \\
  -d '{"agent":"my-script","model":"deepseek-chat","input_tokens":1200,"output_tokens":350}'`}</pre>
              </div>
            </div>
          )}

          {tab === 'agents' && (
            <div className="stack">
              <p className="card-sub">
                控制哪些 Agent 的汇总数据包含在导出给个人网站的 <code>stats.json</code> 中（默认全部公开；关闭后仅本机可见）：
              </p>
              <div className="table-wrap">
                <table className="ledger-table compact">
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>分类</th>
                      <th className="num">总 Token</th>
                      <th className="num">导出至个人网站</th>
                    </tr>
                  </thead>
                  <tbody>
                    {live.stats.agents.map((a) => {
                      const meta = live.agentsMeta.find((m) => m.agent === a.id);
                      const included = meta ? meta.include_in_export : 1;
                      return (
                        <tr key={a.id}>
                          <td>
                            <strong>{a.name}</strong> <span className="cell-sub mono">({a.id})</span>
                          </td>
                          <td className="cell-sub">{a.category}</td>
                          <td className="num mono">{formatTokens(a.totalTokens)}</td>
                          <td className="num">
                            <button
                              className={`btn btn-sm ${included ? 'btn-primary' : 'btn-ghost'}`}
                              disabled={busy}
                              onClick={() => handleToggleExport(a.id, included)}
                            >
                              {included ? '已公开' : '已隐藏'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
