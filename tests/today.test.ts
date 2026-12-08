import { describe, it, expect } from 'vitest';
import { openDb, localDay } from '../src/core/db';
import { Service } from '../src/core/service';

describe('今日やる', () => {
  it('Inbox requests become tasks without a day; the user picks today; undo restores', () => {
    const db = openDb(); const s = new Service(db);
    const r = s.ingest({ externalId: 'x1', text: '明日までに資料を作ってください', recipient: 'self' });
    const t = s.acceptTask(r.ok ? r.data.taskId! : '', 1);
    expect(t.ok && t.data.today_on).toBe(null);
    const on = s.setToday(t.ok ? t.data.id : '', t.ok ? t.data.version : 0, true);
    expect(on.ok && on.data.today_on).toBe(localDay());
    s.undo();
    expect(s.getTask(t.ok ? t.data.id : '')!.today_on).toBe(null);
  });
  it('candidates cannot be put on today; tasks typed on Today can', () => {
    const db = openDb(); const s = new Service(db);
    const r = s.ingest({ externalId: 'x2', text: '金曜までに議事録をまとめてください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    expect(s.setToday(id, s.getTask(id)!.version, true).ok).toBe(false);
    const c = s.createTask({ title: 'メモ', today: true });
    expect(c.ok && c.data.today_on).toBe(localDay());
  });
});

describe('dates read from tasks', () => {
  it('a set time is stored; on that day the task goes into 今日やる by itself; taking it off today sticks', () => {
    const db = openDb(); const s = new Service(db);
    const r = s.ingest({ externalId: 'w1', text: '明日 14:00-15:00 の避難訓練に参加してください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    s.acceptTask(id, 1);
    const t = s.getTask(id)!;
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(14, 0, 0, 0);
    expect(t.scheduled_at).toBe(tomorrow.getTime());
    expect(t.scheduled_end).toBe(tomorrow.getTime() + 3_600_000);
    expect(s.autoToday(localDay())).toBe(0); // not today
    const day = localDay(tomorrow.getTime());
    expect(s.autoToday(day)).toBe(1);
    expect(s.getTask(id)!.today_on).toBe(day);
  });
  it('a deadline today (or passed) brings the task into 今日やる; the user can take it off for the day', () => {
    const db = openDb(); const s = new Service(db);
    const c = s.createTask({ title: '今日までに申請書を出す' });
    const id = c.ok ? c.data.id : '';
    expect(s.getTask(id)!.due_date).toBe(localDay());
    expect(s.autoToday()).toBe(1);
    const t = s.getTask(id)!;
    s.setToday(id, t.version, false);
    expect(s.autoToday()).toBe(0); // not put back the same day
    expect(s.getTask(id)!.today_on).toBe(null);
  });
  it('the user can set or clear a calendar time', () => {
    const db = openDb(); const s = new Service(db);
    const c = s.createTask({ title: '歯医者' }); const t = c.ok ? c.data : null!;
    const st = Date.now() + 86_400_000;
    const r = s.setSchedule(t.id, t.version, st, st + 1_800_000);
    expect(r.ok && r.data.scheduled_at).toBe(st);
    expect(s.setSchedule(t.id, r.ok ? r.data.version : 0, st, st - 1).ok).toBe(false);
  });
});
