import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { clean, parseAiJudge, setSlackBase, slackCall, slackChannels, slackTest, syncSlack, titleOf, type Judge } from '../src/main/slack';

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
      if (m === 'auth.test') return send({ ok: true, team: 'テスト', user: 'me', user_id: 'UME', url: 'https://test-team.slack.com/' });
      if (m === 'conversations.list') {
        if (p.types.includes('private_channel')) return send({ ok: false, error: 'missing_scope', needed: 'groups:read' });
        if (!p.cursor) return send({ ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, is_member: true, is_archived: false }, { id: 'C2', name: 'old', is_private: false, is_member: false, is_archived: true }], response_metadata: { next_cursor: 'n2' } });
        return send({ ok: true, channels: [{ id: 'C3', name: 'random', is_private: false, is_member: true, is_archived: false }], response_metadata: { next_cursor: '' } });
      }
      if (m === 'users.conversations') return send({ ok: true, channels: [{ id: 'G9', name: 'secret-team', is_private: true, is_archived: false }, { id: 'C3', name: 'random', is_private: false, is_archived: false }] });
      if (m === 'users.info') return send({ ok: true, user: { name: p.user === 'UA' ? 'tanaka' : 'x', profile: { display_name: p.user === 'UA' ? '田中' : '' } } });
      if (m === 'conversations.history') return send({ ok: true, messages: [
        { ts: ts(5), user: 'UA', text: '<@UME> 明日までに見積もりを作ってください' },
        { ts: ts(4), user: 'UA', text: '<!channel> :loudspeaker: *お知らせ* 来週ローソンさんが来ます。よろしくお願いします' },
        { ts: ts(3), user: 'UA', text: '<!subteam^S05198USZBQ> 資料を見ておいてください' },
        { ts: ts(2), user: 'UA', text: 'ランチどこ行く？ お願い〜' },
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
    expect(await slackTest(good)).toMatchObject({ team: 'テスト', user: 'me', userId: 'UME' });
    await expect(slackTest({ token: 'xoxp-bad' })).rejects.toMatchObject({ code: 'invalid_auth' });
    await expect(slackTest({ token: 'abc' })).rejects.toMatchObject({ code: 'BAD_TOKEN' });
  });
  it('cannot post, react or mark read even if asked', async () => {
    const before = calls.length;
    for (const m of ['chat.postMessage', 'reactions.add', 'conversations.mark', 'chat.delete']) await expect(slackCall(good, m)).rejects.toMatchObject({ code: 'FORBIDDEN_LOCAL' });
    expect(calls.length).toBe(before);
  });
  it('lists all pages of live channels, also when private channels are not allowed', async () => {
    expect((await slackChannels(good)).map((c) => c.name)).toEqual(['general', 'random', 'secret-team']); // private channel you are in comes from users.conversations
  });
  it('cleans Slack markup into readable text and titles', () => {
    expect(clean('<!subteam^S05198USZBQ> <!subteam^S1|@dev> <!channel> :woman-bowing: *お知らせ* <https://x.test|リンク>', new Map())).toBe('@グループ @dev @channel お知らせ リンク');
    expect(titleOf('@channel\n@田中 見積もりを作ってください。')).toBe('見積もりを作ってください');
  });
  it('AI verdicts are validated: unknown ids and junk ignored', () => {
    const items = [{ id: 'a', channel: 'C', who: 'x', text: 't', direct: true, broadcast: false }];
    expect(parseAiJudge('{"items":[{"id":"a","task":true,"title":"資料を読む","due":"2026-12-09"},{"id":"zz","task":true}]}', items)).toEqual([{ id: 'a', task: true, title: '資料を読む', due: '2026-12-09', start: null, end: null }]);
    expect(parseAiJudge('no', items)).toBeNull();
  });
  it('without AI: only a direct request to you becomes a candidate; announcements, chat, own posts, joins and bots do not', async () => {
    const db = openDb(); const s = new Service(db);
    expect((await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now)).count).toBe(1);
    expect(s.inbox()).toHaveLength(1); // nothing else is stored
    expect(s.listTasks()[0].source_url).toMatch(/^https:\/\/test-team\.slack\.com\/archives\/C1\/p\d+$/); // link back to the original message
    expect(s.listTasks()[0].source_text).toContain('見積もり');
    const t = s.listTasks(); expect(t).toHaveLength(1);
    expect(t[0].title).toContain('見積もり'); expect(t[0].provider).toBe('int_slack');
    expect(s.inbox()[0].content).toContain('— 田中');
    expect((await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now)).count).toBe(0);
  });
  it('with AI: the judge sees only messages addressed to you and decides; its title is used', async () => {
    const db = openDb(); const s = new Service(db); const seen: string[][] = [];
    const judge: Judge = async (items) => { seen.push(items.map((i) => i.text)); return items.map((i) => ({ id: i.id, task: i.text.includes('資料'), title: i.text.includes('資料') ? '資料に目を通す' : undefined, due: null })); };
    expect((await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now, judge)).count).toBe(1);
    expect(seen[0]).toHaveLength(3); // the direct mention, @channel and the group mention; not the chat
    expect(s.listTasks().map((t) => t.title)).toEqual(['資料に目を通す']);
    // judged messages are not judged again
    await syncSlack(db, s, good, { enabled: true, channels: ['C1'] }, now, judge);
    expect(seen).toHaveLength(1);
  });
});
