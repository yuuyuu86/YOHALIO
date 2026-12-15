import { describe, it, expect } from 'vitest';
import { parseWhen } from '../src/core/when';

// Monday 2026-12-07 10:00 local
const now = new Date(2026, 11, 7, 10, 0);
const at = (m: number, d: number, h: number, mi = 0, y = 2026) => new Date(y, m - 1, d, h, mi).getTime();

describe('parseWhen', () => {
  it('a set time becomes a calendar entry', () => {
    expect(parseWhen('12/10 14:00から避難器具訓練', now)).toEqual({ kind: 'at', startAt: at(12, 10, 14), endAt: null });
    expect(parseWhen('明日 10:00-11:30 定例', now)).toEqual({ kind: 'at', startAt: at(12, 8, 10), endAt: at(12, 8, 11, 30) });
    expect(parseWhen('金曜の15時半に打ち合わせ', now)).toEqual({ kind: 'at', startAt: at(12, 11, 15, 30), endAt: null });
    expect(parseWhen('12月9日(水) 2時〜3時 面談', now)).toEqual({ kind: 'at', startAt: at(12, 9, 14), endAt: at(12, 9, 15) });
    expect(parseWhen('明日の朝6時に集合', now)).toEqual({ kind: 'at', startAt: at(12, 8, 6), endAt: null });
    expect(parseWhen('来週月曜 午後1時 ミーティング', now)).toEqual({ kind: 'at', startAt: at(12, 14, 13), endAt: null });
    expect(parseWhen('１２／１０　１４：００', now)).toEqual({ kind: 'at', startAt: at(12, 10, 14), endAt: null });
  });
  it('"まで" makes it a deadline', () => {
    expect(parseWhen('金曜までに資料を提出してください', now)).toEqual({ kind: 'due', date: '2026-12-11', dueAt: null });
    expect(parseWhen('12/10 17時締切', now)).toEqual({ kind: 'due', date: '2026-12-10', dueAt: at(12, 10, 17) });
    expect(parseWhen('明日までに見積もりを作って', now)).toEqual({ kind: 'due', date: '2026-12-08', dueAt: null });
  });
  it('a day without time is a day to do it', () => {
    expect(parseWhen('12/12 大掃除', now)).toEqual({ kind: 'on', date: '2026-12-12' });
    expect(parseWhen('1/5 仕事始め', now)).toEqual({ kind: 'on', date: '2027-01-05' }); // early January means next year
  });
  it('does not invent dates or times', () => {
    expect(parseWhen('資料を作ってください', now)).toBeNull();
    expect(parseWhen('3人で集まる', now)).toBeNull();
    expect(parseWhen('9時に集合', now)).toBeNull(); // 9:00 today has passed, no date: unclear
    expect(parseWhen('バージョン2/3を確認', now)).toBeNull();
  });
});

describe('parseWhen fixes', () => {
  it('a time range closed by まで is a calendar entry, not a deadline', () => {
    expect(parseWhen('明日14時から16時まで会議', now)).toEqual({ kind: 'at', startAt: at(12, 8, 14), endAt: at(12, 8, 16) });
    expect(parseWhen('明日17時まで提出', now)).toEqual({ kind: 'due', date: '2026-12-08', dueAt: at(12, 8, 17) });
  });
  it('the date before まで is the deadline', () => {
    expect(parseWhen('12/5の件、明日までに返信', now)).toEqual({ kind: 'due', date: '2026-12-08', dueAt: null });
  });
  it('a single 1–6 o\'clock without 午前/午後 is not guessed', () => {
    expect(parseWhen('明日6時集合', now)).toEqual({ kind: 'on', date: '2026-12-08' });
    expect(parseWhen('明日 午後6時集合', now)).toEqual({ kind: 'at', startAt: at(12, 8, 18), endAt: null });
  });
});

describe('Google Calendar invite subjects', () => {
  it('reads the date even with spaces (「2026年 12月 16日 (水) 午後7:50」)', () => {
    const now = new Date(2026, 11, 15, 9);
    const w = parseWhen('招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', now);
    expect(w).toEqual({ kind: 'at', startAt: new Date(2026, 11, 16, 19, 50).getTime(), endAt: new Date(2026, 11, 16, 19, 55).getTime() });
    const w2 = parseWhen('招待: 最終チェック - 2026年 12月 19日 (土) 午前11:20～午前11:30 (JST)', now);
    expect(w2 && w2.kind === 'at' && new Date(w2.startAt).getDate()).toBe(19);
  });
});

describe('dates in many forms, and never today by mistake', () => {
  const now = new Date(2026, 11, 15, 9);
  const day = (w: ReturnType<typeof parseWhen>) => w && (w.kind === 'at' ? new Date(w.startAt) : new Date(`${w.date}T00:00:00`));
  it.each([
    ['2026年12月16日 19:50 面談', 16], ['2026年 12月 16日 (水) 午後7:50', 16], ['１２月１６日（水）１９：５０', 16],
    ['12/16(水) 19:50-20:00 打ち合わせ', 16], ['2026/12/16 19:50', 16], ['2026-12-16 19:50 meeting', 16], ['2026.12.16 19:50', 16],
    ['Invitation: Check @ Wed Dec 16, 2026 7:50pm - 7:55pm (JST)', 16], ['Meeting on 16 Dec 2026 at 7:50pm', 16], ['December 19 11:20am review', 19],
  ])('%s → the 16th/19th, not today', (text, d) => {
    const w = parseWhen(text, now); expect(w).not.toBeNull(); expect(day(w)!.getDate()).toBe(d);
  });
  it.each([
    '招待: 事前チェック - 2026年 十二月 十六日 午後7:50',  // kanji numerals: unreadable date
    '面談 (水) 19:50',                                      // a weekday in parentheses without a date
  ])('%s → unknown day, not today', (text) => {
    expect(parseWhen(text, now)).toBeNull();
  });
  it('a time alone, with no date written, is still today', () => {
    const w = parseWhen('19:50から面談', now); expect(w?.kind).toBe('at'); expect(day(w)!.getDate()).toBe(15);
  });
});
