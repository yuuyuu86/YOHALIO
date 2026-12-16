import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/** Recorded answers are keyed by case id: a repeated id would mix two examples' answers (it happened once). */
describe('example ids are unique', () => {
  for (const f of ['triage', 'projsort', 'slack', 'weight', 'calmatch', 'priority']) it(f, () => {
    const ids = readFileSync(`fixtures/${f}/cases.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id as string);
    expect(ids.length).toBe(new Set(ids).size);
  });
});
