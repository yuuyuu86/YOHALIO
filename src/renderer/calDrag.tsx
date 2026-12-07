/**
 * Google Calendar–style pointer interactions for a time grid:
 *  - drag on empty space to create (click = 30 min slot)
 *  - drag an event to move it (across days in the week view)
 *  - drag the bottom edge to change its length
 *  - click an event to open it; Esc cancels a drag
 * Times snap to 15 minutes. All values are minutes from midnight of the column's day.
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';

const SNAP = 15;
export type Floating = { kind: 'create' | 'move' | 'resize'; day: number; start: number; end: number; eventId?: string; title?: string };
type Live = Floating & { moved: boolean; grab: number; anchor: number; x0: number; y0: number; orig: { day: number; start: number; end: number } };

export function useCalDrag(o: {
  days: Date[]; dayStart: number; dayEnd: number; pxPerHour: number;
  canCreate: boolean; canPatch: boolean;
  onCreate: (startAt: number, endAt: number) => void;
  onOpen: (eventId: string) => void;
  onChange: (eventId: string, title: string, startAt: number, endAt: number, prevStart: number, prevEnd: number) => Promise<void>;
}) {
  const cols = useRef<(HTMLElement | null)[]>([]);
  const live = useRef<Live | null>(null);
  const [drag, setDrag] = useState<Live | null>(null);
  const [pending, setPending] = useState<Floating | null>(null);
  const opt = useRef(o); opt.current = o;

  const at = (day: number, min: number) => { const d = new Date(opt.current.days[day]); d.setHours(0, 0, 0, 0); return d.getTime() + min * 60_000; };
  const rawMin = (y: number) => { const r = cols.current[0]?.getBoundingClientRect(); if (!r) return 0; return opt.current.dayStart + ((y - r.top) / opt.current.pxPerHour) * 60; };
  const snap = (m: number) => Math.round(m / SNAP) * SNAP;
  const clamp = (m: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, m));
  const dayAt = (x: number, cur: number) => { const i = cols.current.findIndex((c) => { const r = c?.getBoundingClientRect(); return !!r && x >= r.left && x < r.right; }); return i < 0 ? cur : i; };

  const begin = (e: RPointerEvent, init: Omit<Live, 'moved' | 'x0' | 'y0' | 'grab' | 'anchor' | 'orig'>) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const st: Live = { ...init, moved: false, x0: e.clientX, y0: e.clientY, grab: rawMin(e.clientY) - init.start, anchor: init.start, orig: { day: init.day, start: init.start, end: init.end } };
    live.current = st; setDrag({ ...st });
    const { dayStart, dayEnd } = opt.current;
    const move = (ev: PointerEvent) => {
      const s = live.current; if (!s) return;
      if (!s.moved && Math.abs(ev.clientY - s.y0) < 4 && Math.abs(ev.clientX - s.x0) < 4) return;
      s.moved = true;
      if (s.kind === 'create') {
        const m = clamp(snap(rawMin(ev.clientY)), dayStart, dayEnd);
        s.start = Math.min(s.anchor, m); s.end = Math.max(s.anchor, m); if (s.end - s.start < SNAP) s.end = s.start + SNAP;
      } else if (s.kind === 'move') {
        const len = s.orig.end - s.orig.start;
        s.start = clamp(snap(rawMin(ev.clientY) - s.grab), dayStart, dayEnd - len); s.end = s.start + len;
        if (opt.current.days.length > 1) s.day = dayAt(ev.clientX, s.day);
      } else {
        s.end = clamp(snap(rawMin(ev.clientY)), s.start + SNAP, dayEnd);
      }
      setDrag({ ...s });
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key); live.current = null; setDrag(null); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') stop(); };
    const up = () => {
      const s = live.current; stop(); if (!s) return;
      const p = opt.current;
      if (s.kind === 'create') {
        if (!s.moved) { const st = Math.floor(s.anchor / 30) * 30; p.onCreate(at(s.day, st), at(s.day, Math.min(st + 60, 24 * 60))); }
        else p.onCreate(at(s.day, s.start), at(s.day, s.end));
        return;
      }
      if (!s.moved) { p.onOpen(s.eventId!); return; }
      if (s.day === s.orig.day && s.start === s.orig.start && s.end === s.orig.end) return;
      const f: Floating = { kind: s.kind, day: s.day, start: s.start, end: s.end, eventId: s.eventId, title: s.title };
      setPending(f);
      void p.onChange(s.eventId!, s.title ?? '', at(s.day, s.start), at(s.day, s.end), at(s.orig.day, s.orig.start), at(s.orig.day, s.orig.end)).finally(() => setPending((c) => (c === f ? null : c)));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('keydown', key);
  };

  useEffect(() => () => { live.current = null; }, []);

  /** Event being dragged (after it actually moved) or saving: hide the original, draw this instead. */
  const floating: Floating | null = drag && drag.moved && drag.kind !== 'create' ? drag : pending;
  return {
    drag, floating,
    hidden: (eventId: string) => floating?.eventId === eventId,
    colProps: (day: number) => ({
      ref: (el: HTMLElement | null) => { cols.current[day] = el; },
      ...(o.canCreate ? { onPointerDown: (e: RPointerEvent) => { if ((e.target as HTMLElement).closest('.tblock')) return; begin(e, { kind: 'create', day, start: clamp(Math.floor(rawMin(e.clientY) / SNAP) * SNAP, o.dayStart, o.dayEnd - SNAP), end: 0 }); } } : {}),
    }),
    eventProps: (ev: { eventId: string; title: string; start: number; end: number }, day: number) => o.canPatch ? {
      role: 'button' as const, tabIndex: 0, title: `${ev.title}(クリックで編集・ドラッグで移動)`,
      onPointerDown: (e: RPointerEvent) => { if ((e.target as HTMLElement).classList.contains('rs')) return; begin(e, { kind: 'move', day, start: ev.start, end: ev.end, eventId: ev.eventId, title: ev.title }); },
      onKeyDown: (k: React.KeyboardEvent) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); o.onOpen(ev.eventId); } },
    } : {},
    resizeProps: (ev: { eventId: string; title: string; start: number; end: number }, day: number) => ({
      className: 'rs', 'aria-hidden': true,
      onPointerDown: (e: RPointerEvent) => begin(e, { kind: 'resize', day, start: ev.start, end: ev.end, eventId: ev.eventId, title: ev.title }),
    }),
  };
}
