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
  const [card, setCard] = useState(false);
  const [pinned, setPinned] = useState(false); // held open from the menu
  const [revealed, setRevealed] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);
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
  const progressPct = doneToday + active.length ? doneToday / (doneToday + active.length) : 0;
  const nextBlock = plan.placed.find((p) => toMin(p.end) > nowMin);
  const inProg = active.find((t) => t.status === 'in_progress');
  const nextTask = inProg ?? (nextBlock ? active.find((t) => t.id === nextBlock.taskId) : undefined);
  const line = peek ?? (inProg ? `作業中 ・ ${inProg.title}` : nextBlock ? `次 ${nextBlock.start} ・ ${nextBlock.title}` : active.length ? `今日のタスク ${active.length}件` : '今日のタスクはありません');
  const alert = candidates.length > 0 || review.length > 0;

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
          const g = drag.current; drag.current = null; if (!g?.moved) return;
          document.documentElement.classList.remove('yo-dragging'); dragged.current = true; setTimeout(() => { dragged.current = false; }, 0);
          // Dropped close to another screen edge: move there, at the drop point.
          const W = window.screen.width, H = window.screen.height, x = e.screenX, y = e.screenY;
          const near = ([['right', W - x], ['left', x], ['top', y], ['bottom', H - y]] as const).reduce((a, b) => (b[1] < a[1] ? b : a));
          if (near[0] !== edge && near[1] < 140) { const v = near[0] === 'right' || near[0] === 'left'; const off = v ? (y - 320) / Math.max(1, H - 640) : (x - 320) / Math.max(1, W - 640); void api().setNotchPrefs({ edge: near[0], offset: Math.min(1, Math.max(0, off)) }); }
          else void api().notchMoveEnd(); }}>
        <button className="yo-mark" aria-label={`YOHALIO ・ ${line}`} aria-expanded={card} title="クリックで開く ・ ドラッグで移動"
          onClick={() => { if (dragged.current) return; setCard(!card); setRevealed(true); }}>
          <Mark pct={progressPct} alert={alert} />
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
