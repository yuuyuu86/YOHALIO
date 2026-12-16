import type { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ClassroomSync, isActionAllowed, isWriteAllowed, type CwItem, type SubmissionState } from '../core/google';
import { CalendarMirror, type ExtEvent } from '../core/calendar';
import type { Service } from '../core/service';
import { toLine, addrs, guessMe } from '../core/addressee';

/* ------------------------------------------------------------------ */
/* GasAPI (the user's own Apps Script web app): read-only actions only */
/* ------------------------------------------------------------------ */
export interface GasCred { url: string; key: string }
export class IntegrationError extends Error { constructor(public code: string, message: string) { super(message); } }

/** One POST {apiKey, action, params}. HTTP 200 can still be an error: the JSON `ok` decides. Never logs the key. */
export async function gasCall<T = unknown>(cred: GasCred, action: string, params: Record<string, unknown> = {}, timeoutMs = 25_000): Promise<T> {
  if (!isActionAllowed(action) && !isWriteAllowed(action)) throw new IntegrationError('FORBIDDEN_LOCAL', `許可していない操作です: ${action}`);
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(cred.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: cred.key, action, params }), redirect: 'follow', signal: ctl.signal });
    const text = await res.text();
    let j: { ok?: boolean; data?: T; error?: { code?: string; message?: string } };
    try { j = JSON.parse(text); } catch { throw new IntegrationError('NOT_JSON', 'JSON以外が返りました。デプロイの「アクセスできるユーザー」が「全員」か、URLが /exec かを確認してください。'); }
    if (!j.ok) throw new IntegrationError(j.error?.code ?? 'ERROR', gasMessage(j.error?.code, j.error?.message));
    return j.data as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new IntegrationError('TIMEOUT', 'GasAPIから応答がありませんでした');
    if (e instanceof IntegrationError) throw e;
    throw new IntegrationError('NETWORK', 'GasAPIに接続できませんでした(ネットワークを確認してください)');
  } finally { clearTimeout(timer); }
}
function gasMessage(code?: string, msg?: string): string {
  const m: Record<string, string> = {
    UNAUTHORIZED: 'APIキーが無効です。Settingsで入れ直してください', FORBIDDEN: 'このAPIキーではその操作が許可されていません(API_CLIENTS_JSONのactions)',
    UPSTREAM_ACCESS_DENIED: 'Google側でアクセスが拒否されました(認可・学校の制限)', SERVICE_NOT_CONFIGURED: 'GASの高度なサービスが有効になっていません',
    UPSTREAM_RATE_LIMIT: 'Googleの利用上限に達しました。しばらく待ってください',
  };
  return (code && m[code]) || msg || 'GasAPIでエラーが起きました';
}
/** GasAPI accepts pageSize 1–100 (docs/API.md). */
export const GAS_MAX_PAGE = 100;
/** How far ahead Google Calendar is read. */
export const CAL_AHEAD_DAYS = 120;
/** Reads every page; refuses to return a partial list (the caller must not treat a partial read as complete). */
async function listAll<T>(cred: GasCred, action: string, params: Record<string, unknown>, maxPages = 10): Promise<T[]> {
  const out: T[] = []; let pageToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const d = await gasCall<{ items?: T[]; nextPageToken?: string | null }>(cred, action, { ...params, ...(pageToken ? { pageToken } : {}) });
    out.push(...(d.items ?? []));
    if (!d.nextPageToken) return out;
    pageToken = d.nextPageToken;
  }
  throw new IntegrationError('TOO_MANY_PAGES', `${action}: ページが多すぎるため途中で止めました`);
}

export interface GasPrefs { calendar: boolean; classroom: boolean; gmail: boolean; pushPlan?: boolean }
export interface ServiceResult { ok: boolean; count?: number; message?: string }
export interface SyncStatus { at: number; calendar?: ServiceResult; classroom?: ServiceResult; gmail?: ServiceResult; push?: ServiceResult; caps?: { create: boolean; patch: boolean; delete: boolean } }

const pad = (n: number) => String(n).padStart(2, '0');
function rfc3339(d: Date) { const o = -d.getTimezoneOffset(); const s = o >= 0 ? '+' : '-'; return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${s}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`; }

export async function gasDiagnose(cred: GasCred): Promise<{ apiVersion?: string; actions: string[]; readOnly?: boolean; writeActions: string[] }> {
  const d = await gasCall<{ apiVersion?: string; actions?: string[]; readOnly?: boolean; writeActions?: string[] }>(cred, 'system.info');
  return { apiVersion: d.apiVersion, actions: d.actions ?? [], readOnly: d.readOnly, writeActions: d.writeActions ?? [] };
}

type GEvent = { id: string; extendedProperties?: { private?: Record<string, string> }; attendees?: unknown[]; status?: string; summary?: string; recurringEventId?: string; originalStartTime?: { dateTime?: string; date?: string }; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; transparency?: string };
export async function syncCalendar(db: DatabaseSync, cred: GasCred): Promise<ServiceResult> {
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - ((from.getDay() + 6) % 7) - 7); // last Monday: the day view can look back
  const to = new Date(); to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + CAL_AHEAD_DAYS); // ...and about four months ahead (invites for later days match their events)
  const items = await listAll<GEvent>(cred, 'calendar.events.list', { timeMin: rfc3339(from), timeMax: rfc3339(to), singleEvents: true, orderBy: 'startTime', pageSize: GAS_MAX_PAGE }, 30);
  const mirror = new CalendarMirror(db, 'ws_default', 'int_gcal_gas');
  const events: ExtEvent[] = []; const keep = new Set<string>();
  for (const e of items) {
    if (e.extendedProperties?.private?.yohalio) continue; // YOHALIO's own work blocks are not outside appointments
    const instanceKey = e.recurringEventId ? (e.originalStartTime?.dateTime ?? e.originalStartTime?.date ?? '') : '';
    if (e.status === 'cancelled' || e.transparency === 'transparent') { events.push({ calendarId: 'primary', eventId: e.id, instanceKey, deleted: true }); continue; }
    if (e.start?.dateTime && e.end?.dateTime) {
      const s = Date.parse(e.start.dateTime), en = Date.parse(e.end.dateTime);
      if (!(en > s)) continue;
      events.push({ calendarId: 'primary', eventId: e.id, instanceKey, title: e.summary ?? '(タイトルなし)', startAt: s, endAt: en }); keep.add(`${e.id}|${instanceKey}`);
    } else if (e.start?.date && e.end?.date && e.end.date > e.start.date) {
      events.push({ calendarId: 'primary', eventId: e.id, instanceKey, title: e.summary ?? '(タイトルなし)', startDate: e.start.date, endDate: e.end.date });
    }
  }
  mirror.apply(events);
  mirror.pruneWindow(from.getTime(), to.getTime(), keep);
  return { ok: true, count: keep.size };
}

type Course = { id: string; name?: string; courseState?: string };
type CourseWork = { id: string; title?: string; state?: string; alternateLink?: string; dueDate?: { year: number; month: number; day: number }; dueTime?: { hours?: number; minutes?: number }; updateTime?: string };
type Submission = { courseWorkId: string; state?: SubmissionState; late?: boolean };
export async function syncClassroom(db: DatabaseSync, cred: GasCred): Promise<ServiceResult> {
  const courses = await listAll<Course>(cred, 'classroom.courses.list', { courseStates: ['ACTIVE'], pageSize: 50 }, 4);
  const items: CwItem[] = []; const errors: string[] = []; const done: { courseId: string; courseworkId: string }[] = [];
  const weekAgo = Date.now() - 7 * 86_400_000;
  for (const c of courses) {
    try {
      const works = await listAll<CourseWork>(cred, 'classroom.courseWork.list', { courseId: c.id, orderBy: 'dueDate desc', pageSize: GAS_MAX_PAGE }, 3);
      let subs: Submission[] = []; let subFetch: 'ok' | 'failed' = 'ok';
      try { subs = await listAll<Submission>(cred, 'classroom.submissions.list', { courseId: c.id, courseWorkId: '-', pageSize: GAS_MAX_PAGE }, 10); } catch { subFetch = 'failed'; }
      for (const w of works) {
        if (w.state && w.state !== 'PUBLISHED') continue;
        const due = w.dueDate ? Date.UTC(w.dueDate.year, w.dueDate.month - 1, w.dueDate.day, w.dueTime?.hours ?? 23, w.dueTime?.minutes ?? 59) : null;
        if (due !== null && due < weekAgo) continue; // long past
        if (due === null && w.updateTime && Date.parse(w.updateTime) < Date.now() - 30 * 86_400_000) continue; // old, undated
        const sub = subs.find((x) => x.courseWorkId === w.id);
        if (sub?.state === 'TURNED_IN' || sub?.state === 'RETURNED') { done.push({ courseId: c.id, courseworkId: w.id }); continue; } // nothing left to do
        items.push({ courseId: c.id, courseName: c.name, courseworkId: w.id, title: `${w.title ?? '課題'}${c.name ? `(${c.name})` : ''}`, alternateLink: w.alternateLink, dueDate: w.dueDate, dueTime: w.dueTime,
          submission: subFetch === 'failed' ? { fetch: 'failed' } : sub ? { fetch: 'ok', state: sub.state, late: sub.late } : { fetch: 'empty' } });
      }
    } catch { errors.push(c.id); }
  }
  const cs = new ClassroomSync(db, 'ws_default', 'int_classroom_gas', 'gasapi');
  cs.sync({ fetchPage: () => ({ items }) });
  for (const d of done) cs.retire(d.courseId, d.courseworkId);
  return { ok: errors.length === 0, count: items.length, message: errors.length ? `${errors.length}件の授業を取得できませんでした` : undefined };
}

type MailSummary = { id: string; subject?: string; snippet?: string; from?: string };
export async function syncGmail(db: DatabaseSync, svc: Service, cred: GasCred): Promise<ServiceResult> {
  if (!db.prepare("SELECT 1 FROM integrations WHERE id='int_gmail_gas'").get()) db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_gmail_gas','ws_default','gmail','self','active','{}')").run();
  const d = await gasCall<{ items?: MailSummary[] }>(cred, 'gmail.messages.list', { q: 'is:unread newer_than:3d -category:promotions -category:social -category:updates', includeSummary: true, pageSize: 20 });
  let n = 0;
  const seen = db.prepare("SELECT 1 FROM source_items WHERE integration_id='int_gmail_gas' AND external_id=?");
  const tally = readTally(db);
  for (const m of d.items ?? []) {
    // To / CC for new mails only (one read each): whether the user is the one written to.
    let to = '';
    if (!seen.get(`gmail:${m.id}`)) {
      try {
        const full = await gasCall<{ payload?: { headers?: { name: string; value: string }[] } }>(cred, 'gmail.messages.get', { messageId: m.id, format: 'metadata' });
        const h = (k: string) => full.payload?.headers?.find((x) => x.name.toLowerCase() === k)?.value ?? null;
        to = toLine(h('to'), h('cc'));
        for (const a of addrs(h('to'))) tally.counts[a] = (tally.counts[a] ?? 0) + 1;
        tally.mails++;
      } catch { /* without headers the mail is judged as before */ }
    }
    const text = [m.subject ?? '(件名なし)', (m.snippet ?? '').slice(0, 200), to, m.from ? `— ${m.from.replace(/[\r\n]+/g, ' ').slice(0, 120)}` : ''].filter(Boolean).join('\n');
    const r = svc.ingest({ externalId: `gmail:${m.id}`, text, recipient: 'self' }, 'int_gmail_gas');
    if (r.ok && !r.data.duplicate) n++;
  }
  writeTally(db, tally);
  return { ok: true, count: n };
}
/** How often each address appeared in To (to learn the user's own address). Kept in settings, on this Mac. */
type Tally = { counts: Record<string, number>; mails: number };
function readTally(db: DatabaseSync): Tally {
  const r = db.prepare("SELECT value_json v FROM settings WHERE workspace_id='ws_default' AND key='gmail_to_tally'").get() as { v: string } | undefined;
  try { return r ? JSON.parse(r.v) as Tally : { counts: {}, mails: 0 }; } catch { return { counts: {}, mails: 0 }; }
}
function writeTally(db: DatabaseSync, t: Tally) {
  db.prepare("INSERT INTO settings(workspace_id,key,value_json) VALUES('ws_default','gmail_to_tally',?) ON CONFLICT(workspace_id,key) DO UPDATE SET value_json=excluded.value_json").run(JSON.stringify(t));
}
export function gmailMe(db: DatabaseSync): string | null { const t = readTally(db); return guessMe(t.counts, t.mails); }

/* ----------------------------------------------------- */
/* Google Calendar writes (need writeActions on the key)  */
/* ----------------------------------------------------- */
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo';
const when = (ms: number) => ({ dateTime: rfc3339(new Date(ms)), timeZone: tz() });
export async function calendarCaps(cred: GasCred): Promise<{ create: boolean; patch: boolean; delete: boolean }> {
  const w = new Set((await gasDiagnose(cred)).writeActions);
  return { create: w.has('calendar.events.create'), patch: w.has('calendar.events.patch'), delete: w.has('calendar.events.delete') };
}
export async function getEvent(cred: GasCred, eventId: string) { return gasCall<GEvent>(cred, 'calendar.events.get', { eventId }); }
export async function createEvent(cred: GasCred, e: { title: string; startAt: number; endAt: number; description?: string; yohalio?: string }) {
  if (!(e.endAt > e.startAt)) throw new IntegrationError('INVALID', '終了は開始より後にしてください');
  const resource: Record<string, unknown> = { summary: e.title, start: when(e.startAt), end: when(e.endAt) };
  if (e.description) resource.description = e.description;
  if (e.yohalio) { resource.extendedProperties = { private: { yohalio: e.yohalio } }; resource.transparency = 'opaque'; }
  return gasCall<GEvent>(cred, 'calendar.events.create', { resource, sendUpdates: 'none' });
}
export async function patchEvent(cred: GasCred, eventId: string, e: { title?: string; startAt?: number; endAt?: number }, notify: boolean) {
  if (e.startAt !== undefined && e.endAt !== undefined && !(e.endAt > e.startAt)) throw new IntegrationError('INVALID', '終了は開始より後にしてください');
  const resource: Record<string, unknown> = {};
  if (e.title !== undefined) resource.summary = e.title;
  if (e.startAt !== undefined) resource.start = when(e.startAt);
  if (e.endAt !== undefined) resource.end = when(e.endAt);
  return gasCall<GEvent>(cred, 'calendar.events.patch', { eventId, resource, sendUpdates: notify ? 'all' : 'none' });
}
export async function deleteEvent(cred: GasCred, eventId: string, notify: boolean) {
  return gasCall<{ id: string; deleted: boolean }>(cred, 'calendar.events.delete', { eventId, sendUpdates: notify ? 'all' : 'none' });
}

/**
 * Writes today's planned work blocks to Google Calendar as YOHALIO-tagged events, and keeps them in step:
 * moved → patched, no longer planned (done, deleted, unplaced) → deleted. Blocks that already started are left alone,
 * so the calendar is not rewritten every time the plan shifts. Only events YOHALIO created itself are ever touched.
 */
export async function pushPlan(db: DatabaseSync, cred: GasCred, blocks: { taskId: string; title: string; startAt: number; endAt: number }[], now = Date.now()): Promise<ServiceResult> {
  // Blocks can be today's planned work or a task with a set time on a later day. Each mapping remembers its block's day.
  new CalendarMirror(db, 'ws_default', 'int_gcal_gas'); // ensures the integration row exists
  const keyOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const todayKey = keyOf(now);
  const maps = db.prepare("SELECT id, internal_id taskId, external_id eventId, revision FROM external_mappings WHERE integration_id='int_gcal_gas' AND entity_type='plan_block'").all() as { id: string; taskId: string; eventId: string; revision: string }[];
  const rev = (b: { startAt: number; endAt: number }) => `${keyOf(b.startAt)}|${b.startAt}|${b.endAt}`;
  let n = 0;
  for (const m of maps) {
    const [mDay, mStart] = m.revision.split('|'); const started = Number(mStart) <= now;
    const b = blocks.find((x) => x.taskId === m.taskId);
    if (mDay < todayKey || started) {
      if (mDay < todayKey || !b) db.prepare('DELETE FROM external_mappings WHERE id=?').run(m.id); // past blocks stay in the calendar as a record
      continue;
    }
    if (!b) { try { await deleteEvent(cred, m.eventId, false); } catch (e) { if ((e as IntegrationError).code !== 'UPSTREAM_NOT_FOUND') throw e; } db.prepare('DELETE FROM external_mappings WHERE id=?').run(m.id); n++; continue; }
    if (m.revision !== rev(b)) { await patchEvent(cred, m.eventId, { title: `▶ ${b.title}`, startAt: b.startAt, endAt: b.endAt }, false); db.prepare('UPDATE external_mappings SET revision=? WHERE id=?').run(rev(b), m.id); n++; }
  }
  const live = db.prepare("SELECT internal_id taskId FROM external_mappings WHERE integration_id='int_gcal_gas' AND entity_type='plan_block'").all() as { taskId: string }[];
  for (const b of blocks) {
    if (b.startAt <= now || live.some((m) => m.taskId === b.taskId)) continue;
    const ev = await createEvent(cred, { title: `▶ ${b.title}`, startAt: b.startAt, endAt: b.endAt, description: 'YOHALIOが計画した作業時間です。YOHALIOで変更すると自動で更新されます。', yohalio: `task:${b.taskId}` });
    db.prepare("INSERT INTO external_mappings(id,integration_id,entity_type,internal_id,external_id,revision) VALUES(?, 'int_gcal_gas','plan_block',?,?,?)").run(`map_${ev.id}`, b.taskId, ev.id, rev(b));
    n++;
  }
  return { ok: true, count: n };
}

/* ---------------------------------------------------------------------- */
/* Codex CLI: uses the user's own installed Codex and its ChatGPT login.   */
/* YOHALIO never reads or copies Codex credentials.                         */
/* ---------------------------------------------------------------------- */
export function findCodex(): string | null {
  const cands = [join(homedir(), '.npm-global/bin/codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex', join(homedir(), '.local/bin/codex'),
    ...(process.env.PATH ?? '').split(':').map((p) => join(p, 'codex'))];
  return cands.find((p) => p && existsSync(p)) ?? null;
}
const codexEnv = (bin: string) => ({ ...process.env, PATH: [dirname(bin), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', process.env.PATH ?? ''].join(':') });

export function codexStatus(): Promise<{ installed: boolean; loggedIn: boolean; detail: string }> {
  const bin = findCodex();
  if (!bin) return Promise.resolve({ installed: false, loggedIn: false, detail: 'Codex CLI が見つかりません' });
  return new Promise((res) => {
    const p = spawn(bin, ['login', 'status'], { env: codexEnv(bin) }); let out = '';
    const t = setTimeout(() => { p.kill(); res({ installed: true, loggedIn: false, detail: '確認がタイムアウトしました' }); }, 15_000);
    p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { out += b; });
    p.on('close', () => { clearTimeout(t); const ok = /Logged in/i.test(out); res({ installed: true, loggedIn: ok, detail: ok ? out.trim().split('\n')[0] : 'Codexにログインしていません(ターミナルで codex login)' }); });
    p.on('error', () => { clearTimeout(t); res({ installed: false, loggedIn: false, detail: 'Codex CLI を起動できません' }); });
  });
}

let codexBusy = false;
/** Runs one non-interactive Codex turn in an empty read-only sandbox and returns its final message. */
export function codexRun(prompt: string, timeoutMs = 150_000): Promise<string> {
  const bin = findCodex();
  if (!bin) return Promise.reject(new IntegrationError('NO_CODEX', 'Codex CLI が見つかりません'));
  if (codexBusy) return Promise.reject(new IntegrationError('BUSY', '前の質問に回答中です'));
  codexBusy = true;
  const dir = mkdtempSync(join(tmpdir(), 'yohalio-codex-')); const out = join(dir, 'answer.txt');
  return new Promise<string>((resolve, reject) => {
    const p = spawn(bin, ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-rules', '-s', 'read-only', '-C', dir, '-o', out, '-'], { env: codexEnv(bin), cwd: dir });
    let err = '';
    const t = setTimeout(() => { p.kill('SIGTERM'); reject(new IntegrationError('TIMEOUT', 'AIの応答がタイムアウトしました')); }, timeoutMs);
    p.stderr.on('data', (b) => { err += b; if (err.length > 4000) err = err.slice(-4000); });
    p.on('error', () => { clearTimeout(t); reject(new IntegrationError('SPAWN', 'Codex を起動できませんでした')); });
    p.on('close', (code) => {
      clearTimeout(t);
      const text = existsSync(out) ? readFileSync(out, 'utf8').trim() : '';
      if (code === 0 && text) resolve(text);
      else reject(new IntegrationError('CODEX_FAILED', /usage limit|rate limit/i.test(err) ? 'ChatGPTプランの利用上限に達しました' : /login|auth/i.test(err) ? 'Codexのログインが必要です(ターミナルで codex login)' : 'AIから回答を得られませんでした'));
    });
    p.stdin.end(prompt);
  }).finally(() => { codexBusy = false; rmSync(dir, { recursive: true, force: true }); });
}
