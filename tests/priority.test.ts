import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { autoPriority } from '../src/core/priority';

const NOW = new Date(2026, 11, 9, 10, 0).getTime();
export const dueFor = (d?: string) => {
  if (!d) return null; const base = new Date(NOW); base.setHours(23, 0, 0, 0);
  if (d === 'overdue') return NOW - 3_600_000; if (d === 'today') return base.getTime(); if (d === 'tomorrow') return base.getTime() + 86_400_000;
  return base.getTime() + Number(d) * 86_400_000;
};
const cases = readFileSync('fixtures/priority_cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('auto priority (fixtures/priority_cases.jsonl)', () => {
  for (const c of cases) it(`${c.id} ${c.title} -> ${c.expected}`, () => {
    const r = autoPriority({ title: c.title, source_text: c.source, due_at: dueFor(c.due), status: c.status }, NOW);
    expect(r.level, r.reasons.join(', ')).toBe(c.expected);
  });
  it('always gives a reason', () => { expect(autoPriority({ title: 'x' }, NOW).reasons.length).toBeGreaterThan(0); });
});
