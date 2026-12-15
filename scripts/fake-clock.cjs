// Shifts `new Date()` / `Date.now()` by YOHALIO_FAKE_OFFSET ms. Used only by scripts/lp-shots.mjs so the
// landing-page screenshots show a mid-morning day whatever time they are taken. Loaded with NODE_OPTIONS=--require.
const off = Number(process.env.YOHALIO_FAKE_OFFSET || 0);
if (off) {
  const R = Date;
  class D extends R { constructor(...a) { if (a.length === 0) super(R.now() + off); else super(...a); } static now() { return R.now() + off; } }
  globalThis.Date = D;
}
