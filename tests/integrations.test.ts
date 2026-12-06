import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { CalendarMirror } from '../src/core/calendar';
import { gasCall, gasDiagnose, syncCalendar, syncClassroom, syncGmail, IntegrationError } from '../src/main/integrations';

/** A fake GasAPI: same request/response shape as the real one ({apiKey, action, params} → {ok, data, error}). */
let server: Server; let url = '';
const seen: string[] = [];
const submitted = new Set<string>();
const now = new Date();
const iso = (h: number, d = 0) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.toISOString(); };
const fut = new Date(Date.now() + 3 * 86_400_000);
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/html') { res.end('<html>login</html>'); return; }
      const { apiKey, action, params } = JSON.parse(body);
      seen.push(action);
      if (params?.pageSize !== undefined && (params.pageSize < 1 || params.pageSize > 100)) { res.end(JSON.stringify({ ok: false, error: { code: 'INVALID_PARAMS', message: 'pageSizeの値が不正です。' } })); return; }
      const send = (data: unknown) => res.end(JSON.stringify({ ok: true, data, error: null }));
      if (apiKey !== 'good-key-0123456789') { res.end(JSON.stringify({ ok: false, data: null, error: { code: 'UNAUTHORIZED', message: 'x', status: 401 } })); return; }
      if (action === 'system.info') return send({ apiVersion: '1', actions: ['system.info', 'calendar.events.list'], readOnly: true });
      if (action === 'calendar.events.list') {
        if (!params.pageToken) return send({ items: [{ id: 'e1', summary: '会議', start: { dateTime: iso(10) }, end: { dateTime: iso(11) } }, { id: 'e2', status: 'cancelled' }], nextPageToken: 'p2' });
        return send({ items: [{ id: 'e3', summary: '終日', start: { date: '2026-12-08' }, end: { date: '2026-12-09' } }], nextPageToken: null });
      }
      if (action === 'classroom.courses.list') return send({ items: [{ id: 'c1', name: '数学' }], nextPageToken: null });
      if (action === 'classroom.courseWork.list') return send({ items: [
        { id: 'w1', title: '課題A', state: 'PUBLISHED', dueDate: { year: fut.getUTCFullYear(), month: fut.getUTCMonth() + 1, day: fut.getUTCDate() }, dueTime: { hours: 14, minutes: 0 } },
        { id: 'w2', title: '提出済み', state: 'PUBLISHED' },
        { id: 'w3', title: '昔の課題', state: 'PUBLISHED', dueDate: { year: 2020, month: 1, day: 1 } }], nextPageToken: null });
      if (action === 'classroom.submissions.list') return send({ items: [{ courseWorkId: 'w2', state: 'TURNED_IN' }, ...[...submitted].map((id) => ({ courseWorkId: id, state: 'TURNED_IN' }))], nextPageToken: null });
      if (action === 'gmail.messages.list') return send({ items: [{ id: 'm1', subject: '明日までに資料を作ってください', snippet: 'よろしく' }, { id: 'm2', subject: 'ありがとう', snippet: '' }] });
      res.end(JSON.stringify({ ok: false, error: { code: 'UNKNOWN_ACTION' } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/exec`;
});
afterAll(() => server.close());
const cred = () => ({ url, key: 'good-key-0123456789' });

describe('GasAPI client', () => {
  it('reads data and refuses actions outside the read-only allowlist without calling the server', async () => {
    expect((await gasDiagnose(cred())).readOnly).toBe(true);
    const before = seen.length;
    await expect(gasCall(cred(), 'gmail.messages.send')).rejects.toMatchObject({ code: 'FORBIDDEN_LOCAL' });
    await expect(gasCall(cred(), 'classroom.submissions.turnIn')).rejects.toBeInstanceOf(IntegrationError);
    expect(seen.length).toBe(before);
  });
  it('HTTP 200 with ok:false is an error; HTML (login page) is explained', async () => {
    await expect(gasCall({ url, key: 'wrong' }, 'system.info')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(gasCall({ url: url.replace('/exec', '/html'), key: 'x' }, 'system.info')).rejects.toMatchObject({ code: 'NOT_JSON' });
  });
});

describe('sync via GasAPI', () => {
  it('calendar: reads all pages, keeps timed events, drops cancelled', async () => {
    const db = openDb(); new Service(db);
    const r = await syncCalendar(db, cred());
    expect(r).toEqual({ ok: true, count: 1 });
    const m = new CalendarMirror(db, 'ws_default', 'int_gcal_gas');
    expect(m.timedBetween(Date.parse(iso(0)), Date.parse(iso(23))).map((e) => e.title)).toEqual(['会議']);
  });
  it('classroom: only open, recent coursework becomes a candidate (submitted and old ones are skipped)', async () => {
    const db = openDb(); const s = new Service(db);
    const r = await syncClassroom(db, cred());
    expect(r.count).toBe(1);
    const t = s.listTasks();
    expect(t.map((x) => x.title)).toEqual(['課題A(数学)']);
    expect(t[0]).toMatchObject({ status: 'detected', commitment: 'proposed', deadline_certainty: 'confirmed' });
    await syncClassroom(db, cred());
    expect(s.listTasks()).toHaveLength(1); // no duplicates on re-sync
    submitted.add('w1'); // the student turns it in
    await syncClassroom(db, cred());
    expect(s.listTasks()).toHaveLength(0); // the candidate goes away
    submitted.delete('w1');
  });
  it('gmail: requests go through the extractor; thanks-mail is not a task; re-sync does not duplicate', async () => {
    const db = openDb(); const s = new Service(db);
    expect((await syncGmail(db, s, cred())).count).toBe(2);
    expect(s.listTasks().map((x) => x.title)).toEqual(['明日までに資料を作ってください']);
    expect((await syncGmail(db, s, cred())).count).toBe(0);
    expect(s.inbox()).toHaveLength(2);
  });
});
