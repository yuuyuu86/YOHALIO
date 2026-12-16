import { describe, it, expect } from 'vitest';
import { trainStack, applyStack, stackStatus, STACK_MIN, features } from '../src/core/stack';
import type { LabeledRow } from '../src/core/judgments';

const row = (task: number, user: 'task' | 'not'): LabeledRow => ({ aiValue: task >= 0.5 ? 'task' : 'not', userValue: user, conf: Math.max(task, 1 - task), engine: 'jev', probs: { task, not: 1 - task, unsure: 0 } });

describe('model stacked on Jev', () => {
  it('waits until there are enough corrections', () => {
    expect(trainStack('triage', Array.from({ length: STACK_MIN - 1 }, () => row(0.9, 'task')))).toBeNull();
    expect(stackStatus('triage', 12, undefined)).toContain('12件');
    expect(stackStatus('project', 0, undefined)).toContain('対象外');
  });
  it('is not used when Jev is already right', () => {
    const rows = Array.from({ length: 80 }, (_, i) => (i % 2 ? row(0.9, 'task') : row(0.1, 'not')));
    const m = trainStack('triage', rows)!;
    expect(m.cvJev).toBe(1);
    expect(m.use).toBe(false);
  });
  it('learns a user who treats Jev\'s mid answers differently, and is used then', () => {
    // This user wants everything Jev rates 0.5–0.7 "task" left out: Jev alone gets those wrong.
    const rows: LabeledRow[] = [];
    for (let i = 0; i < 90; i++) { const p = [0.95, 0.6, 0.65, 0.05, 0.55, 0.9][i % 6]; rows.push(row(p, p > 0.8 ? 'task' : 'not')); }
    const m = trainStack('triage', rows)!;
    expect(m.cvStack).toBeGreaterThan(m.cvJev + 0.03);
    expect(m.use).toBe(true);
    expect(applyStack(m, { task: 0.6, not: 0.4, unsure: 0 }).label).toBe('not');
    expect(applyStack(m, { task: 0.95, not: 0.05, unsure: 0 }).label).toBe('task');
  });
  it('reads calendar answers (named events) as same / different', () => {
    expect(features('calendar', { none: 0.2, e0: 0.5, e1: 0.3 })).toEqual([0.8, 0.2, 1]);
  });
});
