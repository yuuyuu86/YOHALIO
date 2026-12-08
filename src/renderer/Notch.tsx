import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AsstAnswer, NotchPrefs, PlanView, TaskRow, YohalioApi } from '../shared/api';
import { Icon } from './icons';

/**
 * YOHALIO edge mark. At rest half of the YOHALIO "O" shows at a screen edge; under the pointer the O slides out
 * with one line saying what is next; a click opens a card (今やる / Inbox / AI / 聞く) in the app's own look.
 * Click-through everywhere else, drag the O to slide it along the edge (drop it near another edge to move there), right-click menu, a 5-second peek when an agent
 * finishes or waits for you.
 */
const api = () => window.yohalio;
type Runs = Awaited<ReturnType<YohalioApi['runs']>>;
type Jobs = Awaited<ReturnType<YohalioApi['jobs']>>;
type CellId = 'now' | 'inbox' | 'ai';
type Bubble = CellId | 'ask' | null;
type Msg = { from: 'me' | 'yo'; text: string; items?: string[]; actions?: AsstAnswer['actions'] };

const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);
const isActive = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);

/** The brand O (never a plain circle), with today's progress as a thin line around its tile. */
function Mark({ pct, alert }: { pct: number; alert: boolean }) {
  const C = 2 * Math.PI * 25;
  return (<span className="yo-tile">
    <svg className="yo-prog" viewBox="0 0 56 56" aria-hidden="true">{pct > 0 && <circle cx="28" cy="28" r="25" strokeDasharray={`${Math.min(1, pct) * C} ${C}`} transform="rotate(-90 28 28)" />}</svg>
    <span className="yo-o" aria-hidden="true" style={{ WebkitMaskImage: 'url(./symbol-black.svg)', maskImage: 'url(./symbol-black.svg)' }} />{alert && <span className="yo-badge" aria-hidden="true" />}
  </span>);
}

export function Notch() {
  const [prefs, setPrefs] = useState<NotchPrefs | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [plan, setPlan] = useState<PlanView>({ placed: [], unplaced: [] });
  const [runs, setRuns] = useState<Runs>([]);
  const [jobs, setJobs] = useState<Jobs>([]);
  const [bubble, setBubble] = useState<Bubble>(null);
  const [held, setHeld] = useState(false); // bubble held open by click
  const [pinned, setPinned] = useState(false); // notch held open (when not always shown)
  const [revealed, setRevealed] = useState(false);
  const [peek, setPeek] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  const leave = useRef<number | undefined>(undefined);
  const hitRef = useRef(false);
  const heldRef = useRef(false); heldRef.current = held;
  const hovered = useRef(false);
  const drag = useRef<{ last: number; x0: number; y0: number; moved: boolean } | null>(null);
  const dragged = useRef(false); // the click that ends a drag does not open the card
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const typing = () => document.activeElement === inputRef.current && !!inputRef.current?.value;
  const load = useCallback(async () => {
    const [t, p, r, j] = await Promise.all([api().tasks(), api().planToday(), api().runs(), api().jobs()]);
    setTasks(t); setPlan(p); setRuns(r); setJobs(j);
  }, []);
  useEffect(() => { document.documentElement.classList.add('notch-root'); void api().notchPrefs().then(setPrefs); void load(); const t = setInterval(() => void load(), 2500); return () => clearInterval(t); }, [load]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs, bubble]);

  // Click-through: tell main whether the pointer is over something of ours.
  const setHit = useCallback((hit: boolean) => { if (hitRef.current !== hit) { hitRef.current = hit; void api().notchHit({ hit }); } }, []);
  useEffect(() => {
    const move = (e: MouseEvent) => { const over = !!(e.target instanceof Element && e.target.closest('[data-hit]')); setHit(over || !!drag.current); };
    document.addEventListener('mousemove', move);
    return () => document.removeEventListener('mousemove', move);
  }, [setHit]);

  const close = useCallback(() => { setBubble(null); setHeld(false); }, []);
  useEffect(() => window.yohalioEvents.on((e) => {
    if (e.type === 'prefs') setPrefs(e.prefs);
    if (e.type === 'pin') setPinned(e.pinned);
    if (e.type === 'toggle') { if (bubble === 'ask') close(); else { setRevealed(true); setBubble('ask'); setHeld(true); setHit(true); setTimeout(() => inputRef.current?.focus(), 80); } }
    if (e.type === 'blur' && !pinned && !typing()) { setBubble(null); setHeld(false); setRevealed(false); }
    if (e.type === 'peek') { setRevealed(true); setPeek(true); setBubble('ai'); void load(); setTimeout(() => { setPeek(false); if (!hovered.current) { setBubble((b) => (b === 'ai' ? null : b)); setRevealed(false); } }, 5000); }
  }), [bubble, close, load, setHit, pinned]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); setPinned(false); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [close]);

  const shown = !!prefs && (prefs.alwaysShow || revealed || pinned || peek || !!bubble);
  if (!prefs) return null;
  const edge = prefs.edge;

  // ---- readings ----
  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  const active = tasks.filter(isActive);
  const today0 = new Date(now); today0.setHours(0, 0, 0, 0);
  const doneToday = tasks.filter((t) => t.status === 'completed' && t.updated_at >= today0.getTime()).length;
  const candidates = tasks.filter((t) => t.status === 'detected');
  const work = plan.placed.reduce((s, p) => s + toMin(p.end) - toMin(p.start), 0);
  const LIMIT = plan.schedule?.limit ?? 240; const DAY_END = plan.schedule?.dayEnd ?? 18 * 60; const DAY_START = plan.schedule?.dayStart ?? 9 * 60;
  const loadPct = work / LIMIT;
  const running = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const review = runs.filter((r) => r.status === 'review');
  const progressPct = doneToday + active.length ? doneToday / (doneToday + active.length) : 0;
  const nextBlock = plan.placed.find((p) => toMin(p.end) > nowMin);
  const inProg = active.find((t) => t.status === 'in_progress');
  const nextTask = inProg ?? (nextBlock ? active.find((t) => t.id === nextBlock.taskId) : undefined);
  const line = inProg ? `作業中 ・ ${inProg.title}` : nextBlock ? `次 ${nextBlock.start} ・ ${nextBlock.title}` : active.length ? `今日のタスク ${active.length}件` : '今日のタスクはありません';
  const alert = candidates.length > 0 || review.length > 0;

  const tabs: { id: Exclude<Bubble, null>; name: string; count?: number }[] = [
    { id: 'now', name: '今やる' }, { id: 'inbox', name: 'Inbox', count: candidates.length }, { id: 'ai', name: 'AI', count: running.length + review.length }, { id: 'ask', name: '聞く' },
  ];
  const NAMES: Record<Exclude<Bubble, null>, string> = { now: '今やること', inbox: '確認待ち', ai: 'AI Agents', ask: 'YOHALIOに聞く' };

  const enter = () => { hovered.current = true; window.clearTimeout(leave.current); setRevealed(true); };
  /** Leaving closes everything after a short grace, unless held open from the menu, by a click, or a question is being typed. */
  const leaveAll = () => { hovered.current = false; window.clearTimeout(leave.current); leave.current = window.setTimeout(() => { if (pinned || typing() || heldRef.current) return; setBubble(null); setRevealed(false); }, 350); };
  const open = (b: Exclude<Bubble, null>) => { setBubble(b); setHeld(true); setRevealed(true); if (b === 'ask') setTimeout(() => inputRef.current?.focus(), 60); };

  const ask = async (text: string) => {
    const v = text.trim(); if (!v || busy) return;
    setQ(''); setBusy(true); setMsgs((m) => [...m, { from: 'me', text: v }]);
    const a = await api().ask({ q: v });
    setMsgs((m) => [...m, { from: 'yo', text: a.text, items: a.items, actions: a.actions }]); setBusy(false);
  };
  const runAction = async (act: NonNullable<AsstAnswer['actions']>[number]['action']) => {
    if (act.kind === 'open') { await api().openMain({ screen: act.screen }); return; }
    if (act.kind === 'create_task') { const r = await api().createTask({ title: act.title }); setMsgs((m) => [...m, { from: 'yo', text: r.ok ? `「${act.title}」を追加しました。` : r.error.message }]); }
    if (act.kind === 'start_task') { const t = active.find((x) => x.id === act.taskId); if (t) { const r = await api().startTask({ taskId: t.id, expectedVersion: t.version }); setMsgs((m) => [...m, { from: 'yo', text: r.ok ? `「${t.title}」を開始しました。` : r.error.message }]); } }
    void load();
  };
  const complete = (t: TaskRow) => {
    setDone((d) => new Set(d).add(t.id));
    setTimeout(async () => { await api().complete({ taskId: t.id, expectedVersion: t.version }); await load(); setDone((d) => { const n = new Set(d); n.delete(t.id); return n; }); }, 450);
  };
  const start = async (t: TaskRow) => { await api().startTask({ taskId: t.id, expectedVersion: t.version }); void load(); };

  const card = (id: Exclude<Bubble, null>): ReactNode => {
    if (id === 'now') return (<>
      {nextTask ? (<div className="yo-now">
        <div className="yo-k">{inProg ? '作業中' : '次にやること'}{!inProg && nextBlock && <span> ・ {nextBlock.start}〜{nextBlock.end}</span>}</div>
        <div className="yo-big">{nextTask.title}</div>
        <div className="yo-acts">
          {!inProg && <button className="yo-btn primary" onClick={() => start(nextTask)}><Icon name="play" size={13} />開始</button>}
          <button className={`yo-btn ${inProg ? 'primary' : ''}`} onClick={() => complete(nextTask)}><Icon name="check" size={13} />完了</button>
        </div>
      </div>) : <div className="yo-sub">{active.length ? '今日の空き時間に入っているタスクはありません。' : '残っているタスクはありません。'}</div>}
      <div className="yo-meter" title={`今日の作業 ${dur(work)} / 上限 ${dur(LIMIT)}`}><i style={{ width: `${Math.min(100, loadPct * 100)}%` }} className={loadPct >= 1 ? 'over' : ''} /></div>
      <div className="yo-sub">完了 {doneToday} ・ 残り {active.length} ・ 作業 {dur(work)} / {dur(LIMIT)} ・ {Math.floor(DAY_END / 60)}:{String(DAY_END % 60).padStart(2, '0')}まで あと{dur(Math.max(0, DAY_END - Math.max(nowMin, DAY_START)))}</div>
      {plan.unplaced.length > 0 && <div className="yo-sub bad">{plan.unplaced.length}件は今日の時間に入りません</div>}
      <div className="yo-list">{active.filter((t) => t.id !== nextTask?.id).slice(0, 6).map((t) => {
        const b = plan.placed.find((p) => p.taskId === t.id);
        return (<div key={t.id} className={`yo-task ${done.has(t.id) ? 'done' : ''}`}>
          <span className="yo-time">{b ? b.start : '—'}</span>
          <button className="yo-check" aria-label={`${t.title} を完了`} onClick={() => complete(t)}><Icon name="check" size={11} /></button>
          <div className="yo-tt">{t.title}</div>
        </div>);
      })}</div>
      <button className="yo-link" onClick={() => api().openMain({ screen: 'Today' })}>Todayを開く<Icon name="arrowRight" size={13} /></button>
    </>);
    if (id === 'inbox') return (<>
      {candidates.length === 0 ? <div className="yo-sub">確認待ちの依頼はありません。</div> : <div className="yo-list">{candidates.slice(0, 6).map((t) => <div key={t.id} className="yo-task"><span className="yo-dot" /><div className="yo-tt">{t.title}</div></div>)}</div>}
      {candidates.length > 0 && <div className="yo-sub">タスクに追加しても、Todayで「今日やる」を選ぶまで予定には入りません。</div>}
      <button className="yo-link" onClick={() => api().openMain({ screen: 'Inbox' })}>Inboxで確認<Icon name="arrowRight" size={13} /></button>
    </>);
    if (id === 'ai') return (<>
      {peek && <div className="yo-peek">{review.length ? '確認が必要です' : '完了しました'}</div>}
      {running.length === 0 && review.length === 0 && !peek && <div className="yo-sub">実行中の作業はありません。</div>}
      {peek && running.length === 0 && jobs.filter((j) => j.status === 'completed').slice(0, 1).map((j) => <div key={j.id} className="yo-task"><span className="yo-check on"><Icon name="check" size={11} /></span><div className="yo-tt">デモ調査<small>{j.steps} / {j.steps} 工程 ・ 完了</small></div></div>)}
      {running.map((j) => <div key={j.id} className="yo-job"><div className="yo-row"><span>デモ調査</span><span className="yo-muted">{j.status === 'queued' ? '待機中' : `${j.done} / ${j.steps} 工程`}</span></div>
        <div className="yo-meter"><i style={{ width: `${(j.done / j.steps) * 100}%` }} /></div></div>)}
      {review.map((r) => <div key={r.id} className="yo-task"><span className="yo-dot" /><div className="yo-tt">{r.task_title ?? '作業'}<small>成果物の確認待ち</small></div></div>)}
      <button className="yo-link" onClick={() => api().openMain({ screen: 'AI Agents' })}>AI Agentsを開く<Icon name="arrowRight" size={13} /></button>
    </>);
    return (<>
      <div className="yo-log" ref={logRef} aria-live="polite">
        {msgs.length === 0 && <div className="yo-chips">{['次は何をする?', '期限が近いのは?', '今日の予定', '空き時間は?', 'Inboxは?'].map((x) => <button key={x} onClick={() => ask(x)}>{x}</button>)}</div>}
        {msgs.map((m, i) => <div key={i} className={`yo-msg ${m.from}`}><div className="bubble">{m.text}{m.items && <ul>{m.items.map((x) => <li key={x}>{x}</li>)}</ul>}
          {m.actions && <div className="yo-chips acts">{m.actions.map((a) => <button key={a.label} onClick={() => runAction(a.action)}>{a.label}</button>)}</div>}</div></div>)}
        {busy && <div className="yo-msg yo"><div className="bubble typing"><i /><i /><i /></div></div>}
      </div>
      <form className="yo-input" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <input ref={inputRef} aria-label="YOHALIOに質問" placeholder="次は?/〇〇を追加" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} />
        <button type="submit" aria-label="送信" disabled={!q.trim()}><Icon name="arrowUp" size={13} /></button>
      </form>
      <div className="yo-sub">端末内のデータから答えます(AI未接続)</div>
    </>);
  };

  const vertical = edge === 'right' || edge === 'left';
  return (
    <div className={`yo edge-${edge} size-${prefs.scale} ${shown ? 'shown' : 'rest'} ${bubble ? 'carded' : ''}`}>
      <div className="yo-stack" data-hit onMouseEnter={enter} onMouseLeave={leaveAll}
        onContextMenu={(e) => { e.preventDefault(); void api().notchMenu({ pinned }); }}
        onPointerDown={(e) => {
          // Drag the O (or anything with ⌥) to move it. Inside the card, plain drags stay text/scroll gestures.
          if (e.button !== 0 || (!e.altKey && !(e.target instanceof Element && e.target.closest('.yo-mark')))) return;
          drag.current = { last: vertical ? e.screenY : e.screenX, x0: e.screenX, y0: e.screenY, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          const g = drag.current; if (!g) return;
          if (!g.moved) { if (Math.hypot(e.screenX - g.x0, e.screenY - g.y0) < 5) return; g.moved = true; document.documentElement.classList.add('yo-dragging'); }
          const cur = vertical ? e.screenY : e.screenX; const d = cur - g.last; if (Math.abs(d) >= 1) { g.last = cur; void api().notchMoveBy({ delta: d }); } }}
        onPointerUp={(e) => {
          const g = drag.current; drag.current = null; if (!g?.moved) return;
          document.documentElement.classList.remove('yo-dragging'); dragged.current = true; setTimeout(() => { dragged.current = false; }, 0);
          // Dropped close to another screen edge: move there, at the drop point.
          const W = window.screen.width, H = window.screen.height, x = e.screenX, y = e.screenY;
          const near = ([['right', W - x], ['left', x], ['top', y], ['bottom', H - y]] as const).reduce((a, b) => (b[1] < a[1] ? b : a));
          if (near[0] !== edge && near[1] < 140) { const v = near[0] === 'right' || near[0] === 'left'; const off = v ? (y - 320) / Math.max(1, H - 640) : (x - 320) / Math.max(1, W - 640); void api().setNotchPrefs({ edge: near[0], offset: Math.min(1, Math.max(0, off)) }); }
          else void api().notchMoveEnd(); }}>
        <button className="yo-mark" aria-label={`YOHALIO ・ ${line}`} aria-expanded={!!bubble} title="クリックで開く ・ ドラッグで移動(⌘⌥Y で質問)"
          onClick={() => { if (dragged.current) return; if (bubble) close(); else open(alert && candidates.length ? 'inbox' : review.length ? 'ai' : 'now'); }}>
          <Mark pct={progressPct} alert={alert} />
        </button>
        {shown && !bubble && <button className="yo-line" onClick={() => open('now')}>{line}</button>}
        {bubble && (
          <div className="yo-card" role="dialog" aria-label={NAMES[bubble]}>
            <div className="yo-tabs" role="tablist">{tabs.map((tb) => (
              <button key={tb.id} role="tab" aria-selected={bubble === tb.id} onClick={() => open(tb.id)}>{tb.name}{tb.count ? <span className="yo-n">{tb.count}</span> : null}</button>))}
              <button className="yo-x" aria-label="閉じる" onClick={close}><Icon name="close" size={13} /></button>
            </div>
            <div className="yo-body" key={bubble}>{card(bubble)}</div>
          </div>)}
      </div>
    </div>
  );
}
