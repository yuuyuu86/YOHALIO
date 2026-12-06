import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { GmailSync, type GmailMsg } from '../src/core/gmail';
const m = (id: string, o: Partial<GmailMsg> = {}): GmailMsg => ({ id, threadId: 't', subject: '件名', body: '本文' + id, internalDate: 1, ...o });
const all = { readAllowed: true, retentionAllowed: true, aiTransferAllowed: true };
const mk = () => { const db = openDb(); new Service(db); return { db, g: new GmailSync(db) }; };
describe('Gmail mock sync', () => {
  it('blocked without read permission', () => expect(mk().g.sync({ ...all, readAllowed: false }, () => ({ messages: [] })).status).toBe('blocked'));
  it('multi-page; cursor moves only after all pages; failure keeps cursor', () => {
    const { g } = mk();
    expect(g.sync(all, (t) => (t ? { messages: [m('b')], historyId: 'h2' } : { messages: [m('a')], nextPageToken: 'p2' })).processed).toBe(2);
    expect(g.cursor()).toBe('h2');
    expect(g.sync(all, (t) => (t ? { messages: [], failed: true } : { messages: [m('c')], nextPageToken: 'p', historyId: 'h3' })).status).toBe('partial');
    expect(g.cursor()).toBe('h2');
  });
  it('expired history id clears cursor and requests resync', () => {
    const { g } = mk(); g.sync(all, () => ({ messages: [m('a')], historyId: 'h1' }));
    expect(g.sync(all, () => ({ messages: [], expired: true })).status).toBe('resync'); expect(g.cursor()).toBeNull();
  });
  it('retention off stores no body; AI transfer requires both permissions', () => {
    const { g, db } = mk(); const p = { readAllowed: true, retentionAllowed: false, aiTransferAllowed: true };
    g.sync(p, () => ({ messages: [m('a')], historyId: 'h' }));
    expect((db.prepare('SELECT content c FROM source_items').get() as any).c).toBeNull();
    expect(g.aiReadable(p)).toEqual([]);
    g.sync(all, () => ({ messages: [m('a')] })); expect(g.aiReadable(all)).toHaveLength(1);
    expect(g.aiReadable({ ...all, aiTransferAllowed: false })).toEqual([]);
  });
  it('deleted upstream message erases retained text; resync does not duplicate', () => {
    const { g, db } = mk(); g.sync(all, () => ({ messages: [m('a')] })); g.sync(all, () => ({ messages: [m('a')] }));
    expect((db.prepare('SELECT COUNT(*) c FROM source_items').get() as any).c).toBe(1);
    g.sync(all, () => ({ messages: [m('a', { deleted: true })] }));
    expect(g.aiReadable(all)).toEqual([]);
  });
});
