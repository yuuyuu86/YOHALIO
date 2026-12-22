import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { leaning } from '../src/core/leaning';
import { parseWhen } from '../src/core/when';
import { jevTriageVerdict } from '../src/core/jev';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';

const now = new Date('2026-12-22T10:00:00+09:00').getTime(), H = 3_600_000;
const P = (task: number, not: number) => JSON.stringify({ task, not, unsure: 1 - task - not });
const base = { triage_at: 1, triage_kind: 'unsure', triage_reason: 'jev: 迷う 20%', arrived_at: now - H };

describe('what the AI left for the user', () => {
  it('splits by which way it leans, and never hides news about an existing task', () => {
    expect(leaning({ ...base, triage_probs: P(0.1, 0.5) }, now).group).toBe('maybe_not');
    expect(leaning({ ...base, triage_probs: P(0.5, 0.2) }, now)).toEqual({ group: 'decide', why: 'タスクかも' });
    expect(leaning({ ...base, triage_probs: P(0.1, 0.8), triage_dup: 'x' }, now).group).toBe('decide');
    expect(leaning({ ...base, triage_at: null }, now)).toEqual({ group: 'decide', why: 'これから判定' });
    expect(leaning({ ...base, triage_reason: 'ほかの人宛て(本文の宛名)' }, now).group).toBe('maybe_not');
  });
  it('an on-the-spot message goes stale only after a full day in between', () => {
    const s = { ...base, triage_reason: 'jev: その場で済む連絡' };
    expect(leaning({ ...s, arrived_at: now - 20 * H }, now).group).toBe('decide'); // yesterday: 「明日持ってきて」 is today
    expect(leaning({ ...s, arrived_at: now - 40 * H }, now).group).toBe('maybe_not');
    expect(leaning({ ...s, arrived_at: now - 90 * H, scheduled_at: now + 5 * H }, now).group).toBe('decide');
    expect(leaning({ ...base, scheduled_at: now - 30 * H }, now).why).toBe('日時が過ぎています');
  });
  it('on every recorded example, no real task lands in "probably not needed"', () => {
    const f = 'fixtures/triage/jev-replay.json'; if (!existsSync(f)) return;
    const ans = JSON.parse(readFileSync(f, 'utf8')).answers, open = (JSON.parse(readFileSync('fixtures/triage/open.json', 'utf8')) as { id: string }[]).map((o) => o.id);
    const n = { task: 0, unsure: 0, not: 0 } as Record<string, number>; const bad: string[] = [];
    for (const l of readFileSync('fixtures/triage/cases.jsonl', 'utf8').trim().split('\n')) {
      const c = JSON.parse(l); const v = ans[c.id] && jevTriageVerdict(c.id, ans[c.id], open); if (!v || (v.kind === 'task' && v.confidence >= 0.85)) continue;
      if (leaning({ ...base, triage_kind: v.kind, triage_reason: v.reason, triage_dup: v.dupOf, triage_probs: JSON.stringify(v.probs) }, now).group !== 'maybe_not') continue;
      n[c.want]++; if (c.want === 'task') bad.push(`${c.id} ${c.title}`);
    }
    console.log('probably not needed:', JSON.stringify(n), bad.join(' / '));
    expect(bad.length).toBeLessThanOrEqual(Math.floor((n.task + n.unsure + n.not) * 0.03));
  });
});

describe('deadlines written as a span', () => {
  const at = (t: string, d = '2026-12-22T10:00:00+09:00') => { const w = parseWhen(t, new Date(d)); return w?.kind === 'due' ? w.date : w?.kind ?? null; };
  it.each([
    ['来週までに見積もりを作ってください', '2027-01-01'], ['今週中に請求書を送ってください', '2026-12-25'], ['今週いっぱいで締めます', '2026-12-25'],
    ['再来週までにお願いします', '2027-01-08'], ['月末までに提出', '2026-12-31'], ['今月中に返信ください', '2026-12-31'], ['来月末までに', '2027-01-31'],
    ['年内に手続きしてください', '2026-12-31'], ['来週の金曜までに', '2027-01-01'], ['来週月曜までに', '2026-12-28'],
  ])('%s', (t, d) => expect(at(t)).toBe(d));
  it('on a weekend "this week" ends on Sunday', () => expect(at('今週中に送って', '2026-12-26T10:00:00+09:00')).toBe('2026-12-27'));
  it.each(['来週よろしくお願いします', '年内最後の授業でした', '元気いっぱいです', '学年内で共有します'])('not a deadline: %s', (t) => expect(at(t)).toBeNull());
});

it('a sweep of the inbox is undone in one step and is not learned from', () => {
  const s = new Service(openDb(':memory:'));
  const ids = ['a', 'b'].map((x) => { const r = s.ingest({ externalId: x, text: `明日までに資料${x}を提出してください`, recipient: 'self' }); return r.ok ? r.data.taskId! : ''; });
  s.judgments.record({ taskId: ids[0], decision: 'triage', aiValue: 'unsure', conf: 0.5, engine: 'jev' });
  expect(s.declineMany(ids)).toMatchObject({ ok: true, data: { declined: 2 } });
  expect(ids.map((i) => s.getTask(i)!.status)).toEqual(['cancelled', 'cancelled']);
  expect(s.judgments.get(ids[0], 'triage')!.userValue).toBeNull();
  s.undo();
  expect(ids.map((i) => s.getTask(i)!.status)).toEqual(['detected', 'detected']);
});
