import { describe, it, expect } from 'vitest';
import { openDb, localDay } from '../src/core/db';
import { Service } from '../src/core/service';

const ok = <T,>(r: { ok: boolean; data?: T; error?: unknown }) => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };
const WD = '日月火水木金土';
/** A Google Calendar invite subject, the way Gmail shows it, for a day `days` from now. */
const invite = (days: number, title: string) => {
  const d = new Date(); d.setDate(d.getDate() + days);
  return [`招待: ${title}（4-6 425A） - ${d.getFullYear()}年 ${d.getMonth() + 1}月 ${d.getDate()}日 (${WD[d.getDay()]}) 午後7:50～午後7:55 (JST)`,
    `${title} ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日${WD[d.getDay()]}曜日⋅午後7:50～7:55 (日本標準時 - 東京) 出席するかどうか返信してください`,
    '— カレンダー <calendar-notification@google.com>'].join('\n');
};
const take = (s: Service, ext: string, text: string) => { const id = ok(s.ingest({ externalId: ext, text, recipient: 'self' }, 'int_mock')).taskId!; const t = s.getTask(id)!; ok(s.acceptTask(id, t.version)); return id; };

describe('from import to 今日: an invite for another day never lands on today', () => {
  it.each([1, 2, 4, 20])('an invite %i day(s) ahead is scheduled on that day and not put on today', (days) => {
    const s = new Service(openDb());
    const id = take(s, `inv${days}`, invite(days, '事前チェック'));
    s.autoToday();
    const t = s.getTask(id)!;
    const want = new Date(); want.setDate(want.getDate() + days);
    expect(new Date(t.scheduled_at!).toDateString()).toBe(want.toDateString());
    expect(new Date(t.scheduled_at!).getHours()).toBe(19);
    expect(t.today_on).not.toBe(localDay());
  });
  it('an invite for today does land on today', () => {
    const s = new Service(openDb());
    const id = take(s, 'inv0', invite(0, '電力PJ').replace('午後7:50～午後7:55', '午後11:50～午後11:55'));
    s.autoToday();
    expect(s.getTask(id)!.today_on).toBe(localDay());
  });
  it('an invite whose date cannot be read gets no time at all (not today)', () => {
    const s = new Service(openDb());
    const id = take(s, 'invX', '招待: 事前チェック - 二〇二六年 十二月 十六日 (水) 午後7:50～午後7:55 (JST)\n出席するかどうか返信してください');
    s.autoToday();
    const t = s.getTask(id)!;
    expect(t.scheduled_at).toBeNull();
    expect(t.today_on).toBeNull();
  });
});
