import { describe, it, expect } from 'vitest';
import { validateGasUrl, validateApiKey } from '../src/core/credentials';
describe('GasAPI endpoint validation', () => {
  it('accepts only https script.google.com /macros/s/<id>/exec', () => {
    expect(validateGasUrl('https://script.google.com/macros/s/AKfycbxABC-_123/exec').ok).toBe(true);
    for (const bad of ['http://script.google.com/macros/s/A/exec', 'https://evil.example/macros/s/A/exec', 'https://script.google.com.evil.com/macros/s/A/exec', 'https://u:p@script.google.com/macros/s/A/exec', 'https://script.google.com/macros/s/A/exec?x=1', 'https://script.google.com/macros/s/A/dev', 'javascript:alert(1)', 'not a url', 'https://script.google.com/a/b']) expect(validateGasUrl(bad).ok, bad).toBe(false);
  });
  it('key sanity', () => { expect(validateApiKey('short').ok).toBe(false); expect(validateApiKey('a b'.repeat(8)).ok).toBe(false); expect(validateApiKey('x'.repeat(32)).ok).toBe(true); });
});
