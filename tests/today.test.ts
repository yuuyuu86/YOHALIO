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
