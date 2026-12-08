import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { setSlackBase, slackCall, slackChannels, slackTest, syncSlack } from '../src/main/slack';

let srv: Server; const calls: string[] = [];
const now = Date.now(); const ts = (minAgo: number) => ((now - minAgo * 60_000) / 1000).toFixed(6);
beforeAll(async () => {
  srv = createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const m = req.url!.replace('/api/', ''); calls.push(m);
      const p = Object.fromEntries(new URLSearchParams(body));
      const send = (d: unknown) => res.end(JSON.stringify(d));
      if (req.headers.authorization !== 'Bearer xoxp-good') return send({ ok: false, error: 'invalid_auth' });
      if (m === 'auth.test') return send({ ok: true, team: 'テスト', user: 'me', user_id: 'UME' });
      if (m === 'conversations.list') return send({ ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, is_member: true, is_archived: false }, { id: 'C2', name: 'old', is_private: false, is_member: false, is_archived: true }] });
      if (m === 'users.info') return send({ ok: true, user: { name: p.user === 'UA' ? 'tanaka' : 'x', profile: { display_name: p.user === 'UA' ? '田中' : '' } } });
      if (m === 'conversations.history') return send({ ok: true, messages: [
        { ts: ts(5), user: 'UA', text: '<@UME> 明日までに見積もりを作ってください' },
        { ts: ts(6), user: 'UME', text: '自分の投稿は取り込まない' },
        { ts: ts(7), subtype: 'channel_join', user: 'UB', text: 'joined' },
        { ts: ts(8), bot_id: 'B1', text: 'bot から' },
      ] });
      send({ ok: false, error: 'unknown_method' });
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  setSlackBase(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/`);
});
afterAll(() => srv.close());
const good = { token: 'xoxp-good' };

describe('Slack (read only)', () => {
  it('checks the token and explains a bad one', async () => {
    expect(await slackTest(good)).toEqual({ team: 'テスト', user: 'me', userId: 'UME' });
    await expect(slackTest({ token: 'xoxp-bad' })).rejects.toMatchObject({ code: 'invalid_auth' });
    await expect(slackTest({ token: 'abc' })).rejects.toMatchObject({ code: 'BAD_TOKEN' });
  });
  it('cannot post, react or mark read even if asked', async () => {
    const before = calls.length;
    for (const m of ['chat.postMessage', 'reactions.add', 'conversations.mark', 'chat.delete']) await expect(slackCall(good, m)).rejects.toMatchObject({ code: 'FORBIDDEN_LOCAL' });
    expect(calls.length).toBe(before);
  });
  it('lists live channels only', async () => {
    expect((await slackChannels(good)).map((c) => c.name)).toEqual(['general']);
  });
  it('turns a request mentioning you into an Inbox candidate; skips your own posts, joins and bots; no duplicates', async () => {
    const db = openDb(); const s = new Service(db);
    expect((await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now)).count).toBe(1);
    const t = s.listTasks(); expect(t).toHaveLength(1);
    expect(t[0].title).toContain('見積もり'); expect(t[0].provider).toBe('int_slack');
    expect(s.inbox()[0].content).toContain('— 田中');
    expect((await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now)).count).toBe(0);
  });
});
