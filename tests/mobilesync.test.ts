import { describe, it, expect } from 'vitest';
import { openDb, localDay } from '../src/core/db';
import { Service } from '../src/core/service';
import { applyOps, buildSnapshot, parseLog } from '../src/core/mobilesync';

const setup = () => { const db = openDb(); const svc = new Service(db); return { db, svc }; };
const plan = { placed: [], unplaced: [] };

describe('iPhone sync', () => {
  it('capture creates a task once, even if the log is read twice', () => {
    const { db, svc } = setup();
    const ops = parseLog(JSON.stringify({ id: 'op-00000001', at: 1, kind: 'capture', text: '牛乳を買う\nメモ', today: true, dueDate: '2026-12-10' }) + '\n{"broken');
    expect(ops).toHaveLength(1);
    expect(applyOps(db, svc, 'iphone', ops).applied).toBe(1);
    expect(applyOps(db, svc, 'iphone', ops).applied).toBe(0);
    const t = svc.listTasks().filter((x) => x.title === '牛乳を買う');
    expect(t).toHaveLength(1);
    expect(t[0].due_date).toBe('2026-12-10');
    expect(t[0].deadline_certainty).toBe('inferred');
    expect(t[0].today_on).toBe(localDay());
  });
  it('accept / complete go through the service; stale ops are dropped, not forced', () => {
    const { db, svc } = setup();
    const r = svc.ingest({ externalId: 'x1', text: '資料を作ってください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    applyOps(db, svc, 'p', [{ id: 'op-accept-1', at: 1, kind: 'accept', taskId: id }, { id: 'op-decline-1', at: 2, kind: 'decline', taskId: id }, { id: 'op-done-1', at: 3, kind: 'complete', taskId: id }]);
    const t = svc.getTask(id)!;
    expect(t.commitment).toBe('accepted');
    expect(t.status).toBe('completed');
    const snap = buildSnapshot(db, svc, plan, localDay());
    expect(snap.applied).toEqual(expect.arrayContaining(['op-accept-1', 'op-done-1']));
    expect(snap.tasks.find((x) => x.id === id)?.status).toBe('completed');
  });
  it('an op on a task captured on the phone finds the task made from it', () => {
    const { db, svc } = setup();
    applyOps(db, svc, 'p', [{ id: 'op-cap-1', at: 1, kind: 'capture', text: '電話する' }, { id: 'op-done-2', at: 2, kind: 'complete', taskId: 'op-cap-1' }]);
    expect(svc.listTasks().find((t) => t.title === '電話する')?.status).toBe('completed');
  });
  it('rejects ops with unknown kinds or missing fields', () => {
    expect(parseLog('{"id":"op-00000009","at":1,"kind":"delete","taskId":"t"}\n{"id":"op-00000010","at":1,"kind":"accept"}')).toHaveLength(0);
  });
});

describe('iPhone sync: what the phone is told', () => {
  it('reports a decline that lost to an earlier accept, with the task title; a repeat complete is not reported', () => {
    const { db, svc } = setup();
    const r = svc.ingest({ externalId: 'x2', text: '見積もりを送ってください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    applyOps(db, svc, 'p', [{ id: 'op-acc-9', at: 1, kind: 'accept', taskId: id }, { id: 'op-dec-9', at: 2, kind: 'decline', taskId: id },
      { id: 'op-don-9', at: 3, kind: 'complete', taskId: id }, { id: 'op-don-10', at: 4, kind: 'complete', taskId: id }, { id: 'op-gone-1', at: 5, kind: 'start', taskId: 'nope' }]);
    const snap = buildSnapshot(db, svc, plan, localDay());
    expect(snap.rejected.map((x) => x.id).sort()).toEqual(['op-dec-9', 'op-gone-1']);
    expect(snap.rejected.find((x) => x.id === 'op-dec-9')?.title).toBe(svc.getTask(id)!.title);
    expect(snap.heartbeatSec).toBeGreaterThan(0);
  });
});
