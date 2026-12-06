import type { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ClassroomSync, isActionAllowed, type CwItem, type SubmissionState } from '../core/google';
import { CalendarMirror, type ExtEvent } from '../core/calendar';
import type { Service } from '../core/service';

/* ------------------------------------------------------------------ */
/* GasAPI (the user's own Apps Script web app): read-only actions only */
/* ------------------------------------------------------------------ */
export interface GasCred { url: string; key: string }
export class IntegrationError extends Error { constructor(public code: string, message: string) { super(message); } }

/** One POST {apiKey, action, params}. HTTP 200 can still be an error: the JSON `ok` decides. Never logs the key. */
export async function gasCall<T = unknown>(cred: GasCred, action: string, params: Record<string, unknown> = {}, timeoutMs = 25_000): Promise<T> {
  if (!isActionAllowed(action)) throw new IntegrationError('FORBIDDEN_LOCAL', `許可していない操作です: ${action}`);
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

export interface GasPrefs { calendar: boolean; classroom: boolean; gmail: boolean }
export interface ServiceResult { ok: boolean; count?: number; message?: string }
export interface SyncStatus { at: number; calendar?: ServiceResult; classroom?: ServiceResult; gmail?: ServiceResult }

const pad = (n: number) => String(n).padStart(2, '0');
function rfc3339(d: Date) { const o = -d.getTimezoneOffset(); const s = o >= 0 ? '+' : '-'; return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${s}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`; }

export async function gasDiagnose(cred: GasCred): Promise<{ apiVersion?: string; actions: string[]; readOnly?: boolean }> {
  const d = await gasCall<{ apiVersion?: string; actions?: string[]; readOnly?: boolean }>(cred, 'system.info');
  return { apiVersion: d.apiVersion, actions: d.actions ?? [], readOnly: d.readOnly };
}

type GEvent = { id: string; status?: string; summary?: string; recurringEventId?: string; originalStartTime?: { dateTime?: string; date?: string }; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; transparency?: string };
export async function syncCalendar(db: DatabaseSync, cred: GasCred): Promise<ServiceResult> {
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - ((from.getDay() + 6) % 7)); // this Monday
  const to = new Date(from); to.setDate(to.getDate() + 14);
  const items = await listAll<GEvent>(cred, 'calendar.events.list', { timeMin: rfc3339(from), timeMax: rfc3339(to), singleEvents: true, orderBy: 'startTime', pageSize: GAS_MAX_PAGE });
  const mirror = new CalendarMirror(db, 'ws_default', 'int_gcal_gas');
  const events: ExtEvent[] = []; const keep = new Set<string>();
  for (const e of items) {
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
  for (const m of d.items ?? []) {
    const text = [m.subject ?? '(件名なし)', (m.snippet ?? '').slice(0, 200)].filter(Boolean).join('\n');
    const r = svc.ingest({ externalId: `gmail:${m.id}`, text, recipient: 'self' }, 'int_gmail_gas');
    if (r.ok && !r.data.duplicate) n++;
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
