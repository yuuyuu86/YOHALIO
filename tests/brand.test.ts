import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const tokens = JSON.parse(readFileSync('schemas/design-tokens.json', 'utf8'));
const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hue = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx === mn) return -1; const d = mx - mn; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

describe('Brand tests (B02/B03/B05/B07, automated parts)', () => {
  it('B02 text contrast >= 4.5:1 in light and dark', () => {
    for (const t of ['light', 'dark']) { const c = tokens.colors[t]; for (const k of ['text', 'secondary']) for (const bg of ['background', 'surface']) expect(ratio(c[k], c[bg])).toBeGreaterThanOrEqual(4.5); }
  });
  it('B07 no gradients in app source/CSS or brand SVGs', () => {
    for (const f of [...walk('src').filter((p) => /\.(css|tsx?|html)$/.test(p)), ...walk('assets/brand').filter((p) => p.endsWith('.svg'))]) expect(readFileSync(f, 'utf8'), f).not.toMatch(/gradient/i);
  });
  it('B07 no purple/violet in tokens or app CSS colors', () => {
    const hexes = new Set([...JSON.stringify(tokens).matchAll(/#[0-9A-Fa-f]{6}\b/g), ...readFileSync('src/renderer/styles.css', 'utf8').matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((m) => m[0]));
    for (const h of hexes) { const v = hue(h); expect(v >= 255 && v <= 320, h).toBe(false); }
  });
  it('B03/B05 brand PNGs: transparent ones are RGBA, iOS icons are RGB 1024', () => {
    const ct = (f: string) => { const b = readFileSync(`assets/brand/${f}`); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), t: b[25] }; };
    for (const f of ['symbol-black.png', 'symbol-white.png', 'wordmark-black.png', 'wordmark-white.png', 'menubarTemplate.png', 'menubarTemplate@2x.png']) expect(ct(f).t).toBe(6);
    for (const f of ['icon-ios-light.png', 'icon-ios-dark.png']) expect(ct(f)).toEqual({ w: 1024, h: 1024, t: 2 });
  });
  it('B01 the old Y symbol is gone and the O symbol is shared by the wordmark', () => {
    for (const f of walk('assets/brand')) expect(f).not.toMatch(/lockup-/);
    const sym = readFileSync('assets/brand/symbol-black.svg', 'utf8');
    expect(sym).not.toContain('M16 8 C23 2 31 0 42 0'); // old Y outline
    expect(readFileSync('assets/brand/YOHALIO.icns')).toEqual(readFileSync('build/icon.icns'));
  });
  it('B01 app uses only the official lockup/symbol files (byte-identical copies)', () => {
    for (const f of ['wordmark-black.svg', 'wordmark-white.svg', 'symbol-black.svg', 'symbol-white.svg']) expect(readFileSync(`src/renderer/public/${f}`)).toEqual(readFileSync(`assets/brand/${f}`));
  });
});
