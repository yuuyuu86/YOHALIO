import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

/** Google Workspace logic. Only the mock adapter is runnable; gasapi stays BLOCKED until gates G9/G10 pass. */
export type Adapter = 'gasapi' | 'official_mcp' | 'official_cli' | 'mock';
export type SubmissionState = 'unknown' | 'NEW' | 'CREATED' | 'TURNED_IN' | 'RETURNED' | 'RECLAIMED_BY_STUDENT';
export type Policy = 'unverified' | 'allowed' | 'blocked';

/** Read-only allowlist. Anything else (submit, turn-in, reclaim, grade, roster, write) is denied. */
export const ALLOWED_ACTIONS = new Set([
  'system.info', 'gmail.messages.list', 'gmail.messages.get', 'gmail.history.list', 'calendar.calendars.list', 'calendar.events.list', 'calendar.events.get', 'calendar.events.sync',
  'classroom.courses.list', 'classroom.courseWork.list', 'classroom.courseWork.get', 'classroom.submissions.list', 'classroom.materials.list', 'classroom.announcements.list',
]);
export const isActionAllowed = (a: string) => ALLOWED_ACTIONS.has(a);
/** Calendar writes, used only for the user's own edits and for YOHALIO's own work blocks. Mail send / Classroom submit stay impossible. */
export const CALENDAR_WRITE_ACTIONS = new Set(['calendar.events.create', 'calendar.events.patch', 'calendar.events.delete']);
export const isWriteAllowed = (a: string) => CALENDAR_WRITE_ACTIONS.has(a);

export function classifyResponse(r: { httpStatus: number; ok: boolean; code?: string }): 'ok' | 'blocked' | 'authorized-resync' | 'error' {
  if (r.code === 'SYNC_TOKEN_EXPIRED') return 'authorized-resync';
  if (r.code === 'FORBIDDEN' || r.code === 'PERMISSION_DENIED' || r.httpStatus === 403) return 'blocked'; // HTTP 200 can still be a business error
  if (!r.ok || r.httpStatus >= 400) return 'error';
  return 'ok';
}

/** Connection gate: reads are allowed only when policy was explicitly verified. Mock is always demo. */
export function connectionAllowed(adapter: Adapter, policy: Policy): { allowed: boolean; reason: string } {
  if (adapter === 'mock') return { allowed: true, reason: 'デモ(合成データ)' };
  if (policy !== 'allowed') return { allowed: false, reason: policy === 'blocked' ? '利用条件が禁止/拒否されています' : '利用条件・本人/管理者許可が未確認です' };
  return { allowed: true, reason: '許可確認済み' };
}

/** Classroom dueDate/dueTime are UTC. Returns the instant plus an Asia/Tokyo display string. */
export function classroomDue(dueDate?: { year: number; month: number; day: number }, dueTime?: { hours?: number; minutes?: number }):
  { kind: 'unknown' } | { kind: 'date_only'; date: string; needsReview: true } | { kind: 'instant'; utcMs: number; tokyo: string } {
  if (!dueDate) return { kind: 'unknown' };
  const pad = (n: number) => String(n).padStart(2, '0');
  if (!dueTime) return { kind: 'date_only', date: `${dueDate.year}-${pad(dueDate.month)}-${pad(dueDate.day)}`, needsReview: true }; // never guess a time
  const utcMs = Date.UTC(dueDate.year, dueDate.month - 1, dueDate.day, dueTime.hours ?? 0, dueTime.minutes ?? 0);
  const j = new Date(utcMs + 9 * 3_600_000);
  const tokyo = `${j.getUTCFullYear()}-${pad(j.getUTCMonth() + 1)}-${pad(j.getUTCDate())}T${pad(j.getUTCHours())}:${pad(j.getUTCMinutes())}:00+09:00`;
  return { kind: 'instant', utcMs, tokyo };
}

export function resolveSubmission(fetch: 'ok' | 'failed' | 'empty' | 'ambiguous', state?: SubmissionState): SubmissionState {
  return fetch === 'ok' && state ? state : 'unknown';
}
/** RETURNED/TURNED_IN are external states shown to the user; never auto-complete the task. */
export const autoCompletesTask = (_s: SubmissionState) => false;

export const nextPageAction = (items: unknown[], nextPageToken?: string) => (nextPageToken ? 'continue' : 'done') as 'continue' | 'done'; // empty page with token still continues
export const canonicalKey = (courseId: string, courseworkId: string) => `classroom:${courseId}:${courseworkId}`; // provider-independent

export interface CwItem { courseId: string; courseName?: string; courseworkId: string; title: string; alternateLink?: string; dueDate?: { year: number; month: number; day: number }; dueTime?: { hours?: number; minutes?: number }; submission: { fetch: 'ok' | 'failed' | 'empty' | 'ambiguous'; state?: SubmissionState; late?: boolean } }
export interface Page { items: CwItem[]; nextPageToken?: string; failed?: boolean }
export interface PageSource { fetchPage(token?: string): Page }

const id = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

export class ClassroomSync {
  constructor(private db: DatabaseSync, private ws = 'ws_default', private integrationId = 'int_gw_mock', adapter: Adapter = 'mock') {
    if (!db.prepare('SELECT 1 FROM integrations WHERE id=?').get(integrationId)) {
      db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES(?,?,'google_classroom',?,?,'{}')").run(integrationId, ws, adapter === 'mock' ? 'synthetic' : 'self', adapter === 'mock' ? 'mock' : 'active');
      // A real adapter is only constructed after the user enabled it in Settings: that is the recorded consent.
      db.prepare("INSERT INTO google_workspace_connections(integration_id,service,adapter,policy_status,read_allowed,retention_allowed,ai_transfer_allowed) VALUES(?,'classroom',?,'allowed',1,1,0)").run(integrationId, adapter);
    }
  }
  /** Fetch ALL pages first; commit only if every page succeeded. Partial = no upsert, no delete, cursor unchanged. */
  sync(src: PageSource): { status: 'ok' | 'partial'; processed: number } {
    const all: CwItem[] = []; let token: string | undefined; let guard = 0;
    do {
      const page = src.fetchPage(token);
      if (page.failed || ++guard > 100) return { status: 'partial', processed: 0 };
      all.push(...page.items);
      token = nextPageAction(page.items, page.nextPageToken) === 'continue' ? page.nextPageToken : undefined;
    } while (token);
    const now = Date.now();
    this.db.exec('BEGIN');
    try {
      let n = 0;
      for (const it of all) {
        this.db.prepare('INSERT INTO classroom_courses(integration_id,course_id,name,last_synced_at) VALUES(?,?,?,?) ON CONFLICT(integration_id,course_id) DO UPDATE SET name=excluded.name,last_synced_at=excluded.last_synced_at')
          .run(this.integrationId, it.courseId, it.courseName ?? null, now);
        const due = classroomDue(it.dueDate, it.dueTime);
        const sub = resolveSubmission(it.submission.fetch, it.submission.state);
        const existing = this.db.prepare('SELECT task_id FROM classroom_coursework WHERE integration_id=? AND course_id=? AND coursework_id=?').get(this.integrationId, it.courseId, it.courseworkId) as { task_id: string | null } | undefined;
        let taskId = existing?.task_id ?? null;
        const dueAt = due.kind === 'instant' ? due.utcMs : null; const dueDate = due.kind === 'date_only' ? due.date : null;
        if (!taskId) {
          taskId = id('task');
          this.db.prepare("INSERT INTO tasks(id,workspace_id,title,status,commitment,execution_type,due_at,due_date,timezone,deadline_certainty,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .run(taskId, this.ws, it.title, 'detected', 'proposed', 'human', dueAt, dueDate, due.kind === 'unknown' ? null : 'Asia/Tokyo', due.kind === 'instant' ? 'confirmed' : 'unknown', 'classroom_sync', now, now);
        } else {
          // Never overwrite a user-pinned deadline: only update tasks whose deadline came from sync.
          const t = this.db.prepare('SELECT created_by,version FROM tasks WHERE id=?').get(taskId) as { created_by: string };
          const pinned = (this.db.prepare("SELECT 1 FROM task_field_evidence WHERE task_id=? AND field_name='deadline' AND origin='user'").get(taskId));
          if (t.created_by === 'classroom_sync' && !pinned) this.db.prepare('UPDATE tasks SET due_at=?, due_date=?, updated_at=? WHERE id=?').run(dueAt, dueDate, now, taskId);
        }
        this.db.prepare(`INSERT INTO classroom_coursework(integration_id,course_id,coursework_id,task_id,title,source_url,due_at,due_date,submission_state,late,submission_checked_at,last_synced_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(integration_id,course_id,coursework_id) DO UPDATE SET title=excluded.title,source_url=excluded.source_url,due_at=excluded.due_at,due_date=excluded.due_date,submission_state=excluded.submission_state,late=excluded.late,submission_checked_at=excluded.submission_checked_at,last_synced_at=excluded.last_synced_at`)
          .run(this.integrationId, it.courseId, it.courseworkId, taskId, it.title, it.alternateLink ?? null, dueAt, dueDate, sub, it.submission.late === undefined ? null : it.submission.late ? 1 : 0, sub === 'unknown' ? null : now, now);
        n++;
      }
      this.db.prepare('INSERT INTO sync_cursors(integration_id,scope_ref,cursor,last_success_at) VALUES(?,?,?,?) ON CONFLICT(integration_id,scope_ref) DO UPDATE SET cursor=excluded.cursor,last_success_at=excluded.last_success_at').run(this.integrationId, 'classroom', 'complete', now);
      this.db.exec('COMMIT');
      return { status: 'ok', processed: n };
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  /** Coursework found to be submitted/returned: drop the row and its candidate task, unless the user already accepted it. */
  retire(courseId: string, courseworkId: string) {
    const r = this.db.prepare('SELECT task_id t FROM classroom_coursework WHERE integration_id=? AND course_id=? AND coursework_id=?').get(this.integrationId, courseId, courseworkId) as { t: string | null } | undefined;
    if (!r) return;
    if (r.t) this.db.prepare("UPDATE tasks SET deleted_at=?, version=version+1 WHERE id=? AND created_by='classroom_sync' AND status='detected' AND deleted_at IS NULL").run(Date.now(), r.t);
    this.db.prepare('DELETE FROM classroom_coursework WHERE integration_id=? AND course_id=? AND coursework_id=?').run(this.integrationId, courseId, courseworkId);
  }
  list() {
    return this.db.prepare('SELECT course_id AS courseId, coursework_id AS courseworkId, task_id AS taskId, title, due_at AS dueAt, due_date AS dueDate, submission_state AS submissionState FROM classroom_coursework ORDER BY due_at IS NULL, due_at').all() as { courseId: string; courseworkId: string; taskId: string | null; title: string; dueAt: number | null; dueDate: string | null; submissionState: SubmissionState }[];
  }
  /** Disconnect: stop, drop derived classroom rows; independent manual tasks (created_by user) stay. Reconnect re-syncs without duplicates. */
  disconnect(): { removed: number } {
    this.db.exec('BEGIN');
    const ids = (this.db.prepare("SELECT task_id AS t FROM classroom_coursework WHERE integration_id=? AND task_id IS NOT NULL").all(this.integrationId) as { t: string }[]).map((r) => r.t);
    for (const t of ids) this.db.prepare("UPDATE tasks SET deleted_at=? WHERE id=? AND created_by='classroom_sync'").run(Date.now(), t);
    this.db.prepare('DELETE FROM classroom_coursework WHERE integration_id=?').run(this.integrationId);
    this.db.prepare('DELETE FROM classroom_courses WHERE integration_id=?').run(this.integrationId);
    this.db.prepare('DELETE FROM sync_cursors WHERE integration_id=?').run(this.integrationId);
    this.db.exec('COMMIT');
    return { removed: ids.length };
  }
}
