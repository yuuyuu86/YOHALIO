/**
 * Slack (read only). Uses the user's own User OAuth Token (xoxp-…) from a Slack app they created.
 * Only the read methods below can be called; posting, reacting or marking read are not possible from here.
 * The token is passed in by the caller (decrypted from safeStorage) and is never logged or returned to the renderer.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Service } from '../core/service';
import { IntegrationError, type ServiceResult } from './integrations';

export const SLACK_READ_METHODS = new Set(['auth.test', 'conversations.list', 'conversations.history', 'conversations.replies', 'users.info']);
export type SlackCred = { token: string };
export type SlackChannel = { id: string; name: string; isPrivate: boolean; isMember: boolean };
export type SlackPrefs = { enabled: boolean; channels: string[] };

let base = 'https://slack.com/api/';
/** For tests: point the client at a fake server. */
export function setSlackBase(url: string) { base = url; }

const HINT: Record<string, string> = {
  invalid_auth: 'トークンが正しくありません。xoxp- で始まる User OAuth Token を貼ってください',
  not_authed: 'トークンがありません',
  token_revoked: 'トークンが取り消されています。Slackアプリを再インストールして新しいトークンを入れてください',
  account_inactive: 'このトークンのアカウントは無効です',
  missing_scope: 'Slackアプリの権限が足りません(OAuth & Permissions › User Token Scopes に channels:history などを追加して再インストール)',
  not_in_channel: 'このチャンネルに参加していません',
  channel_not_found: 'チャンネルが見つかりません',
  ratelimited: 'Slackの呼び出し回数の上限に達しました。しばらくしてから同期されます',
};

export async function slackCall<T = Record<string, unknown>>(cred: SlackCred, method: string, params: Record<string, string | number | boolean> = {}, timeoutMs = 20_000): Promise<T> {
  if (!SLACK_READ_METHODS.has(method)) throw new IntegrationError('FORBIDDEN_LOCAL', 'YOHALIOはSlackを読み取りだけで使います');
  const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(base + method, { method: 'POST', headers: { Authorization: `Bearer ${cred.token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: ctl.signal });
  } catch { throw new IntegrationError('NETWORK', 'Slackに接続できませんでした'); } finally { clearTimeout(t); }
  if (res.status === 429) throw new IntegrationError('ratelimited', HINT.ratelimited);
  let j: { ok?: boolean; error?: string; needed?: string } & Record<string, unknown>;
  try { j = await res.json() as typeof j; } catch { throw new IntegrationError('NOT_JSON', 'Slackから想定外の応答がありました'); }
  if (!j.ok) {
    const code = j.error ?? 'unknown';
    throw new IntegrationError(code, (HINT[code] ?? `Slackのエラー: ${code}`) + (code === 'missing_scope' && j.needed ? ` 必要: ${j.needed}` : ''));
  }
  return j as T;
}

export async function slackTest(cred: SlackCred): Promise<{ team: string; user: string; userId: string }> {
  if (!/^xox[pb]-/.test(cred.token)) throw new IntegrationError('BAD_TOKEN', 'xoxp- で始まる User OAuth Token を貼ってください');
  const r = await slackCall<{ team: string; user: string; user_id: string }>(cred, 'auth.test');
  return { team: r.team, user: r.user, userId: r.user_id };
}

export async function slackChannels(cred: SlackCred): Promise<SlackChannel[]> {
  const out: SlackChannel[] = []; let cursor = '';
  for (let i = 0; i < 50; i++) { // up to 10,000 channels
    let r: { channels: { id: string; name: string; is_private: boolean; is_member: boolean; is_archived: boolean }[]; response_metadata?: { next_cursor?: string } };
    try { r = await slackCall(cred, 'conversations.list', { types: 'public_channel,private_channel', exclude_archived: true, limit: 200, ...(cursor ? { cursor } : {}) }); }
    catch (e) { // without groups:read, fall back to public channels only
      if (i === 0 && e instanceof IntegrationError && e.code === 'missing_scope') r = await slackCall(cred, 'conversations.list', { types: 'public_channel', exclude_archived: true, limit: 200 });
      else throw e;
    }
    for (const c of r.channels) if (!c.is_archived) out.push({ id: c.id, name: c.name, isPrivate: c.is_private, isMember: c.is_member });
    cursor = r.response_metadata?.next_cursor ?? ''; if (!cursor) break;
  }
  return out.sort((a, b) => Number(b.isMember) - Number(a.isMember) || a.name.localeCompare(b.name));
}

type Msg = { ts: string; user?: string; text?: string; subtype?: string; bot_id?: string; thread_ts?: string; reply_count?: number };
const clean = (s: string, names: Map<string, string>) => s
  .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]+)?>/g, (_, id) => `@${names.get(id) ?? 'someone'}`)
  .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
  .replace(/<!(here|channel|everyone)>/g, '@$1')
  .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2 ($1)').replace(/<(https?:[^>]+)>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

/** Recent messages (last 3 days) from the chosen channels go through the same extractor as mail: requests become Inbox candidates. */
export async function syncSlack(db: DatabaseSync, svc: Service, cred: SlackCred, prefs: SlackPrefs, now = Date.now()): Promise<ServiceResult> {
  if (!db.prepare("SELECT 1 FROM integrations WHERE id='int_slack'").get()) db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_slack','ws_default','slack','self','active','{}')").run();
  const me = await slackTest(cred);
  const names = new Map<string, string>();
  const nameOf = async (id: string) => {
    if (names.has(id)) return names.get(id)!;
    try { const u = await slackCall<{ user: { name: string; real_name?: string; profile?: { display_name?: string } } }>(cred, 'users.info', { user: id }); names.set(id, u.user.profile?.display_name || u.user.real_name || u.user.name); }
    catch { names.set(id, 'someone'); }
    return names.get(id)!;
  };
  let n = 0;
  const oldest = ((now - 3 * 86_400_000) / 1000).toFixed(6);
  for (const ch of prefs.channels.slice(0, 30)) {
    let r: { messages: Msg[] };
    try { r = await slackCall(cred, 'conversations.history', { channel: ch, oldest, limit: 50 }); }
    catch (e) { if (e instanceof IntegrationError && (e.code === 'not_in_channel' || e.code === 'channel_not_found')) continue; throw e; }
    for (const m of [...r.messages].reverse()) {
      if (m.subtype || m.bot_id || !m.text || m.user === me.userId) continue; // skip joins, bots and your own posts
      for (const id of m.text.match(/<@([UW][A-Z0-9]+)/g) ?? []) await nameOf(id.slice(2));
      const who = m.user ? await nameOf(m.user) : 'someone';
      const toMe = m.text.includes(`<@${me.userId}>`);
      const text = clean(m.text, names).slice(0, 2000);
      // Who it is for: a mention of you is for you; a mention of only others is for them; otherwise unknown (goes to 要確認).
      const others = (m.text.match(/<@([UW][A-Z0-9]+)/g) ?? []).some((x) => x.slice(2) !== me.userId);
      const recipient = toMe ? 'self' : others ? 'other' : 'self';
      const res = svc.ingest({ externalId: `slack:${ch}:${m.ts}`, text: `${text}\n— ${who}`, recipient }, 'int_slack');
      if (res.ok && !res.data.duplicate) n++;
    }
  }
  return { ok: true, count: n };
}

/** For 下調べ: the thread a Slack message belongs to (text only). */
export async function slackThread(cred: SlackCred, externalId: string): Promise<string[]> {
  const [, ch, ts] = externalId.split(':'); if (!ch || !ts) return [];
  const r = await slackCall<{ messages: Msg[] }>(cred, 'conversations.replies', { channel: ch, ts, limit: 20 });
  return r.messages.filter((m) => m.text && !m.subtype).map((m) => clean(m.text!, new Map()).slice(0, 300));
}
