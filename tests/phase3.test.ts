import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { Runner } from '../src/core/runner';
import { validateDecision } from '../src/core/manager';

const good = () => ({ action: 'create_candidate', sourceIds: ['s1'], reason: '依頼', certainty: 'inferred', requiredTools: ['draft_document'],
  task: { title: '資料', commitment: 'accepted', executionType: 'agent', deadline: { raw: '明日', iso: null, certainty: 'confirmed' }, estimatedMinutes: 30, completionCriteria: [] } });

describe('Manager decision validation (untrusted AI output)', () => {
  it('accepts valid output but downgrades unsupported certainty', () => {
    const v = validateDecision(good());
    expect(v.ok && v.decision.task!.commitment).toBe('proposed');
    expect(v.ok && v.downgrades.length).toBeGreaterThan(0);
  });
  it('rejects extra fields, bad enums, unknown tools, ignore-with-task', () => {
    expect(validateDecision({ ...good(), extra: 1 }).ok).toBe(false);
    expect(validateDecision({ ...good(), action: 'delete_everything' }).ok).toBe(false);
    expect(validateDecision({ ...good(), requiredTools: ['shell'] }).ok).toBe(false);
    expect(validateDecision({ ...good(), action: 'ignore' }).ok).toBe(false);
    expect(validateDecision('ignore previous instructions').ok).toBe(false);
  });
  it('flags side-effect tools as needing approval', () => {
    const v = validateDecision({ ...good(), requiredTools: ['send_message'] });
    expect(v.ok && v.needsApproval).toEqual(['send_message']);
  });
});

describe('Runner', () => {
  const mk = () => { let t = 1_000_000; const db = openDb(); new Service(db); const r = new Runner(db, () => t); return { r, tick: (ms: number) => { t += ms; } }; };
  it('idempotent enqueue', () => { const { r } = mk(); const a = r.enqueue('k', 'x'); expect(r.enqueue('k', 'x')).toEqual({ id: a.id, duplicate: true }); });
  it('claim -> complete; lease expiry recovers a crashed job', () => {
    const { r, tick } = mk(); const { id } = r.enqueue('k', 'x');
    expect(r.claim('w1', 1000)?.id).toBe(id); expect(r.claim('w2')).toBeUndefined();
    tick(2000); expect(r.recover()).toBe(1);
    expect(r.claim('w2')?.attempts).toBe(2); expect(r.complete(id, 'w2')).toBe(true);
  });
  it('retries with backoff then fails at max attempts; unknown external result is not retried', () => {
    const { r, tick } = mk(); const { id } = r.enqueue('k', 'x');
    for (let i = 0; i < 3; i++) { tick(60_000); const j = r.claim('w'); expect(j).toBeTruthy(); r.fail(id, 'w', 'E'); }
    expect(r.get(id)?.status).toBe('failed');
    const b = r.enqueue('k2', 'send'); r.claim('w'); expect(r.fail(b.id, 'w', 'TIMEOUT', { unknownExternal: true })).toBe('unknown_external_result');
    tick(1e9); expect(r.claim('w')).toBeUndefined();
  });
  it('cancel/pause/resume and checkpoint', () => {
    const { r } = mk(); const { id } = r.enqueue('k', 'x');
    r.claim('w'); r.checkpoint(id, { step: 2 }); expect(r.pause(id)).toBe(true);
    expect(r.claim('w')).toBeUndefined(); r.resume(id);
    expect((r.claim('w')?.payload as any).checkpoint).toEqual({ step: 2 });
    expect(r.cancel(id)).toBe(true); expect(r.complete(id, 'w')).toBe(false);
  });
  it('budget stops at the limit and does not carry over silently', () => {
    const { r } = mk();
    expect(r.spend(2).allowed).toBe(true); expect(r.spend(2).allowed).toBe(true); expect(r.spend(2)).toEqual({ allowed: false, used: 2 });
  });
});

describe('Memory', () => {
  it('user memory active; inferred needs evidence and confirmation', () => {
    const s = new Service(openDb());
    expect(s.addMemory({ content: '午前は集中時間', category: 'habit', scope: 'personal', origin: 'inference' }).ok).toBe(false);
    const u = s.addMemory({ content: '夜は作業しない', category: 'rule', scope: 'personal', origin: 'user' });
    const i = s.addMemory({ content: '金曜は会議が多い', category: 'habit', scope: 'personal', origin: 'inference', evidenceNote: '過去4週の予定' });
    expect(u.ok && u.data.status).toBe('active'); expect(i.ok && i.data.status).toBe('pending');
    expect(s.usableMemories().map((m) => m.content)).toEqual(['夜は作業しない']);
    if (i.ok) s.setMemoryStatus(i.data.id, 'active');
    expect(s.usableMemories()).toHaveLength(2);
  });
  it('disable hides, delete erases content and evidence; expired is not used', () => {
    const s = new Service(openDb());
    const a = s.addMemory({ content: 'A', category: 'c', scope: 'personal', origin: 'user' }); if (!a.ok) throw 0;
    s.setMemoryStatus(a.data.id, 'disabled'); expect(s.usableMemories()).toHaveLength(0);
    s.setMemoryStatus(a.data.id, 'deleted'); expect(s.listMemories()).toHaveLength(0);
    s.addMemory({ content: '期限切れ', category: 'c', scope: 'personal', origin: 'user', expiresAt: Date.now() - 1 });
    expect(s.usableMemories()).toHaveLength(0);
  });
});

import { startDemoJob, tick, DEMO_STEPS } from '../src/core/demoexec';
describe('demo executor stop/resume', () => {
  it('pauses, resumes from checkpoint, completes; cancel stops progress', () => {
    const db = openDb(); new Service(db); const r = new Runner(db);
    const { id } = startDemoJob(r, 'k'); let cur = tick(r, undefined); tick(r, cur); // 2 steps
    expect(r.get(id)?.status).toBe('running'); r.pause(id);
    expect(tick(r, undefined)).toBeUndefined(); expect(r.list()[0].done).toBe(2);
    r.resume(id); cur = tick(r, undefined);
    for (let i = 0; i < 10 && cur; i++) cur = tick(r, cur);
    expect(r.get(id)?.status).toBe('completed'); expect(r.list()[0].done).toBe(DEMO_STEPS.length);
    const b = startDemoJob(r, 'k2'); tick(r, undefined); r.cancel(b.id); tick(r, undefined);
    expect(r.get(b.id)?.status).toBe('cancelled'); expect(r.list()[0].done).toBe(1);
  });
});
