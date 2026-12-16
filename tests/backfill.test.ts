import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { backfillJudgments } from '../src/core/backfill';
import type { JevRequest } from '../src/core/jev';

describe('learning from past inbox decisions', () => {
  it('judges what the user decided, without their own decisions as examples, and records both', async () => {
    const svc = new Service(openDb(':memory:'));
    const a = svc.ingest({ externalId: 'a', text: 'アンケート回答のお願い\n明日までにアンケートに回答してください', recipient: 'self' });
    const b = svc.ingest({ externalId: 'b', text: '勉強会資料の確認\n来週の勉強会の資料を確認してください', recipient: 'self' });
    const ia = a.ok ? a.data.taskId! : '', ib = b.ok ? b.data.taskId! : '';
    svc.acceptTask(ia, svc.getTask(ia)!.version); svc.declineTask(ib, svc.getTask(ib)!.version);
    const seen: JevRequest[] = [];
    // A fake Jev that says "task" to everything.
    const jev = async (req: JevRequest) => { seen.push(req); return { answers: { kind: { choice: 'task', confidence: 0.9, probabilities: { task: 0.9, not: 0.05, unsure: 0.05 } } } }; };
    const r = await backfillJudgments(svc, jev);
    expect(r).toMatchObject({ judged: 2, triage: 2 });
    // Each item may see the other's decision as an example, never its own.
    for (const q of seen) {
      const [head, examples = ''] = q.state.split('過去の判断');
      const own = /件名: (.*)/.exec(head)![1];
      expect(examples.includes(own)).toBe(false);
    }
    expect(seen.some((q) => q.state.includes('過去の判断'))).toBe(true);
    const st = svc.judgments.stats().find((s) => s.decision === 'triage')!;
    expect(st).toMatchObject({ n: 2, agree: 1 });
    // Already recorded: not asked again.
    expect((await backfillJudgments(svc, jev)).judged).toBe(0);
  });
});
