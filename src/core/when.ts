/**
 * Reads a date / time from Japanese (and simple English) task text. Local time zone.
 *  - at:  a set time ("12/10 14:00から", "明日14時に", "金曜 10:00-11:30") → goes on the calendar at that time
 *  - due: a deadline ("金曜までに", "12/10 17時締切") → becomes 今日やる on that day
 *  - on:  a day without a time and without "まで" ("12/10 避難訓練") → becomes 今日やる on that day
 * Returns null when nothing reliable is found. Never guesses a time that is not written.
 */
export type When =
  | { kind: 'at'; startAt: number; endAt: number | null }
  | { kind: 'due'; date: string; dueAt: number | null }
  | { kind: 'on'; date: string };

const WD = '日月火水木金土';
const pad = (n: number) => String(n).padStart(2, '0');
export const ymdOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const z2h = (s: string) => s.replace(/[０-９：／～]/g, (c) => ({ '：': ':', '／': '/', '～': '~' } as Record<string, string>)[c] ?? String.fromCharCode(c.charCodeAt(0) - 0xfee0));

function findDate(t: string, now: Date, dueIdx = -1): { d: Date; idx: number } | null {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const add = (n: number) => { const d = new Date(today); d.setDate(d.getDate() + n); return d; };
  /** A month/day without a year: this year, or next year if it is more than 2 months in the past. */
  const md = (m: number, day: number, y?: number) => {
    if (m < 1 || m > 12 || day < 1 || day > 31) return null;
    let d = new Date(y ?? today.getFullYear(), m - 1, day);
    if (d.getMonth() !== m - 1) return null;
    if (!y && d.getTime() < add(-60).getTime()) d = new Date(today.getFullYear() + 1, m - 1, day);
    return d;
  };
  const hits: { d: Date; idx: number }[] = [];
  let m: RegExpExecArray | null;
  const re1 = /(?:(\d{4})\s*[年/\-.]\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日/g; // also Google Calendar's 「2026年 12月 16日」
  while ((m = re1.exec(t))) { const d = md(+m[2], +m[3], m[1] ? +m[1] : undefined); if (d) hits.push({ d, idx: m.index }); }
  const re2 = /(?<![\d:A-Za-z\u30A0-\u30FF.])(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})(?![\d/])/g; // not "v2/3" or "バージョン2/3"
  while ((m = re2.exec(t))) { const d = md(+m[2], +m[3], m[1] ? +m[1] : undefined); if (d) hits.push({ d, idx: m.index }); }
  // ISO-like 2026-12-16 / 2026.12.16 (a year is required, so "4-6" or "1.5" are not dates).
  const re4 = /(?<!\d)(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?!\d)/g;
  while ((m = re4.exec(t))) { const d = md(+m[2], +m[3], +m[1]); if (d) hits.push({ d, idx: m.index }); }
  // English: Dec 16, 2026 / December 16 / 16 Dec 2026
  const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
  const re5 = new RegExp(String.raw`\b(${MON})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b|\b(\d{1,2})\s+(${MON})[a-z]*\.?(?:,?\s+(\d{4}))?\b`, 'gi');
  while ((m = re5.exec(t))) {
    const mon = MON.split('|').indexOf((m[1] ?? m[5]).slice(0, 3).toLowerCase()) + 1;
    const d = md(mon, +(m[2] ?? m[4]), m[3] || m[6] ? +(m[3] ?? m[6]) : undefined); if (d) hits.push({ d, idx: m.index });
  }
  const rel: [RegExp, number][] = [[/明後日|あさって/, 2], [/明日|あした|tomorrow/i, 1], [/今日|本日|today/i, 0]];
  for (const [r, n] of rel) { const x = r.exec(t); if (x) hits.push({ d: add(n), idx: x.index }); }
  const re3 = /(今週|来週|再来週)?の?([日月火水木金土])曜(?:日)?/g;
  while ((m = re3.exec(t))) {
    const w = WD.indexOf(m[2]); const cur = today.getDay();
    let diff: number;
    if (m[1] === '来週' || m[1] === '再来週') { const toMon = ((8 - cur) % 7) || 7; diff = toMon + ((w + 6) % 7) + (m[1] === '再来週' ? 7 : 0); }
    else diff = (w - cur + 7) % 7;
    hits.push({ d: add(diff), idx: m.index });
  }
  // 「来週までに」「今週中」「月末まで」「年内に」: the last working day of that week (or the end of the month / year).
  const span = /(今週|再来週|来週)(?:中|いっぱい|末)?(?:に|は)?(?:まで|迄)|(今週|再来週|来週)(?:中|いっぱい)|(今月|来月)(?:中|いっぱい|末(?:まで|迄))|(?<!今|来)月末(?:まで|迄)|(?<!学)年内(?=に|で|まで|いっぱい|、|。|\s|$)/g;
  while ((m = span.exec(t))) {
    const w = m[1] ?? m[2]; let d: Date;
    if (w) {
      const cur = (today.getDay() + 6) % 7; // Monday = 0
      const fri = 4 - cur + (w === '来週' ? 7 : w === '再来週' ? 14 : 0);
      d = add(fri >= 0 ? fri : 6 - cur); // on a weekend, "this week" ends on Sunday
    } else if (m[0].startsWith('年内')) d = new Date(today.getFullYear(), 11, 31);
    else d = new Date(today.getFullYear(), today.getMonth() + (m[3] === '来月' ? 2 : 1), 0);
    hits.push({ d, idx: m.index });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.idx - b.idx);
  // A deadline: the date written just before "まで" / "締切" wins ("12/5の件、明日までに" → 明日).
  if (dueIdx >= 0) { const before = hits.filter((h) => h.idx < dueIdx); if (before.length) return before[before.length - 1]; }
  return hits[0];
}

function findTimes(t: string): { s: number; e: number | null; idx: number; end: number; ambiguous: boolean } | null {
  // 14:00, 14時, 14時半, 14時30分, 午後2時, 2pm; ranges with ~ - – から…まで
  const one = String.raw`(午前|午後|AM|PM|am|pm)?\s*(\d{1,2})(?::(\d{2})|時(?:(半)|(\d{1,2})分)?|(?=\s*(?:am|pm|AM|PM)\b))\s*(am|pm|AM|PM)?`;
  const re = new RegExp(`${one}(?:\\s*(?:~|-|–|〜|から)\\s*${one})?`, 'g');
  let m: RegExpExecArray | null;
  const toMin = (ap1: string | undefined, h: string, mm: string | undefined, half: string | undefined, mm2: string | undefined, ap2: string | undefined) => {
    let hh = +h; const ap = (ap1 ?? ap2 ?? '').toLowerCase();
    if ((ap === '午後' || ap === 'pm') && hh < 12) hh += 12;
    if ((ap === '午前' || ap === 'am') && hh === 12) hh = 0;
    const mi = mm ? +mm : half ? 30 : mm2 ? +mm2 : 0;
    if (hh > 24 || mi > 59) return null;
    return hh * 60 + mi;
  };
  while ((m = re.exec(t))) {
    if (!m[3] && !/時|am|pm/i.test(m[0])) continue; // a bare number is not a time
    if (/(?:GMT|UTC)\s*[+-]\s*$/i.test(t.slice(Math.max(0, m.index - 6), m.index))) continue; // a time zone offset, not a time
    const s = toMin(m[1], m[2], m[3], m[4], m[5], m[6]); if (s === null) continue;
    let e = m[8] ? toMin(m[7] ?? m[1], m[8], m[9], m[10], m[11], m[12] ?? m[6]) : null;
    if (e !== null && e <= s && s < 12 * 60 && e + 12 * 60 > s) e += 12 * 60; // "1時〜3時" after noon written loosely
    if (e !== null && e <= s) e = null;
    // 1–6 o'clock without AM/PM: a range ("2時〜3時 面談") is read as afternoon work hours;
    // a single time ("6時集合") could be morning or evening, so it is left ambiguous.
    const bare = !m[1] && !m[6] && s >= 60 && s < 7 * 60 && !/朝|早朝|午前|起床|夜中|深夜/.test(t);
    const sAdj = bare && e !== null ? s + 12 * 60 : s;
    const eAdj = e !== null && sAdj !== s && e < 12 * 60 ? e + 12 * 60 : e;
    return { s: sAdj, e: eAdj, idx: m.index, end: m.index + m[0].length, ambiguous: bare && e === null };
  }
  return null;
}

const DUE = /まで|迄|(?<=週|月)中(?=に|で|、|。|\s|$)|(?<=週|月|日|中)いっぱい|(?<=(?<!学)年)内(?=に|で|まで|いっぱい|、|。|\s|$)|締め?切|〆切|期限|提出日|\bdue\b|deadline|\bby\b/i;
/** Something that looks like a date is written. If it could not be read, the day is unknown: never fall back to today. */
export const LOOKS_DATED = /\d{4}\s*[年/\-.]|\d{1,2}\s*月\s*\d{1,2}|\d{1,2}\s*\/\s*\d{1,2}|[(（]\s*[日月火水木金土]\s*[)）]|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d|\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,/i;

/** Whether the text writes a date or a time at all (used to catch times an AI made up). */
export function mentionsWhen(text: string): boolean { const t = z2h(text); return LOOKS_DATED.test(t) || !!findTimes(t) || /明後日|あさって|明日|あした|今日|本日|今週|来週|再来週|[日月火水木金土]曜|[〇一二三四五六七八九十]+\s*(?:月|日|時)|tomorrow|today|tonight/i.test(t); }

export function parseWhen(text: string, now = new Date()): When | null {
  const t = z2h(text);
  let time = findTimes(t);
  // "14時から16時まで" is a time range, not a deadline: ignore the まで that closes it.
  const rest = time && time.e !== null ? t.slice(0, time.idx) + ' '.repeat(time.end - time.idx) + t.slice(time.end).replace(/^\s*(まで|迄)/, (x) => ' '.repeat(x.length)) : t;
  const dm = DUE.exec(rest);
  const due = !!dm;
  const date = findDate(t, now, dm ? dm.index : -1);
  if (time?.ambiguous) time = null; // never guess morning vs evening
  if (!date && !time) return null;
  if (!date && LOOKS_DATED.test(t)) return null; // a date is written but unreadable: the day is unknown, not today
  const day = date?.d ?? (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d; })();
  const at = (min: number) => { const d = new Date(day); d.setHours(0, 0, 0, 0); return d.getTime() + min * 60_000; };
  if (due) {
    // "金曜までに" / "17時まで": a deadline. Without a date, a time alone means today.
    return { kind: 'due', date: ymdOf(day), dueAt: time ? at(time.s) : null };
  }
  if (time) {
    // A time with no date: only if it is still ahead today; otherwise unclear.
    if (!date && at(time.s) < now.getTime()) return null;
    return { kind: 'at', startAt: at(time.s), endAt: time.e !== null ? at(time.e) : null };
  }
  return { kind: 'on', date: ymdOf(day) };
}
