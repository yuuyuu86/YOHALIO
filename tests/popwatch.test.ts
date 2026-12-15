import { describe, it, expect } from 'vitest';
import { PopWatch, type PopReading } from '../src/core/popwatch';

const T0 = new Date(2026, 11, 15, 14, 0).getTime();
const M = 60_000;
const r = (over: Partial<PopReading> = {}): PopReading => ({ now: T0, appInFront: false, inbox: [], starts: [], ...over });

describe('the notch bounces only for something new while the app is not in front', () => {
  it('nothing at launch, even with items already waiting', () => {
    const w = new PopWatch(0);
    expect(w.check(r({ inbox: [{ id: 'a', title: '見積もり' }] }))).toBeNull();
  });
  it('a new inbox item bounces; the same item does not bounce again', () => {
    const w = new PopWatch(0);
    w.check(r());
    expect(w.check(r({ now: T0 + M, inbox: [{ id: 'a', title: '見積もり' }] }))?.text).toBe('受信箱に新しい依頼 ・ 見積もり');
    expect(w.check(r({ now: T0 + 2 * M, inbox: [{ id: 'a', title: '見積もり' }] }))).toBeNull();
  });
  it('several new items at once: one bounce with the count', () => {
    const w = new PopWatch(0); w.check(r());
    expect(w.check(r({ now: T0 + M, inbox: [{ id: 'a', title: 'x' }, { id: 'b', title: 'y' }, { id: 'c', title: 'z' }] }))?.text).toBe('受信箱に新しい依頼 3件');
  });
  it('no bounce while the app is open in front, and that item is not saved up for later', () => {
    const w = new PopWatch(0); w.check(r());
    expect(w.check(r({ now: T0 + M, appInFront: true, inbox: [{ id: 'a', title: 'x' }] }))).toBeNull();
    expect(w.check(r({ now: T0 + 2 * M, appInFront: false, inbox: [{ id: 'a', title: 'x' }] }))).toBeNull();
  });
  it('something starting within 5 minutes bounces once', () => {
    const w = new PopWatch(0); w.check(r());
    const starts = [{ key: 'event:1', title: '電力PJ', startAt: T0 + 4 * M }];
    expect(w.check(r({ now: T0, starts }))?.text).toBe('まもなく 14:04 ・ 電力PJ');
    expect(w.check(r({ now: T0 + M, starts }))).toBeNull();
  });
  it('not for something further away or already started', () => {
    const w = new PopWatch(0); w.check(r());
    expect(w.check(r({ starts: [{ key: 'a', title: 'x', startAt: T0 + 10 * M }, { key: 'b', title: 'y', startAt: T0 - M }] }))).toBeNull();
  });
  it('a start that came up while the app was in front is not announced later', () => {
    const w = new PopWatch(0); w.check(r());
    const starts = [{ key: 'a', title: 'x', startAt: T0 + 3 * M }];
    expect(w.check(r({ appInFront: true, starts }))).toBeNull();
    expect(w.check(r({ now: T0 + M, starts }))).toBeNull();
  });
  it('a start soon wins over new inbox items', () => {
    const w = new PopWatch(0); w.check(r());
    expect(w.check(r({ now: T0, inbox: [{ id: 'a', title: 'x' }], starts: [{ key: 's', title: '面談', startAt: T0 + 2 * M }] }))?.text).toBe('まもなく 14:02 ・ 面談');
  });
  it('bounces are at least 20 s apart', () => {
    const w = new PopWatch(); w.check(r());
    expect(w.check(r({ now: T0 + M, inbox: [{ id: 'a', title: 'x' }] }))).not.toBeNull();
    expect(w.check(r({ now: T0 + M + 5_000, inbox: [{ id: 'a', title: 'x' }, { id: 'b', title: 'y' }] }))).toBeNull();
  });
});
