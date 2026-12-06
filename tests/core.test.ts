import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { extract } from '../src/core/extract';
import { schedule } from '../src/core/scheduler';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';

const cases = readFileSync('fixtures/capture_cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

describe('extractor (fixtures/capture_cases.jsonl)', () => {
  for (const c of cases) {
    it(`${c.id} -> ${c.expectedLabel}`, () => {
      const r = extract(c.text, c.recipient);
      expect(r.label).toBe(c.expectedLabel);
      if (c.expectedLabel === 'candidate') expect(r.commitment).toBe(c.expectedCommitment);
    });
  }
  it('never marks a deadline as confirmed', () => {
    expect(extract('明日までに比較資料を作ってください。', 'self').deadline).toMatchObject({ certainty: 'inferred' });
  });
});

describe('scheduler (fixtures/scheduling_case.json)', () => {
  const f = JSON.parse(readFileSync('fixtures/scheduling_case.json', 'utf8'));
  const span = (x: any) => ({ start: hm(x.start), end: hm(x.end) });
  const r = schedule({
    availableWindows: f.availableWindows.map(span), fixed: f.fixed.map(span), protectedSpans: f.protected.map(span),
    workLimitMinutes: f.workLimitMinutes,
    tasks: f.tasks.map((t: any) => ({ id: t.id, duration: t.duration, priority: t.priority, deadline: t.deadline && hm(t.deadline), dependsOn: t.dependsOn })),
  });
  it('no overlap with each other, fixed or protected', () => {
    const busy = [...f.fixed, ...f.protected.filter((p: any) => hm(p.start) < hm('17:00'))].map(span);
    for (const p of r.placed) for (const b of busy) expect(p.end <= b.start || p.start >= b.end).toBe(true);
    for (let i = 1; i < r.placed.length; i++) expect(r.placed[i].start >= r.placed[i - 1].end).toBe(true);
  });
  it('total <= limit, dependency order, unplaced has reasons', () => {
    expect(r.placed.reduce((s, p) => s + (p.end - p.start), 0)).toBeLessThanOrEqual(120);
    expect(r.placed.find((p) => p.taskId === 'a')!.end).toBeLessThanOrEqual(r.placed.find((p) => p.taskId === 'b')!.start);
    expect(r.unplaced.map((u) => u.taskId)).toEqual(['c']);
    expect(r.unplaced[0].reason).not.toBe('');
  });
});

describe('vertical slice + safety gate', () => {
  const mk = () => new Service(openDb());
  it('ingest is idempotent and links source', () => {
    const s = mk();
    const a = s.ingest({ externalId: 'm1', text: '明日までに比較資料を作ってください。', recipient: 'self' });
    const b = s.ingest({ externalId: 'm1', text: '明日までに比較資料を作ってください。', recipient: 'self' });
    expect(a.ok && a.data.taskId).toBeTruthy();
    expect(b.ok && b.data.duplicate).toBe(true);
    expect(s.listTasks()).toHaveLength(1);
    expect(s.listTasks()[0]).toMatchObject({ status: 'detected', commitment: 'proposed', deadline_certainty: 'inferred' });
  });
  it('ignored text creates no task; empty is rejected', () => {
    const s = mk();
    s.ingest({ externalId: 'm2', text: '資料ありがとう！', recipient: 'unknown' });
    expect(s.listTasks()).toHaveLength(0);
    expect(s.ingest({ externalId: 'm3', text: '  ', recipient: 'self' }).ok).toBe(false);
  });
  it('AI cannot run un-accepted tasks; accept uses optimistic lock', () => {
    const s = mk();
    const r = s.ingest({ externalId: 'm1', text: '資料を作ってください', recipient: 'self' });
    const tid = r.ok ? r.data.taskId! : '';
    expect(s.delegate(tid, 'x')).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(s.acceptTask(tid, 99)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(s.acceptTask(tid, 1).ok).toBe(true);
    const run = s.delegate(tid, '比較表');
    expect(run.ok && run.data.status).toBe('review');
  });
  it('G5-like: side effects rejected without/with-altered/reused approval', () => {
    const s = mk();
    const payload = { to: 'a@example.test', body: 'hello' };
    expect(s.executeSideEffect(undefined, 'send_message', payload)).toMatchObject({ ok: false, error: { code: 'APPROVAL_REQUIRED' } });
    const t = s.ingest({ externalId: 'g5', text: '資料を作ってください', recipient: 'self' });
    const tid = t.ok ? t.data.taskId! : '';
    s.acceptTask(tid, 1);
    const run = s.delegate(tid, 'x');
    const req = s.requestApproval(run.ok ? run.data.runId : '', 'send_message', payload);
    if (!req.ok) throw new Error('req');
    expect(s.executeSideEffect(req.data.approvalId, 'send_message', payload).ok).toBe(false); // pending
    expect(s.decideApproval(req.data.approvalId, 'wrong', 'approve').ok).toBe(false);
    expect(s.decideApproval(req.data.approvalId, req.data.payloadDigest, 'approve').ok).toBe(true);
    expect(s.executeSideEffect(req.data.approvalId, 'send_message', { ...payload, body: 'tampered' })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(s.executeSideEffect(req.data.approvalId, 'send_message', payload).ok).toBe(true);
    expect(s.executeSideEffect(req.data.approvalId, 'send_message', payload).ok).toBe(false); // consumed
  });
});
