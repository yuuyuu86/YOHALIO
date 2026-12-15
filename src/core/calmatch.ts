/**
 * Is a task already on the calendar? A calendar invite mail (or any message about a meeting) becomes a task with a set time,
 * while the same meeting is already in Google Calendar. Such a task is not put on the calendar again
 * (not planned as a block, not written to Google Calendar). A task with no matching event goes on the calendar as before.
 *
 * Match: an event that starts within 15 minutes of the task's time and whose title is the same thing
 * (after removing 「招待:」/「Invitation:」, the date part, room numbers in brackets, and spaces).
 */
export type CalEvent = { eventId?: string; title: string; startAt: number; endAt: number };
export type TimedTask = { id: string; title: string; scheduled_at: number | null };

const NEAR = 15 * 60_000;

/** The meeting's name out of a task / event title. */
export function coreTitle(s: string): string {
  let t = s.normalize('NFKC');
  t = t.replace(/^\s*(?:更新された招待|招待を更新しました|招待|会議出席依頼|会議の招待|updated invitation|invitation|meeting request|accepted|承諾)\s*[:：]\s*/i, '');
  t = t.split(/\s+[-–—@]\s+|\s+@\s*/)[0];                 // 「… - 2026年 12月 16日 …」 / 「… @ Wed Dec 16 …」
  t = t.replace(/\d{4}\s*[年/\-.].*$|\d{1,2}\/\d{1,2}.*$/, '');       // a date written after the name without a separator
  const clean = (x: string) => x.replace(/[\s・、。,.!！?？「」『』（）()【】\[\]]/g, '').toLowerCase();
  const out = clean(t.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ''));   // (4-6 425A), 【全員】
  return out || clean(t);                                          // a title that is all brackets (【面談】) keeps its words
}

const grams = (s: string) => { const g = new Set<string>(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
/** Same meeting name: one contains the other, or most two-letter pieces are shared. */
export function sameName(a: string, b: string): boolean {
  const x = coreTitle(a), y = coreTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length >= 2 && l.includes(s)) return true;
  const gs = grams(s), gl = grams(l); if (!gs.size) return false;
  let n = 0; for (const g of gs) if (gl.has(g)) n++;
  return n / gs.size >= 0.8; // 「事前チェック」 and 「最終チェック」 share 3 of 5: not the same
}

/** The calendar event this task already is, if any. */
export function eventFor(task: TimedTask, events: CalEvent[]): CalEvent | null {
  if (task.scheduled_at === null) return null;
  return events.find((e) => Math.abs(e.startAt - task.scheduled_at!) <= NEAR && sameName(task.title, e.title)) ?? null;
}

/** Splits tasks with a set time into those already on the calendar and the rest. */
export function splitOnCalendar<T extends TimedTask>(tasks: T[], events: CalEvent[]): { onCalendar: Map<string, CalEvent>; rest: T[] } {
  const onCalendar = new Map<string, CalEvent>();
  const rest: T[] = [];
  for (const t of tasks) { const e = eventFor(t, events); if (e) onCalendar.set(t.id, e); else rest.push(t); }
  return { onCalendar, rest };
}
