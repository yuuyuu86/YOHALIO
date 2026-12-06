import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
const mk = () => new Service(openDb());
const task = (s: Service, title: string, projectId?: string) => { const r = s.createTask({ title, projectId }); if (!r.ok) throw new Error(r.error.message); return r.data; };

describe('Phase 1 core (no AI, no network)', () => {
  it('projects show completed/total ratio', () => {
    const s = mk(); const p = s.createProject('アプリ開発'); if (!p.ok) throw 0;
    const a = task(s, 'A', p.data.id); task(s, 'B', p.data.id);
    s.completeTask(a.id, a.version);
    expect(s.listProjects()[0]).toMatchObject({ total: 2, completed: 1 });
  });
  it('validates input', () => {
    const s = mk();
    expect(s.createTask({ title: ' ' }).ok).toBe(false);
    expect(s.createTask({ title: 'x', estimatedMinutes: 0 }).ok).toBe(false);
    expect(s.createTask({ title: 'x', projectId: 'nope' }).ok).toBe(false);
    expect(s.createProject('').ok).toBe(false);
  });
  it('update: optimistic lock, confirmed deadline only from user', () => {
    const s = mk(); const t = task(s, 'A');
    const u = s.updateTask(t.id, 1, { dueDate: '2026-12-10', priority: 80 });
    expect(u.ok && u.data).toMatchObject({ due_date: '2026-12-10', deadline_certainty: 'confirmed', version: 2 });
    expect(s.updateTask(t.id, 1, { title: 'Z' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(s.updateTask(t.id, 2, { priority: 101 }).ok).toBe(false);
  });
  it('delete is soft and undoable; create undo hides task', () => {
    const s = mk(); const t = task(s, 'A');
    s.deleteTask(t.id, 1); expect(s.listTasks()).toHaveLength(0);
    expect(s.undo().ok).toBe(true); expect(s.listTasks()).toHaveLength(1);
    expect(s.undo().ok).toBe(true); expect(s.listTasks()).toHaveLength(0);
    expect(s.undo().ok).toBe(false);
  });
  it('dependencies reject self and cycles', () => {
    const s = mk(); const a = task(s, 'A'), b = task(s, 'B'), c = task(s, 'C');
    expect(s.addDependency(b.id, a.id).ok).toBe(true);
    expect(s.addDependency(c.id, b.id).ok).toBe(true);
    expect(s.addDependency(a.id, c.id).ok).toBe(false);
    expect(s.addDependency(a.id, a.id).ok).toBe(false);
    expect(s.dependenciesOf(c.id)).toEqual([b.id]);
  });
  it('search finds tasks and sources, escapes wildcards', () => {
    const s = mk(); task(s, '比較資料'); task(s, '100%達成');
    s.ingest({ externalId: 'x', text: '資料を作ってください', recipient: 'self' });
    expect(s.search('資料').length).toBeGreaterThanOrEqual(2);
    expect(s.search('%')).toHaveLength(1);
    expect(s.search('')).toEqual([]);
  });
  it('backup writes a file and refuses overwrite', () => {
    const s = mk(); const p = join(mkdtempSync(join(tmpdir(), 'yb-')), 'b.sqlite');
    expect(s.backup(p).ok).toBe(true); expect(existsSync(p)).toBe(true);
    expect(s.backup(p).ok).toBe(false);
  });

  it('start: ready -> in_progress once; stale version rejected', () => {
    const s = mk(); const t = task(s, 'A');
    expect(s.startTask(t.id, 9).ok).toBe(false);
    expect(s.startTask(t.id, 1)).toMatchObject({ ok: true, data: { status: 'in_progress' } });
    expect(s.startTask(t.id, 2).ok).toBe(false);
  });
});
