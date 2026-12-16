import { describe, it, expect } from 'vitest';
import { mergeSetting } from '../src/core/settings';

describe('stored settings over defaults', () => {
  it('merges objects, keeps numbers and lists as stored', () => {
    expect(mergeSetting({ codex: false, jev: true }, { codex: true })).toEqual({ codex: true, jev: true });
    expect(mergeSetting(0, 2)).toBe(2);
    expect(mergeSetting<number>(0, 2) < 3).toBe(true);
    expect(mergeSetting<string[]>([], ['キャンプ'])).toEqual(['キャンプ']);
    expect(mergeSetting<{ a: number } | null>(null, { a: 1 })).toEqual({ a: 1 });
    expect(mergeSetting(5, null)).toBe(5);
  });
});
