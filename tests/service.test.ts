import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';

describe('nesting and priority', () => {
  const svc = () => new Service(openDb(':memory:'));
  it('adds a subtask under a task and inherits its project', () => {
    const s = svc(); const p = s.createTask({ title: '親' }); if (!p.ok) throw new Error();
    const k = s.createTask({ title: '子', parentId: p.data.id }); expect(k.ok && k.data.parent_id).toBe(p.data.id);
  });
  it('nests, un-nests and undoes; only one level deep', () => {
    const s = svc(); const a = s.createTask({ title: 'A' }), b = s.createTask({ title: 'B' }), c = s.createTask({ title: 'C' }); if (!a.ok || !b.ok || !c.ok) throw new Error();
    const r = s.setParent(b.data.id, b.data.version, a.data.id); expect(r.ok).toBe(true);
    expect(s.setParent(c.data.id, c.data.version, b.data.id).ok).toBe(false); // under a subtask
    expect(s.setParent(a.data.id, s.getTask(a.data.id)!.version, c.data.id).ok).toBe(false); // has kids
    s.undo(); expect(s.getTask(b.data.id)!.parent_id).toBeNull();
  });
  it('stores priority', () => {
    const s = svc(); const a = s.createTask({ title: 'A' }); if (!a.ok) throw new Error();
    const r = s.updateTask(a.data.id, a.data.version, { priority: 80 }); expect(r.ok && r.data.priority).toBe(80);
  });
});

import { fitSubtaskDues } from '../src/core/service';
describe('subtask deadlines and priority', () => {
  const H = 3_600_000, now = new Date(2026, 11, 10, 10, 7).getTime();
  it('moves past steps to the next half hour, in order, not past the parent deadline', () => {
    const r = fitSubtaskDues([now - 3 * H, now - H, now + 5 * H, null], now, now + 8 * H);
    expect(new Date(r[0]!).getHours() * 60 + new Date(r[0]!).getMinutes()).toBe(10 * 60 + 30);
    expect(r[1]).toBe(r[0]! + H / 2); expect(r[2]).toBe(now + 5 * H); expect(r[3]).toBeNull();
    expect(fitSubtaskDues([now - H], now, now + 10 * 60_000)[0]).toBe(now + 10 * 60_000);
  });
  it('a subtask takes its parent priority unless set by hand', () => {
    const s = new Service(openDb(':memory:')); const p = s.createTask({ title: 'キャンプ' }); if (!p.ok) throw new Error();
    s.updateTask(p.data.id, p.data.version, { priority: 20 });
    const k = s.createTask({ title: '日時を確認', parentId: p.data.id }); if (!k.ok) throw new Error();
    s.setAiPriorities([{ id: k.data.id, score: 80, reason: '今日' }]);
    expect(s.getTask(k.data.id)!.auto_priority).toBe(20); expect(s.getTask(k.data.id)!.ai_priority).toBeNull();
    expect(s.listTasks().find((t) => t.id === k.data.id)!.auto_priority).toBe(20);
    const kk = s.getTask(k.data.id)!; s.updateTask(kk.id, kk.version, { priority: 80 });
    expect(s.getTask(k.data.id)!.priority).toBe(80);
  });
});
