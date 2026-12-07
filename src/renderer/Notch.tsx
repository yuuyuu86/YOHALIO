import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AsstAnswer, NotchPrefs, PlanView, TaskRow, YohalioApi } from '../shared/api';
import { Icon } from './icons';

/**
 * YOHALIO side notch — interaction model after vinzdg/codenotch (MIT), written from scratch:
 * a black notch welded to a screen edge with concave corners, a stack of rings (glyph + label),
 * a speech-bubble card beside the hovered ring, click-through everywhere else, ⌥-drag to slide,
 * right-click menu, and a 5-second peek when an agent finishes or waits for you.
 */
const api = () => window.yohalio;
type Runs = Awaited<ReturnType<YohalioApi['runs']>>;
type Jobs = Awaited<ReturnType<YohalioApi['jobs']>>;
type CellId = 'today' | 'tasks' | 'inbox' | 'ai';
type Bubble = CellId | 'ask' | null;
type Msg = { from: 'me' | 'yo'; text: string; items?: string[]; actions?: AsstAnswer['actions'] };

const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);
const isActive = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);
/** Load colours (more = closer to the limit), same thresholds as codenotch. Never purple. */
const burn = (p: number) => (p >= 0.8 ? '#FF4500' : p >= 0.5 ? '#F5E400' : '#28E07B');
const PROGRESS = '#28E07B';
const AMBER = '#FFB020';

function Ring({ pct, color, glyph, busy, waiting, dim }: { pct: number; color: string; glyph: string; busy?: boolean; waiting?: boolean; dim?: boolean }) {
  const C = 2 * Math.PI * 19;
  return (
    <span className={`cn-ring ${waiting ? 'waiting' : ''} ${dim ? 'dim' : ''}`}>
      <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <circle cx="22" cy="22" r="19" className="track" />
        {pct > 0 && <circle cx="22" cy="22" r="19" className="fill" stroke={waiting ? AMBER : color} strokeDasharray={`${Math.min(1, pct) * C} ${C}`} transform="rotate(-90 22 22)" />}
        {busy && <circle cx="22" cy="22" r="13.5" className="busy" strokeDasharray="18 70" />}
      </svg>
      <span className="glyph"><Icon name={glyph} size={18} /></span>
    </span>
  );
}

function Corner({ cls, size }: { cls: string; size: number }) {
  return <svg className={`cn-corner ${cls}`} viewBox="0 0 18 18" width={size} height={size} style={{ visibility: size < 0.5 ? 'hidden' : 'visible' }} aria-hidden="true"><path d="M18 0V18H0A18 18 0 0 0 18 0Z" /></svg>;
}

/**
 * Spring with SwiftUI's parameters (response, dampingFraction), integrated every frame.
 * Codenotch folds and unfolds on spring(response 0.62, damping 0.72): slow enough to have mass,
 * with one soft overshoot. Reduced Motion jumps straight to the target.
 */
function useSpring(target: number, response: number, damping: number): number {
  const [v, setV] = useState(target);
  const st = useRef({ x: target, vel: 0, raf: 0 });
  useEffect(() => {
    const s = st.current;
    cancelAnimationFrame(s.raf);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { s.x = target; s.vel = 0; setV(target); return; }
    const k = (2 * Math.PI / response) ** 2, c = (4 * Math.PI * damping) / response;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      s.vel += (-k * (s.x - target) - c * s.vel) * dt; s.x += s.vel * dt;
      if (Math.abs(s.x - target) < 0.0005 && Math.abs(s.vel) < 0.002) { s.x = target; s.vel = 0; setV(target); return; }
      setV(s.x); s.raf = requestAnimationFrame(step);
    };
    s.raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(s.raf);
  }, [target, response, damping]);
  return v;
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const PILL = { along: 80, across: 10 }; // the folded notch: a deliberate handle, not a sliver
const HOT = { along: 170, across: 36 }; // the pill is small, so the region that wakes it is larger
const OUT = 11;
/** Flare radius: codenotch's is ~38pt against a 70pt body, and the ask orb nests in it. */
const FLARE = 38;
const ORB_ARC = { r: 28.5, quarter: 44.77, circ: 179.07 }; // contents slide this far toward the edge while folded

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
  const hovered = useRef(false);
  const drag = useRef<{ last: number } | null>(null);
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
  const t = useSpring(shown ? 1 : 0, 0.62, 0.72);
  const contentRef = useRef<HTMLDivElement>(null);
  const cellRefs = useRef<Record<string, HTMLElement | null>>({});
  const orbRef = useRef<HTMLButtonElement>(null);
  const [orbHover, setOrbHover] = useState(false);
  const [orbSpins, setOrbSpins] = useState(0);
  const [full, setFull] = useState({ w: 72, h: 360 });
  useEffect(() => {
    const el = contentRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setFull({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el); return () => ro.disconnect();
  }, [prefs?.edge, prefs?.scale]);
  const [, force] = useState(0);
  useEffect(() => { const r = () => force((x) => x + 1); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r); }, []);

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

  const cells: { id: CellId; name: string; glyph: string; label: string; ring: ReactNode }[] = [
    { id: 'today', name: '今日の作業量', glyph: 'clock', label: `${Math.round(loadPct * 100)}%`, ring: <Ring pct={loadPct} color={burn(loadPct)} glyph="clock" /> },
    { id: 'tasks', name: '今日のタスク', glyph: 'check', label: `${active.length}`, ring: <Ring pct={progressPct} color={PROGRESS} glyph="check" busy={!!inProg} /> },
    { id: 'inbox', name: '確認待ち', glyph: 'inbox', label: `${candidates.length}`, ring: <Ring pct={candidates.length ? 1 : 0} color={AMBER} glyph="inbox" waiting={candidates.length > 0} dim={!candidates.length} /> },
    { id: 'ai', name: 'AI Agents', glyph: 'sparkle', label: running.length ? `${running.length}` : review.length ? `${review.length}` : '—', ring: <Ring pct={running.length ? (running[0].done / running[0].steps) : review.length ? 1 : 0} color={PROGRESS} glyph="sparkle" busy={running.length > 0} waiting={review.length > 0} dim={!running.length && !review.length} /> },
  ];

  const enter = (b: Bubble) => { hovered.current = true; window.clearTimeout(leave.current); setRevealed(true); if (!(held && bubble === 'ask')) setBubble(b); };
  /** Leaving the notch closes everything after a short grace, unless held open from the menu or a question is being typed. */
  const leaveAll = () => { hovered.current = false; window.clearTimeout(leave.current); leave.current = window.setTimeout(() => { if (pinned || typing()) return; setBubble(null); setHeld(false); setRevealed(false); }, 350); };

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

  const card = (id: Bubble): ReactNode => {
    if (id === 'today') return (<>
      <div className="cn-h"><Icon name="clock" size={16} />今日の作業量</div>
      <div className="cn-win"><div className="cn-row"><span>予定した作業</span><span className="muted">{Math.floor(DAY_END / 60)}:{String(DAY_END % 60).padStart(2, '0')}まで あと{dur(Math.max(0, DAY_END - Math.max(nowMin, DAY_START)))}</span></div>
        <div className="cn-bar"><i style={{ width: `${Math.min(100, loadPct * 100)}%`, background: burn(loadPct) }} /></div><div className="cn-sub">{Math.round(loadPct * 100)}% 使用 ・ {dur(work)} / {dur(LIMIT)}</div></div>
      <div className="cn-win"><div className="cn-row"><span>{inProg ? '作業中' : '次の作業'}</span><span className="muted">{inProg ? '' : nextBlock ? `${nextBlock.start}〜${nextBlock.end}` : ''}</span></div>
        <div className="cn-title">{inProg?.title ?? nextBlock?.title ?? (active.length ? '今日の空き時間には入りません' : 'タスクはありません')}</div></div>
      {plan.unplaced.length > 0 && <div className="cn-sub">{plan.unplaced.length}件は今日の時間に入りません</div>}
    </>);
    if (id === 'tasks') return (<>
      <div className="cn-h"><Icon name="check" size={16} />今日のタスク<span className="muted cn-hr">完了 {doneToday} / 残り {active.length}</span></div>
      <div className="cn-bar"><i style={{ width: `${progressPct * 100}%`, background: PROGRESS }} /></div>
      <div className="cn-list">{active.length === 0 ? <div className="cn-sub">残っているタスクはありません。</div> : active.slice(0, 7).map((t) => {
        const b = plan.placed.find((p) => p.taskId === t.id);
        return (<div key={t.id} className={`cn-task ${done.has(t.id) ? 'done' : ''}`}>
          <button className="cn-check" aria-label={`${t.title} を完了`} onClick={() => complete(t)}><Icon name="check" size={11} /></button>
          <div className="cn-tt"><div>{t.title}</div><small>{t.status === 'in_progress' ? '作業中' : b ? `${b.start}〜${b.end}` : '今日は未配置'}{t.project_name ? ` ・ ${t.project_name}` : ''}</small></div>
        </div>);
      })}</div>
      <button className="cn-link" onClick={() => api().openMain({ screen: 'Today' })}>Todayを開く<Icon name="arrowRight" size={13} /></button>
    </>);
    if (id === 'inbox') return (<>
      <div className="cn-h"><Icon name="inbox" size={16} />確認待ち<span className="muted cn-hr">{candidates.length}件</span></div>
      {candidates.length === 0 ? <div className="cn-sub">確認待ちの依頼はありません。</div> : <div className="cn-list">{candidates.slice(0, 5).map((t) => <div key={t.id} className="cn-task"><span className="cn-dot" /><div className="cn-tt"><div>{t.title}</div><small>タスクに追加しても、Todayで「今日やる」を選ぶまで予定には入りません</small></div></div>)}</div>}
      <button className="cn-link" onClick={() => api().openMain({ screen: 'Inbox' })}>Inboxで確認<Icon name="arrowRight" size={13} /></button>
    </>);
    if (id === 'ai') return (<>
      <div className="cn-h"><Icon name="sparkle" size={16} />AI Agents{peek && <span className="cn-peek">{review.length ? '確認が必要です' : '完了しました'}</span>}</div>
      {running.length === 0 && review.length === 0 && !peek && <div className="cn-sub">実行中の作業はありません。</div>}
      {peek && running.length === 0 && jobs.filter((j) => j.status === 'completed').slice(0, 1).map((j) => <div key={j.id} className="cn-task"><span className="cn-check" style={{ background: PROGRESS, borderColor: PROGRESS, color: '#000' }}><Icon name="check" size={11} /></span><div className="cn-tt"><div>デモ調査</div><small>{j.steps} / {j.steps} 工程 ・ 完了</small></div></div>)}
      {running.map((j) => <div key={j.id} className="cn-win"><div className="cn-row"><span>デモ調査</span><span className="muted">{j.status === 'queued' ? '待機中' : '実行中'}</span></div>
        <div className="cn-bar"><i style={{ width: `${(j.done / j.steps) * 100}%`, background: PROGRESS }} /></div><div className="cn-sub">{j.done} / {j.steps} 工程</div></div>)}
      {review.map((r) => <div key={r.id} className="cn-task"><span className="cn-dot amber" /><div className="cn-tt"><div>{r.task_title ?? '作業'}</div><small>成果物の確認待ち</small></div></div>)}
      <button className="cn-link" onClick={() => api().openMain({ screen: 'AI Agents' })}>AI Agentsを開く<Icon name="arrowRight" size={13} /></button>
    </>);
    if (id === 'ask') return (<>
      <div className="cn-h"><Icon name="sparkle" size={16} />YOHALIOに聞く<span className="muted cn-hr">AI未接続・端末内</span></div>
      <div className="cn-log" ref={logRef} aria-live="polite">
        {msgs.length === 0 && <div className="cn-chips">{['次は何をする?', '期限が近いのは?', '今日の予定', '空き時間は?', 'Inboxは?'].map((s) => <button key={s} onClick={() => ask(s)}>{s}</button>)}</div>}
        {msgs.map((m, i) => <div key={i} className={`cn-msg ${m.from}`}><div className="bubble">{m.text}{m.items && <ul>{m.items.map((x) => <li key={x}>{x}</li>)}</ul>}
          {m.actions && <div className="cn-acts">{m.actions.map((a) => <button key={a.label} onClick={() => runAction(a.action)}>{a.label}</button>)}</div>}</div></div>)}
        {busy && <div className="cn-msg yo"><div className="bubble typing"><i /><i /><i /></div></div>}
      </div>
      <form className="cn-input" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <input ref={inputRef} aria-label="YOHALIOに質問" placeholder="次は?/〇〇を追加" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} />
        <button type="submit" aria-label="送信" disabled={!q.trim()}><Icon name="arrowUp" size={13} /></button>
      </form>
    </>);
    return null;
  };

  const vertical = edge === 'right' || edge === 'left';
  const corners = edge === 'right' ? ['', 'fy'] : edge === 'left' ? ['fx', 'fxy'] : edge === 'top' ? ['fy', 'fxy'] : ['', 'fx'];
  const tc = Math.max(0, t);
  // The shape morphs from the resting pill to the full notch on the spring (it may overshoot slightly past 1).
  const along = lerp(PILL.along, vertical ? full.h : full.w, t);
  const across = lerp(PILL.across, vertical ? full.w : full.h, t);
  const radius = lerp(PILL.across / 2, 26, Math.min(1, tc));
  const flare = FLARE * Math.min(1.1, tc);
  const bodyStyle: React.CSSProperties = {
    width: vertical ? across : along, height: vertical ? along : across,
    borderRadius: edge === 'right' ? `${radius}px 0 0 ${radius}px` : edge === 'left' ? `0 ${radius}px ${radius}px 0` : edge === 'top' ? `0 0 ${radius}px ${radius}px` : `${radius}px ${radius}px 0 0`,
  };
  const outward = edge === 'right' ? [OUT, 0] : edge === 'left' ? [-OUT, 0] : edge === 'top' ? [0, -OUT] : [0, OUT];
  // Cards float in a layer of their own (outside the clip), beside the element they explain.
  const anchor = bubble ? (bubble === 'ask' ? orbRef.current : cellRefs.current[bubble]) : null;
  const ar = anchor?.getBoundingClientRect();
  const GAP = 16;
  const cardPos: React.CSSProperties | undefined = ar && (edge === 'right' ? { right: window.innerWidth - ar.left + GAP, top: ar.top + ar.height / 2 }
    : edge === 'left' ? { left: ar.right + GAP, top: ar.top + ar.height / 2 }
    : edge === 'top' ? { top: ar.bottom + GAP, left: ar.left + ar.width / 2 } : { bottom: window.innerHeight - ar.top + GAP, left: ar.left + ar.width / 2 });
  const cardName = bubble === 'ask' ? 'YOHALIOに聞く' : cells.find((c) => c.id === bubble)?.name;
  return (
    <div className={`cn edge-${edge} size-${prefs.scale} ${shown ? 'shown' : 'rest'}`}>
      {!shown && <span className="cn-hot" data-hit aria-hidden="true" style={vertical ? { width: HOT.across, height: HOT.along } : { width: HOT.along, height: HOT.across }} onMouseEnter={() => enter(null)} />}
      <div className="cn-stack">
        <div className="cn-body-wrap" data-hit onMouseEnter={() => enter(bubble)} onMouseLeave={leaveAll}
          onContextMenu={(e) => { e.preventDefault(); void api().notchMenu({ pinned }); }}
          onPointerDown={(e) => { if (!e.altKey) return; e.preventDefault(); drag.current = { last: vertical ? e.screenY : e.screenX }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => { if (!drag.current) return; const cur = vertical ? e.screenY : e.screenX; const d = cur - drag.current.last; if (Math.abs(d) >= 1) { drag.current.last = cur; void api().notchMoveBy({ delta: d }); } }}
          onPointerUp={() => { if (drag.current) { drag.current = null; void api().notchMoveEnd(); } }}>
          <Corner cls={`c1 ${corners[0]}`} size={flare} />
          <div className="cn-body" style={bodyStyle} role="toolbar" aria-label="YOHALIO ノッチ" onClick={(e) => { if (e.target === e.currentTarget && !prefs.alwaysShow) setPinned(!pinned); }}>
            {/* Contents keep their expanded layout while folding; the body's clip conceals them. */}
            <div className={`cn-content ${shown ? 'in' : 'out'}`} ref={contentRef} aria-hidden={!shown}>
              {cells.map((c, i) => (
                <div key={c.id} className={`cn-cell ${bubble === c.id ? 'active' : ''}`} ref={(el) => { cellRefs.current[c.id] = el; }}
                  style={{ transitionDelay: shown ? `${Math.min(i * 45, 180)}ms` : '0ms', transform: shown ? 'none' : `translate(${outward[0]}px, ${outward[1]}px)` }}>
                  <button className="cn-cell-btn" tabIndex={shown ? 0 : -1} aria-label={`${c.name} ${c.label}`} aria-expanded={bubble === c.id}
                    onMouseEnter={() => enter(c.id)} onFocus={() => setBubble(c.id)}
                    onClick={() => setBubble(bubble === c.id ? null : c.id)}>
                    {c.ring}<span className="cn-label">{c.label}</span>
                  </button>
                </div>))}
            </div>
          </div>
          <div className="cn-c2">
            <Corner cls={`c2 ${corners[1]}`} size={flare} />
            {/* The ask orb, after codenotch's settings orb: centred on the far flare's own centre. At rest only a
                quarter arc of it shows, concentric with the flare and tucked into its pocket; under the pointer the
                same circle fills in and takes its glyph. Folding, the arc goes into the black. */}
            <button ref={orbRef} className={`cn-handle ${orbHover || bubble === 'ask' ? 'hover' : ''} ${shown ? '' : 'folded'}`} data-hit={shown ? '' : undefined} tabIndex={shown ? 0 : -1}
              style={{ left: edge === 'right' ? 0 : flare, top: edge === 'bottom' ? 0 : flare, ['--spins' as string]: orbSpins } as React.CSSProperties}
              aria-label="YOHALIOに聞く(⌘⌥Y)" title="YOHALIOに聞く(⌘⌥Y)"
              onMouseEnter={() => { window.clearTimeout(leave.current); hovered.current = true; setOrbHover(true); }} onMouseLeave={() => { setOrbHover(false); leaveAll(); }}
              onClick={() => { setOrbSpins((n) => n + 1); if (bubble === 'ask') close(); else { setBubble('ask'); setHeld(true); setTimeout(() => inputRef.current?.focus(), 60); } }}>
              <svg className="h-rest" viewBox="-36 -36 72 72" aria-hidden="true">
                <circle className="h-ring" r={ORB_ARC.r} fill="none" strokeWidth="12.8" strokeLinecap="round" strokeDasharray={`${ORB_ARC.quarter} ${ORB_ARC.circ}`} />
                <circle className="h-fill" r={ORB_ARC.r} fill="none" strokeWidth="10.8" strokeLinecap="round" strokeDasharray={`${ORB_ARC.quarter} ${ORB_ARC.circ}`} />
              </svg>
              <span className="h-disc" />
              <span className="h-glyph"><Icon name="sparkle" size={21} /></span>
            </button>
          </div>
        </div>
      </div>
      {bubble && cardPos && (
        <div className={`cn-card ${bubble === 'ask' ? 'ask' : ''}`} key={bubble === 'ask' ? 'ask' : 'cell'} data-hit role="dialog" aria-label={cardName} style={cardPos}
          onMouseEnter={() => enter(bubble)} onMouseLeave={leaveAll}>
          <div className="cn-card-in" key={bubble}>{card(bubble)}</div><span className="cn-tail" />
        </div>)}
    </div>
  );
}
