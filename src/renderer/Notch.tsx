import { useCallback, useEffect, useRef, useState } from 'react';
import type { AsstAnswer, PlanView, TaskRow } from '../shared/api';
import { Icon } from './icons';

const api = () => window.yohalio;
const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const isActive = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);
const LIMIT = 240;
type Msg = { from: 'me' | 'yo'; text: string; items?: string[]; actions?: AsstAnswer['actions'] };

/**
 * Notch: a small black bar pinned to the top edge of the screen (always on top).
 * Collapsed: next task + today's load ring. Hover or ⌘⌥Y: expands to tasks and a question box.
 */
export function Notch() {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [plan, setPlan] = useState<PlanView>({ placed: [], unplaced: [] });
  const [inbox, setInbox] = useState(0);
  const [tab, setTab] = useState<'tasks' | 'ask'>('tasks');
  const [q, setQ] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [hw, setHw] = useState(false);
  useEffect(() => { void api().notchSettings().then((x) => setHw(x.hardwareNotch)); }, []);
  const leaveTimer = useRef<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const [t, p] = await Promise.all([api().tasks(), api().planToday()]);
    setTasks(t.filter(isActive)); setInbox(t.filter((x) => x.status === 'detected').length); setPlan(p);
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [load]);
  useEffect(() => { document.documentElement.classList.add('notch-root'); }, []);

  const expand = useCallback(async (v: boolean) => {
    if (v === open) return;
    if (v) { await api().notchExpand({ expanded: true }); setOpen(true); void load(); }
    else { setOpen(false); setTimeout(() => void api().notchExpand({ expanded: false }), 180); }
  }, [open, load]);
  useEffect(() => window.yohalioEvents.on((e) => {
    if (e.type === 'toggle') { if (open) void expand(false); else { void expand(true); setTab('ask'); setTimeout(() => inputRef.current?.focus(), 120); } }
    if (e.type === 'blur' && document.activeElement !== inputRef.current) void expand(false);
  }), [open, expand]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') void expand(false); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [expand]);

  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  const work = plan.placed.reduce((s, p) => s + toMin(p.end) - toMin(p.start), 0);
  const inProg = tasks.find((t) => t.status === 'in_progress');
  const nextBlock = plan.placed.find((p) => toMin(p.end) > nowMin);
  const headline = inProg ? inProg.title : nextBlock ? nextBlock.title : tasks.length ? '今日の空き時間は埋まりました' : 'タスクはありません';
  const sub = inProg ? '作業中' : nextBlock ? `${nextBlock.start}〜` : '';
  const pct = Math.min(1, work / LIMIT);

  const ask = async (text: string) => {
    const v = text.trim(); if (!v || busy) return;
    setQ(''); setBusy(true); setMsgs((m) => [...m, { from: 'me', text: v }]);
    const a = await api().ask({ q: v });
    setMsgs((m) => [...m, { from: 'yo', text: a.text, items: a.items, actions: a.actions }]); setBusy(false);
  };
  const runAction = async (act: NonNullable<AsstAnswer['actions']>[number]['action']) => {
    if (act.kind === 'open') { await api().openMain({ screen: act.screen }); void expand(false); return; }
    if (act.kind === 'create_task') { const r = await api().createTask({ title: act.title }); setMsgs((m) => [...m, { from: 'yo', text: r.ok ? `「${act.title}」を追加しました。` : r.error.message }]); }
    if (act.kind === 'start_task') { const t = tasks.find((x) => x.id === act.taskId); if (t) { const r = await api().startTask({ taskId: t.id, expectedVersion: t.version }); setMsgs((m) => [...m, { from: 'yo', text: r.ok ? `「${t.title}」を開始しました。` : r.error.message }]); } }
    void load();
  };
  const complete = async (t: TaskRow) => {
    setDone((d) => new Set(d).add(t.id));
    setTimeout(async () => { await api().complete({ taskId: t.id, expectedVersion: t.version }); await load(); setDone((d) => { const n = new Set(d); n.delete(t.id); return n; }); }, 450);
  };

  return (
    <div className={`notch ${open ? 'open' : ''} ${hw ? 'hw' : ''}`}
      onMouseEnter={() => { window.clearTimeout(leaveTimer.current); void expand(true); }}
      onMouseLeave={() => { leaveTimer.current = window.setTimeout(() => { if (document.activeElement !== inputRef.current || !q) void expand(false); }, 450); }}>
      <div className="notch-bar" aria-label="YOHALIO ノッチ">
        <img src="./symbol-white.svg" alt="YOHALIO" width={16} height={16} />
        <div className="notch-title"><span className="nt">{headline}</span>{sub && <span className="ns">{sub}</span>}</div>
        {hw && <div className="notch-gap" aria-hidden="true" />}
        {inbox > 0 && <span className="notch-badge" aria-label={`確認待ち${inbox}件`}>{inbox}</span>}
        <svg className="ring" width="20" height="20" viewBox="0 0 20 20" role="img" aria-label={`今日の作業量 ${Math.round(pct * 100)}%`}>
          <circle cx="10" cy="10" r="7.5" fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="2.5" />
          <circle cx="10" cy="10" r="7.5" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${pct * 47.1} 47.1`} transform="rotate(-90 10 10)" />
        </svg>
      </div>
      {open && <div className="notch-panel">
        <div className="np-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>タスク <span>{tasks.length}</span></button>
          <button role="tab" aria-selected={tab === 'ask'} onClick={() => { setTab('ask'); setTimeout(() => inputRef.current?.focus(), 50); }}>質問する</button>
          <button className="np-open" onClick={() => { void api().openMain({}); void expand(false); }} aria-label="YOHALIOを開く"><Icon name="arrowRight" size={14} />開く</button>
        </div>
        {tab === 'tasks' && <div className="np-body">
          <div className="np-load"><span>今日の作業 {Math.floor(work / 60)}時間{work % 60 ? `${work % 60}分` : ''} / 4時間</span><div className="np-bar"><i style={{ width: `${pct * 100}%` }} /></div></div>
          {tasks.length === 0 ? <div className="np-empty">今日のタスクはありません。</div> : tasks.slice(0, 30).map((t) => {
            const b = plan.placed.find((p) => p.taskId === t.id);
            return (<div key={t.id} className={`np-row ${done.has(t.id) ? 'done' : ''}`}>
              <button className="np-check" aria-label={`${t.title} を完了`} onClick={() => complete(t)}><Icon name="check" size={12} /></button>
              <div className="np-t"><div>{t.title}</div><small>{[t.status === 'in_progress' ? '作業中' : b ? `${b.start}〜${b.end}` : '今日は未配置', t.project_name].filter(Boolean).join(' ・ ')}</small></div>
              {t.estimated_minutes ? <span className="np-min">{t.estimated_minutes}分</span> : null}
            </div>);
          })}
          {inbox > 0 && <button className="np-inbox" onClick={() => { void api().openMain({ screen: 'Inbox' }); void expand(false); }}><Icon name="inbox" size={14} />確認待ちの依頼 {inbox}件</button>}
        </div>}
        {tab === 'ask' && <div className="np-body np-ask">
          <div className="np-log" ref={logRef} aria-live="polite">
            {msgs.length === 0 && <div className="np-hint">
              <div>あなたのタスクと予定について答えます(AI未接続・この端末内で処理)。</div>
              <div className="np-chips">{['次は何をする?', '期限が近いのは?', '今日の予定', '空き時間は?', 'Inboxは?'].map((s) => <button key={s} onClick={() => ask(s)}>{s}</button>)}</div>
            </div>}
            {msgs.map((m, i) => <div key={i} className={`np-msg ${m.from}`}>
              <div className="bubble">{m.text}{m.items && <ul>{m.items.map((x) => <li key={x}>{x}</li>)}</ul>}
                {m.actions && <div className="np-acts">{m.actions.map((a) => <button key={a.label} onClick={() => runAction(a.action)}>{a.label}</button>)}</div>}</div>
            </div>)}
            {busy && <div className="np-msg yo"><div className="bubble typing"><i /><i /><i /></div></div>}
          </div>
          <form className="np-input" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <input ref={inputRef} aria-label="YOHALIOに質問" placeholder="質問する(例: 次は?/〇〇を追加)" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} />
            <button type="submit" aria-label="送信" disabled={!q.trim()}><Icon name="arrowUp" size={14} /></button>
          </form>
        </div>}
      </div>}
    </div>
  );
}
