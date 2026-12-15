import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NotchPrefs, PlanView, TaskRow, YohalioApi } from '../shared/api';
import { Icon } from './icons';

/**
 * YOHALIO edge mark — kept to the minimum. Half of the YOHALIO "O" rests at a screen edge; under the pointer it
 * slides out with one line (what is next); a click opens a small card with that one task (開始 / 完了) and links
 * for anything waiting. Everything else lives in the main window.
 * Click-through elsewhere, drag the O to move it (drop near another edge to move there), right-click menu,
 * a 5-second line when an agent finishes or waits for you.
 */
const api = () => window.yohalio;
type Runs = Awaited<ReturnType<YohalioApi['runs']>>;

const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const isActive = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);

/** Blob outline flush with the edge: a bump `depth` deep with soft concave shoulders, along a 160px run.
 *  `squash` > 1 widens and < 1 narrows the bump; `sway` tips it along the edge — together they make it slosh like water. */
const LEN = 160, THICK = 44, MID = 80;
function blobPath(edge: NotchPrefs['edge'], depth: number, squash = 1, sway = 0) {
  // a = along the edge, d = distance in from the edge
  const pt = (a: number, d: number) => { a = +a.toFixed(2); d = +d.toFixed(2); return edge === 'right' ? `${THICK - d} ${a}` : edge === 'left' ? `${d} ${a}` : edge === 'top' ? `${a} ${d}` : `${a} ${THICK - d}`; };
  const w1 = Math.min(MID, 38 * squash), w2 = 28 * squash, tip = MID + sway, lean = sway * 0.6;
  return `M${pt(0, 0)} C${pt(MID - w1, 0)} ${pt(MID - w2 + lean, depth)} ${pt(tip, depth)} C${pt(MID + w2 + lean, depth)} ${pt(MID + w1, 0)} ${pt(LEN, 0)} Z`;
}

/** Damped springs, stepped every frame: depth overshoots and wobbles a few times; width follows the overshoot
 *  inversely (stretching out makes it thinner), and a sideways slosh is kicked on every change. */
function useWaterBlob(target: number, kick = 0) {
  const st = useRef({ d: target, v: 0, s: 0, sv: 0 });
  const [, tick] = useState(0);
  const raf = useRef(0);
  const prev = useRef(target);
  const prevKick = useRef(kick);
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const o = st.current;
    if (reduce) { o.d = target; o.v = 0; o.s = 0; o.sv = 0; tick((n) => n + 1); return; }
    const opening = target > prev.current; const popped = kick !== prevKick.current; prev.current = target; prevKick.current = kick;
    if (popped) { o.v += 420; o.sv += 140; } // 弾ける: a hard kick out from the edge, then it wobbles back
    else { o.v += opening ? 140 : -60;     // a little push so it bulges before settling
      o.sv += (opening ? 1 : -1) * 70; }   // slosh sideways
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      // depth spring: underdamped (k 300, c 9 → ~3 visible wobbles)
      o.v += (300 * (target - o.d) - 9 * o.v) * dt; o.d += o.v * dt;
      // slosh spring: softer and slower to die out
      o.sv += (-160 * o.s - 5 * o.sv) * dt; o.s += o.sv * dt;
      tick((n) => n + 1);
      if (Math.abs(target - o.d) < 0.05 && Math.abs(o.v) < 0.5 && Math.abs(o.s) < 0.05 && Math.abs(o.sv) < 0.5) { o.d = target; o.v = 0; o.s = 0; o.sv = 0; tick((n) => n + 1); return; }
      raf.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [target, kick]);
  const o = st.current;
  const depth = Math.max(2, Math.min(THICK, o.d));
  const squash = Math.max(0.75, Math.min(1.3, 1 - (o.d - target) / 40 - o.v / 2500));
  return { depth, squash, sway: Math.max(-10, Math.min(10, o.s)) };
}

/** The edge blob: a thin bump at rest that swells out ("ウニョン") under the pointer, with the brand O inside. */
function Mark({ edge, open, kick }: { edge: NotchPrefs['edge']; open: boolean; kick: number }) {
  const v = edge === 'right' || edge === 'left';
  const { depth, squash, sway } = useWaterBlob(open ? 40 : 17, kick);
  return (<span className="yo-tile">
    <svg className="yo-blob" width={v ? THICK : LEN} height={v ? LEN : THICK} aria-hidden="true">
      <path d={blobPath(edge, depth, squash, sway)} />
    </svg>
    <span className="yo-o" aria-hidden="true" style={{ WebkitMaskImage: 'url(./symbol-black.svg)', maskImage: 'url(./symbol-black.svg)' }} />
  </span>);
}

export function Notch() {
  const [prefs, setPrefs] = useState<NotchPrefs | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [plan, setPlan] = useState<PlanView>({ placed: [], unplaced: [] });
  const [runs, setRuns] = useState<Runs>([]);
  const [card, setCard] = useState(false);
  const [pinned, setPinned] = useState(false); // held open from the menu
  const [revealed, setRevealed] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);
  const [kick, setKick] = useState(0); // bumps when something new comes in while the app is not in front
  const [leaving, setLeaving] = useState<string | null>(null); // task being completed
  const leave = useRef<number | undefined>(undefined);
  const hitRef = useRef(false);
  const cardRef = useRef(false); cardRef.current = card;
  const hovered = useRef(false);
  const drag = useRef<{ last: number; x0: number; y0: number; moved: boolean } | null>(null);
  const dragged = useRef(false); // the click that ends a drag does not open the card

  const load = useCallback(async () => {
    const [t, p, r] = await Promise.all([api().tasks(), api().planToday(), api().runs()]);
    setTasks(t); setPlan(p); setRuns(r);
  }, []);
  useEffect(() => { document.documentElement.classList.add('notch-root'); void api().notchPrefs().then(setPrefs); void load(); const t = setInterval(() => void load(), 2500); return () => clearInterval(t); }, [load]);

  // Click-through: tell main whether the pointer is over something of ours.
  const setHit = useCallback((hit: boolean) => { if (hitRef.current !== hit) { hitRef.current = hit; void api().notchHit({ hit }); } }, []);
  useEffect(() => {
    const move = (e: MouseEvent) => { const over = !!(e.target instanceof Element && e.target.closest('[data-hit]')); setHit(over || !!drag.current); };
    document.addEventListener('mousemove', move);
    return () => document.removeEventListener('mousemove', move);
  }, [setHit]);

  const close = useCallback(() => setCard(false), []);
  useEffect(() => window.yohalioEvents.on((e) => {
    if (e.type === 'prefs') setPrefs(e.prefs);
    if (e.type === 'pin') setPinned(e.pinned);
    if (e.type === 'toggle') { if (cardRef.current) close(); else { setRevealed(true); setCard(true); setHit(true); } }
    if (e.type === 'blur' && !pinned) { setCard(false); setRevealed(false); }
    if (e.type === 'pop') {
      void load(); setKick((k) => k + 1);
      setRevealed(true); setPeek(e.text);
      setTimeout(() => { setPeek(null); if (!hovered.current && !cardRef.current) setRevealed(false); }, 5000);
    }
    if (e.type === 'peek') {
      void load();
      setRevealed(true); setPeek('AIの作業が終わりました');
      setTimeout(() => { setPeek(null); if (!hovered.current && !cardRef.current) setRevealed(false); }, 5000);
    }
  }), [close, load, setHit, pinned]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); setPinned(false); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [close]);

  const shown = !!prefs && (prefs.alwaysShow || revealed || pinned || !!peek || card);
  if (!prefs) return null;
  const edge = prefs.edge;

  // ---- readings ----
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const active = tasks.filter(isActive);
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const doneToday = tasks.filter((t) => t.status === 'completed' && t.updated_at >= today0.getTime()).length;
  const candidates = tasks.filter((t) => t.status === 'detected');
  const review = runs.filter((r) => r.status === 'review');
  const nextBlock = plan.placed.find((p) => toMin(p.end) > nowMin);
  const inProg = active.find((t) => t.status === 'in_progress');
  const nextTask = inProg ?? (nextBlock ? active.find((t) => t.id === nextBlock.taskId) : undefined);
  const line = peek ?? (inProg ? `作業中 ・ ${inProg.title}` : nextBlock ? `次 ${nextBlock.start} ・ ${nextBlock.title}` : active.length ? `今日のタスク ${active.length}件` : '今日のタスクはありません');

  const enter = () => { hovered.current = true; window.clearTimeout(leave.current); setRevealed(true); };
  /** Leaving folds the O after a short grace, unless the card was opened by a click or it is held from the menu. */
  const leaveAll = () => { hovered.current = false; window.clearTimeout(leave.current); leave.current = window.setTimeout(() => { if (pinned || cardRef.current) return; setRevealed(false); }, 350); };
  const complete = (t: TaskRow) => { setLeaving(t.id); setTimeout(async () => { await api().complete({ taskId: t.id, expectedVersion: t.version }); await load(); setLeaving(null); }, 400); };
  const start = async (t: TaskRow) => { await api().startTask({ taskId: t.id, expectedVersion: t.version }); void load(); };
  const openMain = (screen: 'Today' | 'Inbox' | 'AI Agents') => { void api().openMain({ screen }); close(); };

  const vertical = edge === 'right' || edge === 'left';
  return (
    <div className={`yo edge-${edge} size-${prefs.scale} ${shown ? 'shown' : 'rest'} ${card ? 'carded' : ''}`}>
      <div className="yo-stack" data-hit onMouseEnter={enter} onMouseLeave={leaveAll}
        onContextMenu={(e) => { e.preventDefault(); void api().notchMenu({ pinned }); }}
        onPointerDown={(e) => {
          // Drag the O (or anything with ⌥) to move it.
          if (e.button !== 0 || (!e.altKey && !(e.target instanceof Element && e.target.closest('.yo-mark')))) return;
          drag.current = { last: vertical ? e.screenY : e.screenX, x0: e.screenX, y0: e.screenY, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          const g = drag.current; if (!g) return;
          // Only while the button is held: a lost pointerup must never leave the O following the cursor.
          if (!(e.buttons & 1)) { drag.current = null; document.documentElement.classList.remove('yo-dragging'); if (g.moved) void api().notchMoveEnd(); return; }
          if (!g.moved) { if (Math.hypot(e.screenX - g.x0, e.screenY - g.y0) < 5) return; g.moved = true; document.documentElement.classList.add('yo-dragging'); }
          const cur = vertical ? e.screenY : e.screenX; const d = cur - g.last; if (Math.abs(d) >= 1) { g.last = cur; void api().notchMoveBy({ delta: d }); } }}
        onPointerCancel={() => { drag.current = null; document.documentElement.classList.remove('yo-dragging'); }}
        onLostPointerCapture={() => { if (drag.current && !drag.current.moved) drag.current = null; }}
        onPointerUp={(e) => {
          const g = drag.current; drag.current = null;
          // A press on the blob that did not move is a click: open (or close) the card. Done here because pointer capture keeps the click off the button.
          if (g && !g.moved) { dragged.current = true; setTimeout(() => { dragged.current = false; }, 0); setCard((c) => !c); setRevealed(true); setHit(true); return; }
          if (!g?.moved) return;
          document.documentElement.classList.remove('yo-dragging'); dragged.current = true; setTimeout(() => { dragged.current = false; }, 0);
          // Dropped close to another screen edge: move there, at the drop point.
          const W = window.screen.width, H = window.screen.height, x = e.screenX, y = e.screenY;
          const near = ([['right', W - x], ['left', x], ['top', y], ['bottom', H - y]] as const).reduce((a, b) => (b[1] < a[1] ? b : a));
          if (near[0] !== edge && near[1] < 140) { const v = near[0] === 'right' || near[0] === 'left'; const off = v ? (y - 320) / Math.max(1, H - 640) : (x - 320) / Math.max(1, W - 640); void api().setNotchPrefs({ edge: near[0], offset: Math.min(1, Math.max(0, off)) }); }
          else void api().notchMoveEnd(); }}>
        <button className="yo-mark" aria-label={`YOHALIO ・ ${line}`} aria-expanded={card} title="クリックで開く ・ ドラッグで移動"
          onClick={() => { if (dragged.current) return; setCard(!card); setRevealed(true); }}>
          <Mark edge={edge} open={shown} kick={kick} />
        </button>
        {shown && !card && <button className="yo-line" onClick={() => setCard(true)}>{line}</button>}
        {card && (
          <div className="yo-card" role="dialog" aria-label="今やること">
            <div className="yo-body">
              {nextTask ? (<div className={`yo-now ${leaving === nextTask.id ? 'done' : ''}`}>
                <div className="yo-k">{inProg ? '作業中' : '次にやること'}{!inProg && nextBlock && <span> ・ {nextBlock.start}〜{nextBlock.end}</span>}</div>
                <div className="yo-big">{nextTask.title}</div>
                <div className="yo-acts">
                  {!inProg && <button className="yo-btn primary" onClick={() => start(nextTask)}><Icon name="play" size={13} />開始</button>}
                  <button className={`yo-btn ${inProg ? 'primary' : ''}`} onClick={() => complete(nextTask)}><Icon name="check" size={13} />完了</button>
                </div>
              </div>) : <div className="yo-sub">{active.length ? `今日のタスク ${active.length}件(空き時間には入っていません)` : '今日のタスクはありません。'}</div>}
              {(candidates.length > 0 || review.length > 0) && <div className="yo-waits">
                {candidates.length > 0 && <button className="yo-wait" onClick={() => openMain('Inbox')}><span className="yo-dot" />Inbox に {candidates.length}件<Icon name="arrowRight" size={13} /></button>}
                {review.length > 0 && <button className="yo-wait" onClick={() => openMain('AI Agents')}><span className="yo-dot" />AIの成果物 {review.length}件を確認<Icon name="arrowRight" size={13} /></button>}
              </div>}
              <button className="yo-link" onClick={() => openMain('Today')}>Todayを開く<Icon name="arrowRight" size={13} /></button>
            </div>
          </div>)}
      </div>
    </div>
  );
}
