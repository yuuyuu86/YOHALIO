import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, localDay } from '../src/core/db';
import { Service } from '../src/core/service';
import { checkTimes, parseAiJudge, setSlackBase, syncSlack, type Candidate, type Judge } from '../src/main/slack';

const c = (id: string): Candidate => ({ id, channel: 'C1', who: 'x', text: '', direct: true, broadcast: false });
const L = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();

describe('Slack: what the AI says about times is validated', () => {
  it('a start without a time of day is refused (it would become 09:00)', () => {
    const v = parseAiJudge(JSON.stringify({ items: [
      { id: 'a', task: true, start: '2026-12-16', end: '2026-12-16' },
      { id: 'b', task: true, start: '2026-12-16T19:50:00+09:00', end: '2026-12-16T19:55:00+09:00' },
      { id: 'c', task: true, start: 'tomorrow evening', end: null },
      { id: 'd', task: true, start: '2026-12-16T20:00:00+09:00', end: '2026-12-16T19:00:00+09:00' }, // ends before it starts
      { id: 'e', task: true, due: '12/18' },                                                         // not YYYY-MM-DD
    ] }), ['a', 'b', 'c', 'd', 'e'].map(c))!;
    expect(v.map((x) => [x.id, x.start, x.end, x.due])).toEqual([
      ['a', null, null, null], ['b', L(2026, 12, 16, 19, 50), L(2026, 12, 16, 19, 55), null], ['c', null, null, null], ['d', L(2026, 12, 16, 20), null, null], ['e', null, null, null]]);
  });

  const sent = L(2026, 12, 13, 18); // Sunday evening
  it.each([
    // [what the AI said, the message, expected start / end / due]
    ['a time the message never mentions is dropped', { start: L(2026, 12, 15, 10) }, '<@me> 資料に目を通しておいてください', { start: null, end: null, due: null }],
    ['a due date the message never mentions is dropped', { due: '2026-12-15' }, '<@me> 資料に目を通しておいてください', { start: null, end: null, due: null }],
    ['the wrong day from the AI loses to the text', { start: L(2026, 12, 15, 19, 50) }, '<@me> 12/16 19:50から事前チェックです', { start: L(2026, 12, 16, 19, 50), end: null, due: null }],
    ['明日 counts from when it was sent, not from today', { start: null }, '<@me> 明日10時から面談お願いします', { start: L(2026, 12, 14, 10), end: null, due: null }],
    ['金曜までに counts from when it was sent', { due: null }, '<@me> 金曜までにアンケートに回答してください', { start: null, end: null, due: '2026-12-18' }],
    ['a range is kept', {}, '<@me> 12/16 14:00-15:30 面談です', { start: L(2026, 12, 16, 14), end: L(2026, 12, 16, 15, 30), due: null }],
    ['a deadline is not turned into a meeting', { start: L(2026, 12, 18, 17) }, '<@me> 12/18 17時締切で提出してください', { start: null, end: null, due: '2026-12-18' }],
    ['when the text is unreadable but has a date, the AI may keep it', { start: L(2026, 12, 16, 19, 50) }, '<@me> 十二月十六日の午後七時五十分から', { start: L(2026, 12, 16, 19, 50), end: null, due: null }],
  ])('%s', (_n, ai, text, want) => {
    expect(checkTimes({ id: 'x', task: true, ...ai }, text, sent)).toEqual(want);
  });
});

/* ---- the whole sync against a fake Slack, with messages sent days ago ---- */
let srv: Server;
const now = Date.now();
const daysAgo = (d: number, h = 18) => { const x = new Date(now); x.setDate(x.getDate() - d); x.setHours(h, 0, 0, 0); return x.getTime(); };
const msgs = [
  { ts: (daysAgo(2) / 1000).toFixed(6), user: 'UA', text: '<@UME> 明日10時から面談お願いします' },       // "明日" = yesterday, not tomorrow
  { ts: (daysAgo(1) / 1000).toFixed(6), user: 'UA', text: '<@UME> 資料を確認しておいてください' },         // no time at all
  { ts: (daysAgo(0, 8) / 1000).toFixed(6), user: 'UA', text: '<@UME> 明後日の15時から打ち合わせです' },
];
beforeAll(async () => {
  srv = createServer((req, res) => {
    req.on('data', () => {}); req.on('end', () => {
      const m = req.url!.replace('/api/', ''); const send = (d: unknown) => res.end(JSON.stringify(d));
      if (m === 'auth.test') return send({ ok: true, team: 't', user: 'me', user_id: 'UME' });
      if (m === 'users.info') return send({ ok: true, user: { name: 'tanaka' } });
      if (m === 'conversations.history') return send({ ok: true, messages: msgs });
      send({ ok: false, error: 'unknown_method' });
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  setSlackBase(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/`);
});
afterAll(() => srv.close());

describe('Slack sync: tasks land on the right day', () => {
  it('relative words count from when the message was sent; an AI that guesses "today" is overruled', async () => {
    const db = openDb(); const s = new Service(db);
    // A careless AI: every task "starts today at 10:00".
    const today10 = new Date(now); today10.setHours(10, 0, 0, 0);
    const judge: Judge = async (items) => items.map((i) => ({ id: i.id, task: true, title: i.text.slice(0, 60), due: null, start: today10.getTime(), end: null }));
    await syncSlack(db, s, { token: 'xoxp-good' }, { enabled: true, channels: ['C1'] }, now, judge);
    const tasks = s.listTasks();
    const of = (w: string) => tasks.find((t) => t.title.includes(w))!;
    const day = (ms: number | null) => (ms ? new Date(ms).toDateString() : null);
    expect(day(of('面談').scheduled_at)).toBe(new Date(daysAgo(1)).toDateString());   // sent 2 days ago + 明日
    expect(of('資料').scheduled_at).toBeNull();                                         // the AI's made-up time is dropped
    expect(day(of('打ち合わせ').scheduled_at)).toBe(new Date(daysAgo(-2)).toDateString());
    for (const t of tasks) { ok(s.acceptTask(t.id, t.version)); }
    s.autoToday();
    expect(s.getTask(of('資料').id)!.today_on).not.toBe(localDay());
    expect(s.getTask(of('打ち合わせ').id)!.today_on).not.toBe(localDay());
  });
});
function ok<T>(r: { ok: boolean; data?: T; error?: unknown }) { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; }
