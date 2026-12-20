import { useEffect, useState } from 'react';
import { formatTokens } from '../utils/aggregate.ts';
import './PrivateInsights.css';

type Row = {key:string; agent:string; date:string; tokens:number; label:string};
type Session = Row & {events:number; auto:string; output:number};
type Data = {
  hours:number[];
  sessions:Session[];
  unknown:(Row & {cost:number|null})[];
  health:{collector:string;lastOk:string}[];
};

function Labels({row, hint, save}:{row:Row;hint:string;save:(key:string,value:string)=>void}) {
  return <form onSubmit={e=>{
    e.preventDefault();
    save(row.key, String(new FormData(e.currentTarget).get('label') || ''));
  }}>
    <input name="label" maxLength={80} key={row.key+row.label} defaultValue={row.label}
      aria-label={hint} placeholder={hint} list={row.key.startsWith('project-')?'local-projects':undefined}/>
    <button className="btn btn-secondary">保存</button>
  </form>;
}

export function PrivateInsights({generation}:{generation:string}) {
  const [open,toggle] = useState(false);
  const [data,set] = useState<Data>();
  const [message,notify] = useState('');
  const [filter,choose] = useState('');
  const [limit,more] = useState(10);
  const [unknown,showUnknown] = useState(false);
  const url = '/api/private-insights';
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    fetch(url,{signal:controller.signal,cache:'no-store'}).then(r=>{
      if (!r.ok) throw Error();
      return r.json();
    }).then(set).catch(()=>{if (!controller.signal.aborted) notify('无法加载本地分析，请确认本地服务已更新。')});
    return ()=>controller.abort();
  },[open,generation]);

  async function save(key:string,value:string) {
    try {
      const res = await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,value})});
      if (!res.ok) throw Error();
      const result:Data = await res.json();
      set(result);
      if (filter && !result.sessions.some(s=>project(s)===filter)) choose('');
      notify('标注已保存，仅用于本地分析');
    } catch { notify('保存失败，请重试'); }
  }
  const project = (s:Session)=>s.label || s.auto || '未归类';
  const groups = new Map<string,{tokens:number;tools:Set<string>;output:number}>();
  for (const s of data?.sessions || []) {
    const name = project(s);
    const group = groups.get(name) || {tokens:0,tools:new Set<string>(),output:0};
    group.tokens += s.tokens;
    group.tools.add(s.agent);
    group.output += s.output;
    groups.set(name,group);
  }
  const ranked = [...groups].sort((a,b)=>b[1].tokens-a[1].tokens);
  const sessions = data?.sessions.filter(s=>s.key && (!filter || project(s)===filter)) || [];
  const selected = groups.get(filter);
  return <details className="glass-card private-panel" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>本地分析 · 项目与会话排行</summary>
    <span role="status">{message}</span>
    {!data ? !message && '正在读取本地账本…' : <>
      <p>全部历史 · 按工作目录末级名称合并同名项目。可手动修改分类，清空后恢复自动识别。标注不写入总账和公开页面。</p>
      <div className="private-actions">
        <button className="btn btn-secondary" aria-pressed={!unknown} onClick={()=>showUnknown(false)}>项目与会话</button>
        <button className="btn btn-secondary" aria-pressed={unknown} onClick={()=>showUnknown(true)}>未知模型 · {data.unknown.length} 条</button>
      </div>
      {unknown ? <>
        <p>输入模型名可按本地价目表试算 API 等价费用，未匹配的价格显示为 —。标注不改变原始计价。</p>
        {data.unknown.map(r=><div className="private-row" key={r.key}>
          <span>{r.agent} · {r.date} · #{r.key.slice(6)}</span>
          <b>{formatTokens(r.tokens)} · {r.cost == null ? '—' : '$'+r.cost.toFixed(4)}</b>
          <Labels row={r} hint="模型名称" save={save}/>
        </div>)}
      </> : <>
        <div className="project-list">
          {ranked.map(([name,g])=><button key={name} aria-pressed={filter===name}
            onClick={()=>{choose(filter===name?'':name);more(10)}}>
            <b>{name}</b><span>{formatTokens(g.tokens)}</span>
            <i style={{width:(100*g.tokens/Math.max(1,ranked[0][1].tokens))+'%'}}/>
          </button>)}
        </div>
        <p>{filter || '全部项目'} · {sessions.length} 个会话
          {selected && ' · '+[...selected.tools].join(' / ')+' · 输出 '+formatTokens(selected.output)}
          {filter && <button className="btn btn-ghost" onClick={()=>choose('')}>清除筛选</button>}</p>
        {sessions.slice(0,limit).map((r,i)=><div className="private-row" key={r.key}>
          <span>{i+1}. {r.agent} · {r.date} · {r.key.slice(-6)}<br/>{project(r)}</span>
          <b>{formatTokens(r.tokens)} · {r.events} 条</b>
          <Labels row={r} hint={r.auto || '项目名称'} save={save}/>
        </div>)}
        {sessions.length>limit && <button className="btn btn-secondary" onClick={()=>more(limit+20)}>查看更多会话</button>}
        <p>项目总量包含无会话标识的记录，排行仅列可识别的会话。</p>
      </>}
      <p>各时段用量 · 按账本时区汇总日志与 API 记录</p>
      <div className="private-hours">{Array.from({length:8},(_,i)=>{
        const volume = data.hours.slice(3*i,3*i+3).reduce((a,b)=>a+b,0);
        return <span key={i}>{i*3}–{i*3+3} 时<b>{formatTokens(volume)}</b></span>;
      })}</div>
      <p>最近成功同步</p>
      <div className="private-actions">{data.health.map(h=><span key={h.collector}>{h.collector} · {new Date(h.lastOk).toLocaleString('zh-CN')}</span>)}</div>
    </>}
  </details>;
}
