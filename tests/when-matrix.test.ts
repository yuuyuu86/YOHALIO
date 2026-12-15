import { describe, it, expect } from 'vitest';
import { parseWhen } from '../src/core/when';

// Tuesday 2026-12-15 09:00 local
const now = new Date(2026, 11, 15, 9, 0);
const fmt = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** What the parser made of a text, in one short string: "at 2026-12-16 19:50~19:55", "due 2026-12-18", "on 2026-12-20", "none". */
const read = (text: string) => {
  const w = parseWhen(text, now);
  if (!w) return 'none';
  if (w.kind === 'at') return `at ${fmt(w.startAt)}${w.endAt ? `~${fmt(w.endAt).split(' ')[1]}` : ''}`;
  if (w.kind === 'due') return `due ${w.date}${w.dueAt ? ` ${fmt(w.dueAt).split(' ')[1]}` : ''}`;
  return `on ${w.date}`;
};

describe('calendar invites (Google / Outlook, ja / en)', () => {
  it.each([
    ['招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', 'at 2026-12-16 19:50~19:55'],
    ['招待: 最終チェック（4-6 425A） - 2026年 12月 19日 (土) 午前11:20～午前11:30 (JST)', 'at 2026-12-19 11:20~11:30'],
    ['招待: 電力PJ - 2026年 12月 15日 (火) 午後3:30 ～ 午後4時 (JST)', 'at 2026-12-15 15:30~16:00'],
    ['更新された招待: 定例 - 2027年 1月 8日 (金) 午後3時 ～ 午後4時 (JST)', 'at 2027-1-8 15:00~16:00'],
    ['Invitation: Weekly sync @ Wed Dec 16, 2026 7:50pm - 7:55pm (JST)', 'at 2026-12-16 19:50~19:55'],
    ['Updated invitation: Review @ Fri Jan 8, 2027 3pm - 4pm (GMT+09:00)', 'at 2027-1-8 15:00~16:00'],
    ['会議出席依頼: 面談 2026/12/18 14:00-15:00', 'at 2026-12-18 14:00~15:00'],
    ['Meeting request: 1on1 2026-12-18 14:00-14:30', 'at 2026-12-18 14:00~14:30'],
  ])('%s', (text, want) => expect(read(text)).toBe(want));
});

describe('Japanese dates', () => {
  it.each([
    ['12月16日 19:50 面談', 'at 2026-12-16 19:50'],
    ['12月 16日 19:50 面談', 'at 2026-12-16 19:50'],
    ['１２月１６日（水）１９：５０ 面談', 'at 2026-12-16 19:50'],
    ['12/16(水) 19:50 面談', 'at 2026-12-16 19:50'],
    ['12/16 19時半 面談', 'at 2026-12-16 19:30'],
    ['12/16 午後2時から面談', 'at 2026-12-16 14:00'],
    ['1/8 15時〜16時 入試会場準備', 'at 2027-1-8 15:00~16:00'],     // January is next year in December
    ['明日 10:00-11:30 定例', 'at 2026-12-16 10:00~11:30'],
    ['明後日の13時に集合', 'at 2026-12-17 13:00'],
    ['金曜の15時半に打ち合わせ', 'at 2026-12-18 15:30'],
    ['来週月曜 10時 面談', 'at 2026-12-21 10:00'],
    ['12/18までにレポート提出', 'due 2026-12-18'],
    ['12月18日(金)23:59締切', 'due 2026-12-18 23:59'],
    ['金曜までに議事録', 'due 2026-12-18'],
    ['明日までに比較資料', 'due 2026-12-16'],
    ['提出期限: 2026年12月22日', 'due 2026-12-22'],
    ['12/20 大掃除', 'on 2026-12-20'],
    ['2026年12月24日 終業式', 'on 2026-12-24'],
  ])('%s', (text, want) => expect(read(text)).toBe(want));
});

describe('English dates', () => {
  it.each([
    ['Dec 16, 2026 7:50pm call', 'at 2026-12-16 19:50'],
    ['December 19 11:20am review', 'at 2026-12-19 11:20'],
    ['16 Dec 2026 at 7:50pm', 'at 2026-12-16 19:50'],
    ['Submit by Dec 18', 'due 2026-12-18'],
    ['Due Jan 7, 2027', 'due 2027-01-07'],
  ])('%s', (text, want) => expect(read(text)).toBe(want));
});

describe('a date is written but cannot be read → never today', () => {
  it.each([
    '招待: 事前チェック - 2026年 十二月 十六日 午後7:50',
    '面談 (水) 19:50',
    '面談（水）19:50',
    'Mtg Wed, 7:50pm',
    '13月40日 10:00 存在しない日',
    '2026年2月30日 10:00 存在しない日',
  ])('%s', (text) => expect(read(text)).toBe('none'));
});

describe('numbers that are not dates or times', () => {
  it.each([
    ['部屋は4-6 425Aです', 'none'],
    ['v2/3 リリースノートを読む', 'none'],
    ['1.5倍に増やす', 'none'],
    ['電話 03-1234-5678 に折り返す', 'none'],
    ['3人で集まる', 'none'],
    ['6時集合', 'none'],                 // morning or evening: never guessed
    ['20分で終わる作業', 'none'],
  ])('%s', (text, want) => expect(read(text)).toBe(want));
});

describe('times without a date', () => {
  it.each([
    ['19:50から面談', 'at 2026-12-15 19:50'],      // still ahead today
    ['8:00から朝会', 'none'],                       // already past today: unclear
    ['17時までに返信', 'due 2026-12-15 17:00'],
    ['14時から16時まで会議', 'at 2026-12-15 14:00~16:00'], // a range, not a deadline
  ])('%s', (text, want) => expect(read(text)).toBe(want));
});

describe('a written date always beats today', () => {
  it.each([
    ['今日のうちに 12/18 の会議資料を作る', '12/18 is mentioned too: the first date wins'],
  ])('%s (%s)', (text) => { const r = read(text); expect(r).not.toBe('none'); });
});
