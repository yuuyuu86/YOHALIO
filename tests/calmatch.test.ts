import { describe, it, expect } from 'vitest';
import { coreTitle, sameName, eventFor, splitOnCalendar, type CalEvent } from '../src/core/calmatch';

const T = (d: number, h: number, mi = 0) => new Date(2026, 11, d, h, mi).getTime();
const ev = (title: string, d: number, h: number, mi = 0, len = 30): CalEvent => ({ eventId: title, title, startAt: T(d, h, mi), endAt: T(d, h, mi) + len * 60_000 });
const task = (id: string, title: string, at: number | null) => ({ id, title, scheduled_at: at });

describe('the meeting name out of a title', () => {
  it.each([
    ['招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', '事前チェック'],
    ['更新された招待: 電力PJ - 2026年 12月 15日 (火) 午後3:30 ～ 午後4時 (JST)', '電力pj'],
    ['Invitation: Weekly sync @ Wed Dec 16, 2026 7:50pm - 7:55pm (JST)', 'weeklysync'],
    ['会議出席依頼: 面談 2026/12/18 14:00-15:00', '面談'],
    ['事前チェック', '事前チェック'],
    ['【面談】', '面談'],
  ])('%s → %s', (title, want) => expect(coreTitle(title)).toBe(want));
});

describe('same meeting or not', () => {
  it.each([
    ['招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50', '事前チェック', true],
    ['招待: 1年生 Group Presentation Retake - 2027年 1月 12日 (火) 午後3:15', '1年生 Group Presentation Retake', true],
    ['Invitation: Weekly sync @ Wed Dec 16, 2026 7:50pm', 'Weekly Sync', true],
    ['@me 12/16 14:00から面談お願いします', '面談(田中さん)', false],       // a message, not the event's name
    ['事前チェックの資料を作る', '事前チェック', false],                    // one name inside the other: asked to Jev, not decided by the rule
    ['事前チェック', '最終チェック', false],
    ['電力PJ', '電力PJ 定例', false],
    ['英語の課題', '数学の授業', false],
  ])('%s / %s → %s', (a, b, want) => expect(sameName(a, b)).toBe(want));
});

describe('a task already on the calendar is found; others are not', () => {
  const events = [ev('事前チェック', 16, 19, 50, 5), ev('電力PJ', 15, 15, 30), ev('数学の授業', 16, 19, 50)];
  it('an invite task at the same time as its event', () => {
    expect(eventFor(task('a', '招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', T(16, 19, 50)), events)?.title).toBe('事前チェック');
  });
  it('within 15 minutes still counts; further apart does not', () => {
    expect(eventFor(task('a', '事前チェック', T(16, 20, 5)), events)).not.toBeNull();
    expect(eventFor(task('a', '事前チェック', T(16, 20, 10)), events)).toBeNull();
  });
  it('same name on another day is a different meeting', () => {
    expect(eventFor(task('a', '事前チェック', T(19, 19, 50)), events)).toBeNull();
  });
  it('same time but a different thing is not the same', () => {
    expect(eventFor(task('a', '英語のレポートを書く', T(16, 19, 50)), events)).toBeNull();
  });
  it('a task with no time is never matched', () => {
    expect(eventFor(task('a', '事前チェック', null), events)).toBeNull();
  });
});

describe('split: on the calendar already vs to be put on it', () => {
  it('only tasks that are not on the calendar are left to place', () => {
    const events = [ev('事前チェック', 16, 19, 50, 5), ev('電力PJ', 15, 15, 30)];
    const tasks = [
      task('invite1', '招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', T(16, 19, 50)),
      task('invite2', '招待: 電力PJ - 2026年 12月 15日 (火) 午後3:30 ～ 午後4時 (JST)', T(15, 15, 30)),
      task('slack', '@me 12/17 10:00から面談お願いします', T(17, 10)),   // not in the calendar: goes on it
      task('mine', 'レポートを書く', T(16, 19, 50)),                    // same time as an event, different thing
      task('notime', '資料を読む', null),
    ];
    const { onCalendar, rest } = splitOnCalendar(tasks, events);
    expect([...onCalendar.keys()].sort()).toEqual(['invite1', 'invite2']);
    expect(rest.map((t) => t.id)).toEqual(['slack', 'mine', 'notime']);
  });
  it('with no calendar connected, nothing is held back', () => {
    const tasks = [task('a', '招待: 事前チェック - 2026年 12月 16日 (水) 午後7:50', T(16, 19, 50))];
    expect(splitOnCalendar(tasks, []).rest).toHaveLength(1);
  });
});

describe('names the rule cannot settle go to Jev', () => {
  it('a near event with a partly shared name is a question, not a match', async () => {
    const { nearOthers, splitOnCalendar } = await import('../src/core/calmatch');
    const at = new Date('2026-12-16T15:00:00+09:00').getTime();
    const task = { id: 't', title: '英語の小テストの勉強', scheduled_at: at };
    const ev = [{ title: '英語の小テスト', startAt: at, endAt: at + 3_600_000 }];
    expect(nearOthers(task, ev)).toHaveLength(1);
    expect(splitOnCalendar([task], ev).onCalendar.size).toBe(0);
    expect(splitOnCalendar([task], ev, { same: new Map([['t', at]]) }).onCalendar.size).toBe(1); // Jev said it is the same
    expect(splitOnCalendar([{ ...task, title: '英語の小テスト' }], ev, { different: new Set(['t']) }).onCalendar.size).toBe(0); // the user said it is not
  });
});
