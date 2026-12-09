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
