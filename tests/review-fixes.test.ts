import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
const mk = (dir?: string) => new Service(openDb(), dir);
const ok = <T,>(r: { ok: boolean; data?: T; error?: unknown }) => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };

describe('fixes from code review', () => {
  it('text saying "引き受けた" never becomes accepted without the user; AI cannot run it', () => {
    const s = mk(); const r = ok(s.ingest({ externalId: 'x', text: '引き受けた資料の作成は明日までにお願いします。', recipient: 'self' }));
    const t = s.getTask(r.taskId!)!; expect(t.commitment).toBe('proposed');
    expect(s.delegate(t.id, 'x').ok).toBe(false);
  });
  it('accept only works on candidates (not on completed tasks)', () => {
    const s = mk(); const t = ok(s.createTask({ title: 'A' }));
    expect(s.acceptTask(t.id, t.version).ok).toBe(false);
  });
  it('decline removes candidate and can be undone', () => {
    const s = mk(); const r = ok(s.ingest({ externalId: 'x', text: '資料を作ってください', recipient: 'self' }));
    expect(ok(s.declineTask(r.taskId!, 1)).status).toBe('cancelled');
    s.undo(); expect(s.getTask(r.taskId!)!.status).toBe('detected');
  });
  it('complete is undoable and cannot complete twice', () => {
    const s = mk(); const t = ok(s.createTask({ title: 'A' }));
    ok(s.completeTask(t.id, 1)); expect(s.completeTask(t.id, 2).ok).toBe(false);
    s.undo(); expect(s.getTask(t.id)!.status).toBe('ready');
  });
  it('user-created tasks can be delegated; artifact persists on disk and is listed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yart-')); const s = mk(dir); const t = ok(s.createTask({ title: '比較資料' }));
    const run = ok(s.delegate(t.id, '下書き'));
    expect(readdirSync(dir)).toContain(run.runId);
    expect(s.readArtifact(run.runId)).toContain('比較資料');
    expect(s.readArtifact('../../etc/passwd')).toBeNull();
    expect(s.listRuns()[0]).toMatchObject({ id: run.runId, task_title: '比較資料', status: 'review' });
    expect(ok(s.reviewRun(run.runId, 'accept')).status).toBe('completed');
    expect(s.reviewRun(run.runId, 'accept').ok).toBe(false);
  });
  it('expired approval cannot be granted', () => {
    const s = mk(); const t = ok(s.createTask({ title: 'A' })); const run = ok(s.delegate(t.id, 'x'));
    const req = ok(s.requestApproval(run.runId, 'send_message', { a: 1 }));
    const real = Date.now; vi.spyOn(Date, 'now').mockReturnValue(real() + 16 * 60_000);
    expect(s.decideApproval(req.approvalId, req.payloadDigest, 'approve').ok).toBe(false);
    vi.restoreAllMocks();
  });
  it('projects carry a non-purple color and remaining minutes', () => {
    const s = mk(); const p = ok(s.createProject('P')); s.createTask({ title: 'a', projectId: p.id, estimatedMinutes: 45 });
    expect(s.listProjects()[0]).toMatchObject({ color: '#2563EB', remainingMinutes: 45, total: 1 });
    expect(s.listTasks()[0]).toMatchObject({ project_name: 'P' });
  });

  it('undo history survives a restart (new Service on the same DB)', () => {
    const db = openDb(); const s1 = new Service(db); const t = ok(s1.createTask({ title: 'A' }));
    ok(s1.deleteTask(t.id, t.version));
    const s2 = new Service(db); expect(s2.undoLabel()).toBe('削除');
    ok(s2.undo()); expect(s2.getTask(t.id)).toBeTruthy();
  });
  it('move task between projects, validated and undoable', () => {
    const s = mk(); const a = ok(s.createProject('A')); const b = ok(s.createProject('B'));
    const t = ok(s.createTask({ title: 'x', projectId: a.id }));
    expect(ok(s.setTaskProject(t.id, t.version, b.id)).project_id).toBe(b.id);
    expect(s.setTaskProject(t.id, t.version, a.id).ok).toBe(false);
    expect(s.setTaskProject(t.id, t.version + 1, 'nope').ok).toBe(false);
    ok(s.undo()); expect(s.getTask(t.id)!.project_id).toBe(a.id);
  });
});
