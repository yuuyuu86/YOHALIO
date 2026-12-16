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
/**
 * Same meeting name, for certain: the same words once the invite wrapping is removed, or nearly all two-letter pieces shared both ways.
 * One name inside the other is not enough (「英語の小テスト勉強」 is preparing for 「英語の小テスト」, not the test): those are asked to Jev.
 */
export function sameName(a: string, b: string): boolean {
  const x = coreTitle(a), y = coreTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const gx = grams(x), gy = grams(y); if (!gx.size || !gy.size) return false;
  let n = 0; for (const g of gx) if (gy.has(g)) n++;
  return n / gx.size >= 0.85 && n / gy.size >= 0.85; // 「事前チェック」 and 「最終チェック」 share 3 of 5: not the same
}

/** The calendar event this task already is, if any. */
export function eventFor(task: TimedTask, events: CalEvent[]): CalEvent | null {
  if (task.scheduled_at === null) return null;
  return events.find((e) => Math.abs(e.startAt - task.scheduled_at!) <= NEAR && sameName(task.title, e.title)) ?? null;
}

/**
 * Events near the task's time whose names do not match: the rules cannot tell (「事前チェック」 and an event called 「面談」 at the same time).
 * These are asked to Jev; only tasks with no name match are asked.
 */
export function nearOthers(task: TimedTask, events: CalEvent[]): CalEvent[] {
  if (task.scheduled_at === null || eventFor(task, events)) return [];
  return events.filter((e) => Math.abs(e.startAt - task.scheduled_at!) <= NEAR);
}

/**
 * Splits tasks with a set time into those already on the calendar and the rest.
 * `different`: the user said the matching event is another thing (never matched). `same`: Jev said the event starting at this time is the same thing.
 */
export function splitOnCalendar<T extends TimedTask>(tasks: T[], events: CalEvent[], opts: { different?: Set<string>; same?: Map<string, number> } = {}): { onCalendar: Map<string, CalEvent>; rest: T[] } {
  const onCalendar = new Map<string, CalEvent>();
  const rest: T[] = [];
  for (const t of tasks) {
    if (opts.different?.has(t.id)) { rest.push(t); continue; }
    const at = opts.same?.get(t.id);
    const e = eventFor(t, events) ?? (at !== undefined ? events.find((x) => x.startAt === at && t.scheduled_at !== null && Math.abs(x.startAt - t.scheduled_at) <= NEAR) ?? null : null);
    if (e) onCalendar.set(t.id, e); else rest.push(t);
  }
  return { onCalendar, rest };
}
