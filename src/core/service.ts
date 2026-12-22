import { THRESHOLDS } from './triage';
import { autoPriority, dueMs, levelOf, type Weight } from './priority';
import { Judgments } from './judgments';
/**
 * Steps planned in the past are moved to the next half hour, keeping their order (30 min apart), never after the parent's deadline.
 * A new step should never start out overdue.
 */
export function fitSubtaskDues(dues: (number | null)[], now: number, parentDue: number | null): (number | null)[] {
  const STEP = 30 * 60_000; let next = Math.ceil(now / STEP) * STEP;
  return dues.map((d) => {
    if (d === null || d >= now) { if (d !== null) next = Math.max(next, d + STEP); return d; }
    const v = parentDue !== null && parentDue > now ? Math.min(next, parentDue) : next; next = v + STEP; return v;
  });
}
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { localDay } from './db';
import { parseWhen, type When } from './when';
import { extract, type Extraction, type Recipient } from './extract';
import { schedule, type SchedInput } from './scheduler';
import { checkApproval, digest, type Approval } from './gate';

export const MOCK_NOTICE = 'デモ: モック処理です。外部サービスには接続していません。';
const WS = 'ws_default';
const now = () => Date.now();
const id = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; retryable: boolean } };
const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const err = (code: string, message: string, retryable = false): Result<never> => ({ ok: false, error: { code, message, retryable } });

export interface TaskRow { id: string; title: string; updated_at: number; description: string | null; status: string; commitment: string; deadline_certainty: string; due_date: string | null; due_at: number | null; estimated_minutes: number | null; priority: number | null; version: number; execution_type: string; created_by: string; project_id: string | null; project_name: string | null; project_color: string | null; source_text: string | null; provider: string | null; source_url: string | null; today_on: string | null; parent_id: string | null; prep_status: string | null; prep_note: string | null; scheduled_at: number | null; scheduled_end: number | null; plan_on: string | null;
  triage_auto: string | null; project_by?: string | null; ai_project_reason?: string | null; triage_by: string | null; triage_reason: string | null; triage_kind: string | null; triage_conf: number | null; triage_at: number | null; merged_into: string | null; triage_dup: string | null;
  /** Filled in by the service: the automatic priority and why (used when `priority` is not set by hand). */
  auto_priority: number; priority_reasons: string[]; ai_priority: number | null; ai_reason: string | null;
  /** work / errand / life, judged by AI for the current title (null if not judged). */
  weight: Weight | null;
  /** The user set the kind themselves; the user said the calendar event with a similar name is another thing. */
  weight_by?: string | null; cal_unmatch?: number | null;
  /** The AI suggests this inbox item as a subtask of triage_dup. */ triage_sub?: number | null;
  /** When it came in, and Jev's probabilities (JSON): for grouping what was left for the user. */ arrived_at?: number | null; triage_probs?: string | null }
/** Adds the automatic priority to a row read from the database. */
const withAuto = (t: TaskRow, now: number): TaskRow => { const a = autoPriority(t, now); return { ...t, auto_priority: a.score, priority_reasons: a.reasons }; };
/**
 * A subtask is a step of its parent, so it has the parent's priority (unless the user set one on the subtask itself).
 * Without this, a step with an invented near deadline could rank above everything while its parent is 低.
 */
export function inheritPriority(rows: TaskRow[]): TaskRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.map((r) => {
    const p = r.parent_id ? byId.get(r.parent_id) : undefined;
    if (!p || r.priority !== null) return r;
    const pe = effectivePriority(p);
    return { ...r, ai_priority: null, ai_reason: null, auto_priority: pe, priority_reasons: [`親タスク「${p.title.slice(0, 20)}」と同じ`] };
  });
}
/** The priority used for ordering and planning: the user's if set, else the automatic one. */
export const effectivePriority = (t: Pick<TaskRow, 'priority' | 'auto_priority' | 'ai_priority'>) => t.priority ?? t.ai_priority ?? t.auto_priority ?? 50;
const TASK_SELECT = `SELECT t.id,t.title,t.description,t.status,t.updated_at,t.commitment,t.deadline_certainty,t.due_date,t.due_at,t.estimated_minutes,t.priority,t.version,t.execution_type,t.created_by,t.project_id,t.today_on,t.parent_id,t.prep_status,t.prep_note,t.scheduled_at,t.scheduled_end,t.plan_on,t.triage_auto,t.triage_by,t.triage_reason,t.triage_kind,t.triage_conf,t.triage_at,t.merged_into,t.project_by,t.ai_project_reason,t.triage_dup,CASE WHEN t.ai_weight_title=t.title THEN t.ai_weight END AS weight,t.weight_by,t.cal_unmatch,t.triage_sub,t.created_at AS arrived_at,(SELECT j.probs FROM ai_judgments j WHERE j.task_id=t.id AND j.decision='triage') AS triage_probs,CASE WHEN t.ai_on=strftime('%Y-%m-%d','now','localtime') THEN t.ai_priority END AS ai_priority,CASE WHEN t.ai_on=strftime('%Y-%m-%d','now','localtime') THEN t.ai_reason END AS ai_reason,
  p.name AS project_name, p.color AS project_color,
  (SELECT s.content FROM task_sources ts JOIN source_items s ON s.id=ts.source_id WHERE ts.task_id=t.id LIMIT 1) AS source_text,
  (SELECT s.integration_id FROM task_sources ts JOIN source_items s ON s.id=ts.source_id WHERE ts.task_id=t.id LIMIT 1) AS provider,
  (SELECT s.source_url FROM task_sources ts JOIN source_items s ON s.id=ts.source_id WHERE ts.task_id=t.id LIMIT 1) AS source_url
  FROM tasks t LEFT JOIN projects p ON p.id=t.project_id`;
/** Muted, non-purple project colors. */
export const PROJECT_COLORS = ['#2563EB', '#1F7A4D', '#D97706', '#0E7490', '#B91C1C', '#4B5563'];
type UndoOne = { op: 'soft_delete'; taskId: string } | { op: 'restore'; taskId: string } | { op: 'set_state'; taskId: string; status: string; commitment?: string } | { op: 'set_project'; taskId: string; projectId: string | null } | { op: 'set_today'; taskId: string; todayOn: string | null } | { op: 'set_parent'; taskId: string; parentId: string | null };
type UndoAction = UndoOne | { op: 'many'; actions: UndoOne[] };
interface UndoEntry { id: string; label: string; action: UndoAction; at: number }
export interface RunRow { id: string; task_id: string | null; task_title: string | null; status: string; instruction: string | null; result_summary: string | null; created_at: number; finished_at: number | null }

export class Service {
  /** artifactDir: where run artifacts are written (main passes userData/runs). Without it, artifacts are kept in memory (tests). */
  private memArtifacts = new Map<string, string>();
  /** AI judgements and the user's corrections (agreement and training data). */
  readonly judgments: Judgments;
  constructor(private db: DatabaseSync, private artifactDir?: string) {
    this.judgments = new Judgments(db);
    if (!db.prepare('SELECT 1 FROM workspaces WHERE id=?').get(WS)) {
      db.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(WS, 'Personal', now());
      db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_mock',?,'mock','synthetic','mock','{}')").run(WS);
    }
  }

  audit(action: string, target: string, result: string, summary: string, op?: string) {
    this.db.prepare('INSERT INTO audit_logs(id,workspace_id,actor,action,target_ref,operation_id,result,safe_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id('aud'), WS, 'system', action, target, op ?? null, result, summary, now());
  }

  /** Vertical slice step 1-3: synthetic request -> structured -> source-linked task candidate. Idempotent per externalId. */
  /** `judged`: an upstream judge (Slack: AI or rules) already decided this is a request for the user; use its title/due. */
  ingest(input: { externalId: string; text: string; recipient: Recipient; sourceUrl?: string; /** when the message was sent: relative words (明日) count from here */ sentAt?: number; judged?: { title: string; dueDate: string | null; reason: string; startAt?: number | null; endAt?: number | null } }, integrationId = 'int_mock'): Result<{ duplicate: boolean; extraction: Extraction; taskId: string | null }> {
    if (!input.text.trim()) return err('VALIDATION', '本文が空です');
    const dup = this.db.prepare('SELECT id FROM source_items WHERE integration_id=? AND external_id=?').get(integrationId, input.externalId) as { id: string } | undefined;
    const base = extract(input.text, input.recipient);
    const ex: Extraction = input.judged ? { ...base, label: 'candidate', commitment: 'proposed', title: input.judged.title.slice(0, 80), reason: input.judged.reason,
      deadline: input.judged.dueDate ? { kind: 'date', date: input.judged.dueDate, certainty: 'inferred' } : base.deadline } : base;
    if (dup) return ok({ duplicate: true, extraction: ex, taskId: null });
    const sid = id('src');
    const t = now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare("INSERT INTO source_items(id,integration_id,external_id,source_type,author_ref,content,content_hash,occurred_at,synced_at,processing_status,source_url) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(sid, integrationId, input.externalId, integrationId === 'int_mock' ? 'synthetic_message' : integrationId === 'int_slack' ? 'slack_message' : 'gmail_message', integrationId === 'int_mock' ? 'synthetic' : integrationId === 'int_slack' ? 'slack' : 'gmail', input.text, digest(input.text), t, t, ex.label === 'ignore' ? 'ignored' : 'processed', input.sourceUrl ?? null);
      let taskId: string | null = null;
      if (ex.label === 'candidate') {
        taskId = id('task');
        const dueDate = ex.deadline.kind === 'date' ? ex.deadline.date : null;
        this.db.prepare("INSERT INTO tasks(id,workspace_id,title,status,commitment,execution_type,due_date,timezone,deadline_certainty,estimated_minutes,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(taskId, WS, ex.title, 'detected', 'proposed', 'human', dueDate, dueDate ? 'Asia/Tokyo' : null, dueDate ? 'inferred' : 'unknown', 60, 'mock_extractor', t, t);
        this.db.prepare('INSERT INTO task_sources(task_id,source_id) VALUES(?,?)').run(taskId, sid);
        this.applyWhen(taskId, input.judged?.startAt ? { kind: 'at', startAt: input.judged.startAt, endAt: input.judged.endAt ?? null } : parseWhen(input.text, new Date(input.sentAt ?? Date.now())), !!input.judged?.dueDate);
        this.db.prepare("INSERT INTO task_field_evidence(id,task_id,field_name,source_id,origin,certainty,value_json) VALUES(?,?,?,?,?,?,?)")
          .run(id('ev'), taskId, 'commitment', sid, 'inference', 'inferred', JSON.stringify(ex.commitment));
      }
      this.db.exec('COMMIT');
      this.audit('ingest', sid, 'ok', `${ex.label}: ${ex.reason}`);
      return ok({ duplicate: false, extraction: ex, taskId });
    } catch (e) {
      this.db.exec('ROLLBACK');
      return err('INTERNAL', '取り込みに失敗しました');
    }
  }

  listTasks(): TaskRow[] {
    const now = Date.now();
    return inheritPriority((this.db.prepare(`${TASK_SELECT} WHERE t.deleted_at IS NULL ORDER BY COALESCE(t.sort_order, 0), t.created_at, t.id`).all() as unknown as TaskRow[]).map((t) => withAuto(t, now)));
  }
  getTask(taskId: string): TaskRow | undefined {
    const t = this.db.prepare(`${TASK_SELECT} WHERE t.id=? AND t.deleted_at IS NULL`).get(taskId) as unknown as TaskRow | undefined;
    if (!t) return undefined;
    const p = t.parent_id ? this.db.prepare(`${TASK_SELECT} WHERE t.id=? AND t.deleted_at IS NULL`).get(t.parent_id) as unknown as TaskRow | undefined : undefined;
    return inheritPriority([withAuto(t, Date.now()), ...(p ? [withAuto(p, Date.now())] : [])])[0];
  }
  inbox(): { sourceId: string; content: string; status: string; syncedAt: number; taskId: string | null; taskStatus: string | null; integrationId: string }[] {
    return this.db.prepare(`SELECT s.id AS sourceId, s.content, s.processing_status AS status, s.source_type AS sourceType, s.integration_id AS integrationId, s.synced_at AS syncedAt, ts.task_id AS taskId, t.status AS taskStatus
      FROM source_items s LEFT JOIN task_sources ts ON ts.source_id=s.id LEFT JOIN tasks t ON t.id=ts.task_id
      WHERE s.integration_id IN ('int_mock','int_gmail_gas','int_slack') AND s.deleted_at IS NULL ORDER BY s.synced_at DESC, s.rowid DESC LIMIT 200`).all() as never;
  }

  /** The user explicitly accepts a candidate; AI never marks acceptance by itself. Optimistic locking via version. */
  acceptTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    this.noteAgreement(taskId, 'accept', expectedVersion);
    const r = this.db.prepare("UPDATE tasks SET commitment='accepted', status='ready', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL AND status IN ('detected','triaged')").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', 'タスクに追加できる状態ではないか、他の操作で更新されています。再読み込みしてください', true);
    this.nameReply(taskId);
    this.audit('accept_task', taskId, 'ok', 'user accepted');
    return ok(this.getTask(taskId)!);
  }

  /** A mail whose task is the reply becomes 「返信: 件名」 (once). */
  private nameReply(taskId: string): void {
    this.db.prepare("UPDATE tasks SET title='返信: ' || title WHERE id=? AND triage_reply=1 AND title NOT LIKE '返信:%' AND title NOT LIKE 'Re:%返信%'").run(taskId);
  }
  /** The user takes the AI's suggestion to make an inbox item a subtask of an existing task. */
  acceptAsSubtask(taskId: string, expectedVersion: number, parentId: string): Result<TaskRow> {
    const p = this.getTask(parentId);
    if (!p || p.parent_id || ['completed', 'cancelled'].includes(p.status)) return err('CONFLICT', '親にするタスクが見つからないか、もう終わっています', true);
    const a = this.acceptTask(taskId, expectedVersion); if (!a.ok) return a;
    const r = this.setParent(taskId, a.data.version, parentId); if (!r.ok) return r;
    this.judgments.correct(taskId, 'dup', parentId); // the AI's link to that task was right
    return r;
  }
  /** The user declines a candidate: it leaves the Inbox but stays auditable. */
  declineTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    this.noteAgreement(taskId, 'decline', expectedVersion);
    const r = this.db.prepare("UPDATE tasks SET commitment='declined', status='cancelled', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL AND status IN ('detected','triaged')").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '見送れる状態ではないか、他の操作で更新されています', true);
    this.pushUndo('見送り', { op: 'set_state', taskId, status: 'detected', commitment: 'proposed' });
    this.audit('decline_task', taskId, 'ok', 'user declined');
    return ok(this.getTask(taskId)!);
  }

  /** Clear a group of inbox items in one go. One undo brings them all back. A wholesale sweep says nothing about each item, so it is not learned from. */
  declineMany(ids: string[]): Result<{ declined: number }> {
    const before = this.readUndo(); const actions: UndoOne[] = [];
    this.bulk = true;
    try { for (const x of new Set(ids)) { const t = this.getTask(x); if (t?.status === 'detected' && this.declineTask(x, t.version).ok) actions.push({ op: 'set_state', taskId: x, status: 'detected', commitment: 'proposed' }); } }
    finally { this.bulk = false; this.writeUndo(before); }
    if (actions.length) this.pushUndo(`${actions.length}件の見送り`, { op: 'many', actions });
    return ok({ declined: actions.length });
  }

  /* ---------------- inbox triage ---------------- */
  /** Candidates not judged yet, with what is needed to judge them. */
  triageQueue(limit = 48): { id: string; title: string; text: string; integrationId: string | null; externalId: string | null; version: number }[] {
    return this.db.prepare(`SELECT t.id, t.title, t.version, s.content AS text, s.integration_id AS integrationId, s.external_id AS externalId
      FROM tasks t LEFT JOIN task_sources ts ON ts.task_id=t.id LEFT JOIN source_items s ON s.id=ts.source_id
      WHERE t.deleted_at IS NULL AND t.status='detected' AND t.triage_at IS NULL GROUP BY t.id ORDER BY t.created_at LIMIT ?`).all(limit).map((r) => ({ ...(r as object), text: (r as { text: string | null }).text ?? '' })) as never;
  }
  /** Record a judgement and act on it. accept / decline / merge are done by the app and can be undone from the Inbox. */
  applyTriage(taskId: string, d: { action: 'accept' | 'decline' | 'merge' | 'keep'; by: string; reason: string; confidence: number; kind: string; dupOf?: string | null; reply?: boolean; sub?: boolean }): Result<TaskRow> {
    const t = this.getTask(taskId);
    if (!t || t.status !== 'detected') return err('CONFLICT', '仕分けできる状態ではありません', true);
    const at = now();
    this.db.exec('BEGIN');
    try {
      const meta = this.db.prepare('UPDATE tasks SET triage_by=?, triage_reason=?, triage_kind=?, triage_conf=?, triage_at=?, updated_at=? WHERE id=?');
      meta.run(d.by, d.reason.slice(0, 60), d.kind, d.confidence, at, at, taskId);
      this.db.prepare('UPDATE tasks SET triage_dup=?, triage_reply=?, triage_sub=? WHERE id=?').run(d.dupOf ?? null, d.reply ? 1 : null, d.sub && d.dupOf ? 1 : null, taskId);
      if (d.action === 'accept') { this.db.prepare("UPDATE tasks SET commitment='accepted', status='ready', triage_auto='accepted', version=version+1 WHERE id=?").run(taskId); this.nameReply(taskId); }
      else if (d.action === 'decline') this.db.prepare("UPDATE tasks SET commitment='declined', status='cancelled', triage_auto='declined', version=version+1 WHERE id=?").run(taskId);
      else if (d.action === 'merge') {
        const target = d.dupOf ? this.getTask(d.dupOf) : undefined;
        if (!target || target.id === taskId) throw new Error('no target');
        this.db.prepare('INSERT OR IGNORE INTO task_sources(task_id,source_id) SELECT ?, source_id FROM task_sources WHERE task_id=?').run(target.id, taskId);
        this.db.prepare("UPDATE tasks SET commitment='declined', status='cancelled', triage_auto='merged', merged_into=?, version=version+1 WHERE id=?").run(target.id, taskId);
      }
      this.db.exec('COMMIT');
    } catch { this.db.exec('ROLLBACK'); return err('INTERNAL', '仕分けに失敗しました'); }
    this.audit('triage', taskId, 'ok', `${d.action} by ${d.by}: ${d.reason}`.slice(0, 120));
    return ok(this.getTask(taskId)!);
  }
  /** Put an automatically handled item back in the Inbox (it is not judged again). */
  undoTriage(taskId: string): Result<TaskRow> {
    const t = this.getTask(taskId);
    if (!t || !t.triage_auto || t.triage_auto === 'confirmed') return err('CONFLICT', '元に戻せる状態ではありません', true);
    if (t.triage_auto === 'accepted' && t.status !== 'ready') return err('CONFLICT', 'もう手を付けたタスクです。タスク画面から見送ってください', true);
    this.noteAgreement(taskId, 'undo');
    this.db.exec('BEGIN');
    try {
      if (t.merged_into) this.db.prepare('DELETE FROM task_sources WHERE task_id=? AND source_id IN (SELECT source_id FROM task_sources WHERE task_id=?)').run(t.merged_into, taskId);
      this.db.prepare("UPDATE tasks SET status='detected', commitment='proposed', triage_auto=NULL, triage_by='user', merged_into=NULL, today_on=NULL, version=version+1, updated_at=? WHERE id=?").run(now(), taskId);
      this.db.exec('COMMIT');
    } catch { this.db.exec('ROLLBACK'); return err('INTERNAL', '元に戻せませんでした'); }
    this.audit('triage_undo', taskId, 'ok', 'user put it back in the inbox');
    return ok(this.getTask(taskId)!);
  }
  /** Candidates the judge was sure about but left for the user (suggest-only mode): what one click would do. */
  triageSuggested(): TaskRow[] {
    return (this.db.prepare(`${TASK_SELECT} WHERE t.deleted_at IS NULL AND t.status='detected' AND t.triage_at IS NOT NULL AND COALESCE(t.triage_by,'') <> 'user'
      AND ((t.triage_dup IS NOT NULL AND t.triage_kind='task' AND t.triage_conf >= ?) OR (t.triage_dup IS NULL AND t.triage_kind='task' AND t.triage_conf >= ?) OR (t.triage_dup IS NULL AND t.triage_kind='not' AND t.triage_conf >= ?))`).all(THRESHOLDS.merge, THRESHOLDS.accept, THRESHOLDS.decline) as unknown as TaskRow[]).map((t) => withAuto(t, Date.now()));
  }
  /** The user takes the judge's suggestions in one go. These are the user's own decisions (not marked as automatic). */
  applySuggested(ids: string[]): Result<{ accepted: number; declined: number; merged: number }> {
    const want = new Set(ids); const n = { accepted: 0, declined: 0, merged: 0 };
    this.bulk = true; // taking the AI's suggestions wholesale says nothing about whether it was right
    try {
    for (const t of this.triageSuggested()) {
      if (!want.has(t.id)) continue;
      const dup = t.triage_dup ? this.getTask(t.triage_dup) : undefined;
      if (dup && !['cancelled'].includes(dup.status)) { const r = this.applyTriage(t.id, { action: 'merge', by: 'user', reason: t.triage_reason ?? '', confidence: t.triage_conf ?? 1, kind: t.triage_kind ?? 'task', dupOf: dup.id }); if (r.ok) { this.confirmTriage(t.id); n.merged++; } }
      else if (t.triage_kind === 'task') { if (this.acceptTask(t.id, t.version).ok) n.accepted++; }
      else if (t.triage_kind === 'not') { if (this.declineTask(t.id, t.version).ok) n.declined++; }
    }
    } finally { this.bulk = false; }
    return ok(n);
  }
  /** The user checked an automatically added task: it is theirs now (AI may run it). */
  confirmTriage(taskId: string): Result<TaskRow> {
    this.noteAgreement(taskId, 'confirm');
    const r = this.db.prepare("UPDATE tasks SET triage_auto='confirmed', version=version+1, updated_at=? WHERE id=? AND triage_auto IN ('accepted','declined','merged')").run(now(), taskId);
    if (r.changes === 0) return err('CONFLICT', '確認できる状態ではありません', true);
    return ok(this.getTask(taskId)!);
  }
  private bulk = false;
  /** Record whether the user's own decision matched the AI's verdict on this item. Only items the AI itself judged count. */
  private noteAgreement(taskId: string, action: 'accept' | 'decline' | 'undo' | 'confirm', expectedVersion?: number): void {
    if (this.bulk) return;
    this.noteCorrection(taskId, action, expectedVersion);
    const t = this.getTask(taskId);
    if (!t || !t.triage_at || !t.triage_kind || !['ai', 'dup'].includes(t.triage_by ?? '')) return;
    if (expectedVersion !== undefined && (t.version !== expectedVersion || !['detected', 'triaged'].includes(t.status))) return;
    let agree: number | null = null;
    if (t.triage_kind !== 'unsure') {
      if (action === 'undo') agree = 0; else if (action === 'confirm') agree = 1;
      else agree = (t.triage_kind === 'task') === (action === 'accept') ? 1 : 0;
    }
    this.db.prepare('INSERT OR REPLACE INTO triage_agreement(task_id, ai_kind, ai_conf, user_action, agree, at) VALUES (?,?,?,?,?,?)').run(taskId, t.triage_kind, t.triage_conf, action, agree, now());
  }
  /** The same decision in the general record: whether it is a task (and, from Slack, whether it was a request), and whether it was the same as a task already there. */
  private noteCorrection(taskId: string, action: 'accept' | 'decline' | 'undo' | 'confirm', expectedVersion?: number): void {
    const t = this.getTask(taskId);
    if (!t) return;
    if (expectedVersion !== undefined && (t.version !== expectedVersion || !['detected', 'triaged'].includes(t.status))) return;
    let task: boolean | null = action === 'accept' ? true : action === 'decline' ? false : null;
    if (action === 'confirm') task = t.triage_auto === 'accepted' || t.triage_auto === 'merged';
    if (action === 'undo') task = t.triage_auto === 'declined'; // it put back what the app did: the opposite was right (a later decision overwrites this)
    if (task !== null) { this.judgments.correct(taskId, 'triage', task ? 'task' : 'not'); this.judgments.correct(taskId, 'slack', task ? 'task' : 'not'); }
    const dup = this.judgments.get(taskId, 'dup');
    if (dup) {
      if (action === 'confirm' && t.triage_auto === 'merged') this.judgments.correct(taskId, 'dup', dup.aiValue);
      else if (action === 'accept' || (action === 'undo' && t.triage_auto === 'merged')) this.judgments.correct(taskId, 'dup', 'none'); // kept as a task of its own
    }
  }
  /** The user sets what kind of task it is (the AI does not judge it again for this title). */
  setTaskWeight(taskId: string, weight: Weight): Result<TaskRow> {
    const r = this.db.prepare("UPDATE tasks SET ai_weight=?, ai_weight_title=title, weight_by='user', version=version+1, updated_at=? WHERE id=? AND deleted_at IS NULL").run(weight, now(), taskId);
    if (!r.changes) return err('NOT_FOUND', 'タスクがありません');
    this.judgments.correct(taskId, 'weight', weight);
    return ok(this.getTask(taskId)!);
  }
  /** The user says the calendar event with the same name is a different thing (or, with false, that it is the same after all). */
  setCalUnmatch(taskId: string, different: boolean): Result<TaskRow> {
    const r = this.db.prepare('UPDATE tasks SET cal_unmatch=?, version=version+1, updated_at=? WHERE id=? AND deleted_at IS NULL').run(different ? 1 : null, now(), taskId);
    if (!r.changes) return err('NOT_FOUND', 'タスクがありません');
    this.judgments.correct(taskId, 'calendar', different ? 'different' : 'same');
    return ok(this.getTask(taskId)!);
  }
  /** Jev's answer on a task whose time matches an event with another name: the event's start when it is the same thing, else null. */
  setCalSame(taskId: string, scheduledAt: number, eventStart: number | null, j?: { conf: number; probs?: Record<string, number> }): void {
    this.db.prepare('UPDATE tasks SET cal_same=?, cal_checked=? WHERE id=?').run(eventStart, scheduledAt, taskId);
    if (j) this.judgments.record({ taskId, decision: 'calendar', aiValue: eventStart !== null ? 'same' : 'different', conf: j.conf, engine: 'jev', probs: j.probs ?? null });
  }
  calSame(): Map<string, number> { return new Map((this.db.prepare('SELECT id, cal_same FROM tasks WHERE cal_same IS NOT NULL AND deleted_at IS NULL').all() as { id: string; cal_same: number }[]).map((r) => [r.id, r.cal_same])); }
  /** Tasks with a set time not yet asked about (or asked for another time). */
  calUnchecked(): Set<string> { return new Set((this.db.prepare('SELECT id FROM tasks WHERE scheduled_at IS NOT NULL AND (cal_checked IS NULL OR cal_checked <> scheduled_at) AND deleted_at IS NULL').all() as { id: string }[]).map((r) => r.id)); }
  /** A name match found by the rules, for the record (once per task, unless the answer changes). */
  noteCalMatch(taskId: string): void {
    const cur = this.judgments.get(taskId, 'calendar');
    if (!cur || cur.aiValue !== 'same') this.judgments.record({ taskId, decision: 'calendar', aiValue: 'same', conf: null, engine: 'rule' });
  }
  /** Tasks the user said are not the same as a calendar event with a similar name. */
  calUnmatched(): Set<string> { return new Set((this.db.prepare('SELECT id FROM tasks WHERE cal_unmatch=1 AND deleted_at IS NULL').all() as { id: string }[]).map((r) => r.id)); }
  /** How the AI did against the user's last decisions. declineSure: verdicts sure enough that the AI would decline them by itself. */
  triageAgreement(limit = 50): { n: number; agree: number; missed: number; declineSure: { n: number; agree: number }; unsure: number } {
    const rows = this.db.prepare('SELECT ai_kind, ai_conf, user_action, agree FROM triage_agreement ORDER BY at DESC, rowid DESC LIMIT ?').all(limit) as { ai_kind: string; ai_conf: number | null; user_action: string; agree: number | null }[];
    const judged = rows.filter((r) => r.agree !== null);
    const sure = judged.filter((r) => r.ai_kind === 'not' && (r.ai_conf ?? 0) >= THRESHOLDS.decline);
    return {
      n: judged.length, agree: judged.filter((r) => r.agree === 1).length,
      missed: judged.filter((r) => r.ai_kind === 'not' && r.agree === 0).length, // the AI said "not a task" but it was one
      declineSure: { n: sure.length, agree: sure.filter((r) => r.agree === 1).length },
      unsure: rows.length - judged.length,
    };
  }
  /** What the app handled by itself recently (newest first), for the Inbox. */
  autoTriaged(days = 7): TaskRow[] {
    const since = now() - days * 86_400_000;
    return (this.db.prepare(`${TASK_SELECT} WHERE t.deleted_at IS NULL AND t.triage_auto IN ('accepted','declined','merged') AND t.triage_at >= ? ORDER BY t.triage_at DESC LIMIT 100`).all(since) as unknown as TaskRow[]).map((t) => withAuto(t, Date.now()));
  }
  /** The user's own decisions on inbox items (newest first): examples for the AI and the source of sender suggestions. */
  triageHistory(limit = 200): { title: string; text: string; integrationId: string | null; externalId: string | null; decision: 'accept' | 'decline' }[] {
    return this.db.prepare(`SELECT t.title, COALESCE(s.content,'') AS text, s.integration_id AS integrationId, s.external_id AS externalId,
      CASE WHEN t.commitment='declined' THEN 'decline' ELSE 'accept' END AS decision
      FROM tasks t JOIN task_sources ts ON ts.task_id=t.id JOIN source_items s ON s.id=ts.source_id
      WHERE t.deleted_at IS NULL AND t.created_by='mock_extractor' AND (t.triage_auto IS NULL OR t.triage_auto='confirmed') AND t.merged_into IS NULL
        AND (t.commitment='declined' OR t.commitment='accepted') AND s.integration_id IN ('int_slack','int_gmail_gas','int_mock')
      GROUP BY t.id ORDER BY t.updated_at DESC LIMIT ?`).all(limit) as never;
  }
  /**
   * Practice: past mail and Slack messages the user has not decided on (auto-handled, or never made an inbox item), oldest first.
   * Keyed by the task id when there is one, else 'src:<source id>'. The answer is only recorded: nothing in the inbox or task list changes.
   */
  practiceQueue(limit = 1): { key: string; text: string; integrationId: string; externalId: string; at: number }[] {
    return this.db.prepare(`SELECT COALESCE(ts.task_id, 'src:' || s.id) AS key, COALESCE(s.content,'') AS text, s.integration_id AS integrationId, s.external_id AS externalId, COALESCE(s.occurred_at, s.synced_at) AS at
      FROM source_items s LEFT JOIN task_sources ts ON ts.source_id=s.id LEFT JOIN tasks t ON t.id=ts.task_id
      WHERE s.deleted_at IS NULL AND s.integration_id IN ('int_gmail_gas','int_slack') AND COALESCE(s.content,'') <> ''
        AND NOT EXISTS (SELECT 1 FROM ai_judgments j WHERE j.task_id=COALESCE(ts.task_id, 'src:' || s.id) AND j.decision='triage' AND j.user_value IS NOT NULL)
        AND (t.id IS NULL OR t.triage_by IS NULL OR t.triage_by <> 'user')
        AND NOT (t.id IS NOT NULL AND t.commitment IN ('accepted','declined') AND (t.triage_auto IS NULL OR t.triage_auto='confirmed'))
      GROUP BY s.id ORDER BY RANDOM() LIMIT ?`).all(limit) as never;
  }
  /** Messages the user answered in practice (not inbox decisions), with their text: judged again when the way of asking changes. */
  practiced(): { key: string; text: string; integrationId: string; externalId: string; at: number }[] {
    return this.db.prepare(`SELECT j.task_id AS key, COALESCE(s.content,'') AS text, s.integration_id AS integrationId, s.external_id AS externalId, COALESCE(s.occurred_at, s.synced_at) AS at
      FROM ai_judgments j LEFT JOIN task_sources ts ON ts.task_id=j.task_id JOIN source_items s ON s.id = COALESCE(ts.source_id, CASE WHEN j.task_id LIKE 'src:%' THEN substr(j.task_id, 5) END)
      WHERE j.decision='triage' AND j.user_value IN ('task','not') AND j.task_id NOT IN (SELECT t.id FROM tasks t WHERE t.commitment IN ('accepted','declined') AND (t.triage_auto IS NULL OR t.triage_auto='confirmed'))
      GROUP BY j.task_id`).all() as never;
  }
  practiceLeft(): number {
    return (this.db.prepare(`SELECT COUNT(DISTINCT s.id) AS n FROM source_items s LEFT JOIN task_sources ts ON ts.source_id=s.id LEFT JOIN tasks t ON t.id=ts.task_id
      WHERE s.deleted_at IS NULL AND s.integration_id IN ('int_gmail_gas','int_slack') AND COALESCE(s.content,'') <> ''
        AND NOT EXISTS (SELECT 1 FROM ai_judgments j WHERE j.task_id=COALESCE(ts.task_id, 'src:' || s.id) AND j.decision='triage' AND j.user_value IS NOT NULL)
        AND (t.id IS NULL OR t.triage_by IS NULL OR t.triage_by <> 'user')
        AND NOT (t.id IS NOT NULL AND t.commitment IN ('accepted','declined') AND (t.triage_auto IS NULL OR t.triage_auto='confirmed'))`).get() as { n: number }).n;
  }
  /** Inbox items the user decided themselves that the AI has not been recorded on yet (for learning from past decisions). */
  decidedInbox(limit = 300, all = false): { id: string; title: string; text: string; integrationId: string | null; externalId: string | null; createdAt: number; decision: 'task' | 'not'; projectId: string | null; projectBy: string | null }[] {
    return this.db.prepare(`SELECT t.id, t.title, COALESCE(s.content,'') AS text, s.integration_id AS integrationId, s.external_id AS externalId, t.created_at AS createdAt,
      CASE WHEN t.commitment='declined' THEN 'not' ELSE 'task' END AS decision, t.project_id AS projectId, t.project_by AS projectBy
      FROM tasks t JOIN task_sources ts ON ts.task_id=t.id JOIN source_items s ON s.id=ts.source_id
      WHERE t.deleted_at IS NULL AND t.created_by='mock_extractor' AND (t.triage_auto IS NULL OR t.triage_auto='confirmed') AND t.merged_into IS NULL
        AND (t.commitment='declined' OR t.commitment='accepted') AND s.integration_id IN ('int_slack','int_gmail_gas','int_mock')
        AND (? OR NOT EXISTS (SELECT 1 FROM ai_judgments j WHERE j.task_id=t.id AND j.decision='triage'))
      GROUP BY t.id ORDER BY t.created_at LIMIT ?`).all(all ? 1 : 0, limit) as never;
  }
  triageRules(): { key: string; label: string; action: 'accept' | 'decline' | 'ask'; created_at: number }[] {
    return this.db.prepare('SELECT key, label, action, created_at FROM triage_rules ORDER BY created_at DESC').all() as never;
  }
  /** 'ask' records "do not suggest this again" without a rule. */
  setTriageRule(key: string, label: string, action: 'accept' | 'decline' | 'ask' | null): Result<{ key: string }> {
    if (action === null) this.db.prepare('DELETE FROM triage_rules WHERE key=?').run(key);
    else this.db.prepare('INSERT INTO triage_rules(key,label,action,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET action=excluded.action, label=excluded.label').run(key, label.slice(0, 120), action, now());
    this.audit('triage_rule', key, 'ok', String(action));
    return ok({ key });
  }

  completeTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    const prev = this.getTask(taskId);
    const r = this.db.prepare("UPDATE tasks SET status='completed', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL AND status NOT IN ('completed','cancelled','detected')").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '完了できる状態ではないか、他の操作で更新されています', true);
    this.pushUndo('完了', { op: 'set_state', taskId, status: prev!.status });
    this.audit('complete_task', taskId, 'ok', 'user completed');
    return ok(this.getTask(taskId)!);
  }

  /** Today's plan: fixed/protected time is never moved. Returns unplaced reasons. */
  plan(input: SchedInput) { return schedule(input); }

  /** Step 5: mock executor produces an artifact in review state. Needs an accepted task. No external side effect. */
  delegate(taskId: string, instruction: string, generated?: { content: string; provider: string }): Result<{ runId: string; status: string; artifact: { name: string; content: string }; notice: string }> {
    const task = this.getTask(taskId);
    if (!task) return err('NOT_FOUND', 'タスクがありません');
    if (!(task.commitment === 'accepted' || task.commitment === 'not_required') || ['detected', 'triaged', 'completed', 'cancelled'].includes(task.status)) return err('PERMISSION_DENIED', 'まだタスクに追加していない・完了済みのタスクはAIに実行させません');
    if (task.triage_auto === 'accepted') return err('PERMISSION_DENIED', '自動で追加したタスクです。受信箱の「自動で仕分けた」で確認してから、AIに任せてください');
    const runId = id('run');
    const t = now();
    const content = generated?.content ?? `# ${task.title}\n\n${MOCK_NOTICE}\n\n指示: ${instruction}\n\n- 下書きの構成案(モック生成)\n- 確認が必要な事項は Inbox に集約`;
    const provider = generated?.provider ?? 'mock';
    this.db.exec('BEGIN');
    try {
      this.db.prepare("INSERT INTO agent_runs(id,workspace_id,task_id,agent_type,provider,model,status,instruction,result_summary,started_at,finished_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(runId, WS, taskId, 'executor', provider, provider, 'review', instruction, provider === 'mock' ? 'モック成果物を生成' : 'AIが下書きを作成', t, t, t);
      this.db.prepare('INSERT INTO artifacts(id,run_id,name,relative_path,mime_type,sha256,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(id('art'), runId, 'draft.md', `runs/${runId}/draft.md`, 'text/markdown', digest(content), t);
      this.writeArtifact(runId, content);
      this.db.exec('COMMIT');
    } catch {
      this.db.exec('ROLLBACK');
      return err('INTERNAL', '成果物の作成に失敗しました');
    }
    this.audit('delegate', runId, 'ok', 'mock run -> review');
    return ok({ runId, status: 'review', artifact: { name: 'draft.md', content }, notice: provider === 'mock' ? MOCK_NOTICE : 'AI(Codex)が作成した下書きです。内容を確認してください。' });
  }

  /** Side effects (send/publish) require an approval bound to the payload digest; consumed once. */
  requestApproval(runId: string, tool: string, payload: unknown): Result<{ approvalId: string; payloadDigest: string }> {
    const aid = id('apr');
    this.db.prepare("INSERT INTO approvals(id,workspace_id,run_id,operation_id,tool,payload_digest,status,requested_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(aid, WS, runId, id('op'), tool, digest(payload), 'pending', now(), now() + 15 * 60_000);
    return ok({ approvalId: aid, payloadDigest: digest(payload) });
  }
  decideApproval(approvalId: string, payloadDigest: string, decision: 'approve' | 'reject'): Result<{ status: string }> {
    const row = this.db.prepare('SELECT payload_digest, status, expires_at FROM approvals WHERE id=?').get(approvalId) as { payload_digest: string; status: string; expires_at: number } | undefined;
    if (!row) return err('NOT_FOUND', '承認要求がありません');
    if (row.status === 'pending' && row.expires_at <= now()) { this.db.prepare("UPDATE approvals SET status='expired' WHERE id=?").run(approvalId); return err('CONFLICT', '承認の期限が切れました。もう一度依頼してください'); }
    if (row.payload_digest !== payloadDigest) return err('PERMISSION_DENIED', '表示内容と承認対象が一致しません');
    if (row.status !== 'pending') return err('CONFLICT', `既に ${row.status} です`);
    const status = decision === 'approve' ? 'granted' : 'rejected';
    this.db.prepare('UPDATE approvals SET status=?, decided_at=? WHERE id=?').run(status, now(), approvalId);
    this.audit('decide_approval', approvalId, status, decision);
    return ok({ status });
  }
  /** Execute a side-effecting tool. In this PoC the tool is a mock that only records. */
  executeSideEffect(approvalId: string | undefined, tool: string, payload: unknown): Result<{ executed: true; notice: string }> {
    const row = approvalId ? (this.db.prepare('SELECT id,operation_id AS operationId,tool,payload_digest AS payloadDigest,status,expires_at AS expiresAt FROM approvals WHERE id=?').get(approvalId) as Approval | undefined) : undefined;
    const d = checkApproval(row, tool, payload, now());
    if (!d.allowed) { this.audit('side_effect', tool, 'denied', d.reason); return err(d.code, d.reason); }
    const c = this.db.prepare("UPDATE approvals SET status='consumed', consumed_at=? WHERE id=? AND status='granted'").run(now(), approvalId!);
    if (c.changes === 0) { this.audit('side_effect', tool, 'denied', 'already consumed'); return err('APPROVAL_REQUIRED', '承認は使用済みです'); }
    this.audit('side_effect', tool, 'ok', 'mock executed');
    return ok({ executed: true, notice: MOCK_NOTICE });
  }

  // ---- runs / artifacts ----
  private writeArtifact(runId: string, content: string) {
    if (!/^run_[a-f0-9-]+$/.test(runId)) throw new Error('bad run id');
    if (!this.artifactDir) { this.memArtifacts.set(runId, content); return; }
    const dir = join(this.artifactDir, runId); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'draft.md'), content, { mode: 0o600 });
  }
  readArtifact(runId: string): string | null {
    if (!/^run_[a-f0-9-]+$/.test(runId)) return null;
    if (!this.artifactDir) return this.memArtifacts.get(runId) ?? null;
    const p = join(this.artifactDir, runId, 'draft.md');
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  }
  listRuns(): RunRow[] {
    return this.db.prepare(`SELECT r.id, r.task_id, t.title AS task_title, r.status, r.instruction, r.result_summary, r.created_at, r.finished_at
      FROM agent_runs r LEFT JOIN tasks t ON t.id=r.task_id WHERE r.agent_type='executor' ORDER BY r.created_at DESC, r.rowid DESC LIMIT 50`).all() as unknown as RunRow[];
  }
  /** The user reviewed the artifact: review -> completed (or failed if rejected). */
  reviewRun(runId: string, decision: 'accept' | 'reject'): Result<{ status: string }> {
    const status = decision === 'accept' ? 'completed' : 'cancelled';
    const r = this.db.prepare("UPDATE agent_runs SET status=?, finished_at=? WHERE id=? AND status='review'").run(status, now(), runId);
    if (r.changes === 0) return err('CONFLICT', '確認待ちの実行ではありません');
    this.audit('review_run', runId, status, decision);
    return ok({ status });
  }

  auditLog(): { action: string; result: string; summary: string }[] {
    return this.db.prepare('SELECT action,result,safe_summary AS summary FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT 100').all() as never;
  }

  // ---- Phase 1: Core CRUD ----
  /** Undo history is stored as data in SQLite (settings table), so it survives restarts. Max 50 entries. */
  private readUndo(): UndoEntry[] {
    const r = this.db.prepare("SELECT value_json v FROM settings WHERE workspace_id=? AND key='undo_stack'").get(WS) as { v: string } | undefined;
    try { return r ? (JSON.parse(r.v) as UndoEntry[]) : []; } catch { return []; }
  }
  private writeUndo(list: UndoEntry[]) {
    this.db.prepare("INSERT INTO settings(workspace_id,key,value_json) VALUES(?,'undo_stack',?) ON CONFLICT(workspace_id,key) DO UPDATE SET value_json=excluded.value_json, version=version+1").run(WS, JSON.stringify(list.slice(-50)));
  }
  private pushUndo(label: string, action: UndoAction): string {
    const u = { id: id('undo'), label, action, at: now() };
    this.writeUndo([...this.readUndo(), u]);
    return u.id;
  }
  undoLabel(): string | null { const l = this.readUndo(); return l.length ? l[l.length - 1].label : null; }
  undo(): Result<{ label: string }> {
    const list = this.readUndo(); const u = list.pop();
    if (!u) return err('NOT_FOUND', '元に戻す操作がありません');
    for (const a of u.action.op === 'many' ? u.action.actions : [u.action]) this.applyUndo(a);
    this.writeUndo(list);
    this.audit('undo', u.id, 'ok', u.label);
    return ok({ label: u.label });
  }
  private applyUndo(a: UndoOne): void {
    if (a.op === 'soft_delete') this.db.prepare('UPDATE tasks SET deleted_at=?, version=version+1 WHERE id=?').run(now(), a.taskId);
    else if (a.op === 'restore') this.db.prepare('UPDATE tasks SET deleted_at=NULL, version=version+1 WHERE id=?').run(a.taskId);
    else if (a.op === 'set_state') this.db.prepare('UPDATE tasks SET status=?, commitment=COALESCE(?,commitment), version=version+1, updated_at=? WHERE id=?').run(a.status, a.commitment ?? null, now(), a.taskId);
    else if (a.op === 'set_today') this.db.prepare('UPDATE tasks SET today_on=?, version=version+1, updated_at=? WHERE id=?').run(a.todayOn, now(), a.taskId);
    else if (a.op === 'set_parent') this.db.prepare('UPDATE tasks SET parent_id=?, version=version+1, updated_at=? WHERE id=?').run(a.parentId, now(), a.taskId);
    else if (a.op === 'set_project') this.db.prepare('UPDATE tasks SET project_id=?, version=version+1, updated_at=? WHERE id=?').run(a.projectId, now(), a.taskId);
  }

  /** Move a task to another project (or none). Undoable. */
  setTaskProject(taskId: string, expectedVersion: number, projectId: string | null): Result<TaskRow> {
    const cur = this.getTask(taskId);
    if (!cur) return err('NOT_FOUND', 'タスクがありません');
    if (projectId && !this.db.prepare("SELECT 1 FROM projects WHERE id=? AND status<>'archived'").get(projectId)) return err('NOT_FOUND', 'プロジェクトがありません');
    const r = this.db.prepare("UPDATE tasks SET project_id=?, project_by='user', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL").run(projectId, now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.pushUndo('プロジェクトの変更', { op: 'set_project', taskId, projectId: cur.project_id });
    this.judgments.correct(taskId, 'project', projectId ?? 'none');
    this.audit('set_task_project', taskId, 'ok', projectId ? 'moved' : 'cleared');
    return ok(this.getTask(taskId)!);
  }

  /** Store what kind of task each is (judged by AI). Tied to the title: renaming asks again. */
  setAiWeights(vs: { id: string; weight: Weight; conf?: number; probs?: Record<string, number> }[], engine: 'jev' | 'codex' = 'codex') {
    const st = this.db.prepare("UPDATE tasks SET ai_weight=?, ai_weight_title=title WHERE id=? AND deleted_at IS NULL AND COALESCE(weight_by,'') <> 'user'");
    for (const v of vs) if (st.run(v.weight, v.id).changes) this.judgments.record({ taskId: v.id, decision: 'weight', aiValue: v.weight, conf: v.conf ?? null, engine, probs: v.probs ?? null });
  }
  /** Store priorities judged by AI. They count for the day they were judged only (deadlines move on), and never override a priority set by hand. */
  setAiPriorities(vs: { id: string; score: number; reason: string; conf?: number; probs?: Record<string, number> }[], engine: 'jev' | 'codex' = 'codex') {
    const st = this.db.prepare('UPDATE tasks SET ai_priority=?, ai_reason=?, ai_on=? WHERE id=? AND deleted_at IS NULL');
    const day = localDay();
    for (const v of vs) if (st.run(v.score, v.reason, day, v.id).changes) this.judgments.record({ taskId: v.id, decision: 'priority', aiValue: levelOf(v.score), conf: v.conf ?? null, engine, probs: v.probs ?? null });
    if (vs.length) this.audit('ai_priority', 'tasks', 'ok', String(vs.length));
  }
  /** Nest a task under another (one level only) or take it out (parentId null). Undoable. */
  setParent(taskId: string, expectedVersion: number, parentId: string | null): Result<TaskRow> {
    const cur = this.getTask(taskId);
    if (!cur) return err('NOT_FOUND', 'タスクがありません');
    if (parentId) {
      if (parentId === taskId) return err('VALIDATION', '自分の下には入れられません');
      const p = this.getTask(parentId);
      if (!p) return err('NOT_FOUND', '親のタスクがありません');
      if (p.parent_id) return err('VALIDATION', 'サブタスクの下にはさらに入れられません');
      if (this.db.prepare('SELECT 1 FROM tasks WHERE parent_id=? AND deleted_at IS NULL').get(taskId)) return err('VALIDATION', 'サブタスクを持つタスクは入れ子にできません');
    }
    const r = this.db.prepare('UPDATE tasks SET parent_id=?, version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL').run(parentId, now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.pushUndo(parentId ? '入れ子にする' : '入れ子を外す', { op: 'set_parent', taskId, parentId: cur.parent_id });
    this.audit('set_parent', taskId, 'ok', parentId ? 'nested' : 'unnested');
    return ok(this.getTask(taskId)!);
  }

  /** Where a task came from (for 下調べ): the first linked source item. */
  sourceOf(taskId: string): { integrationId: string; externalId: string; content: string } | undefined {
    return this.db.prepare('SELECT s.integration_id AS integrationId, s.external_id AS externalId, s.content FROM task_sources ts JOIN source_items s ON s.id=ts.source_id WHERE ts.task_id=? LIMIT 1').get(taskId) as never;
  }
  setPrep(taskId: string, status: 'running' | 'done' | 'failed', note: string | null) {
    this.db.prepare('UPDATE tasks SET prep_status=?, prep_note=?, updated_at=? WHERE id=?').run(status, note, now(), taskId);
  }
  /** Replace the subtasks a previous 下調べ made (those not done yet) with new ones. Subtasks are ordinary tasks with parent_id. */
  replaceSubtasks(parentId: string, items: { title: string; minutes: number; dueAt: number | null }[]): TaskRow[] {
    const parent = this.getTask(parentId); if (!parent) return [];
    const t = now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare("UPDATE tasks SET deleted_at=?, version=version+1 WHERE parent_id=? AND created_by='prep' AND status NOT IN ('completed','in_progress') AND deleted_at IS NULL").run(t, parentId);
      const ins = this.db.prepare("INSERT INTO tasks(id,workspace_id,project_id,title,status,commitment,execution_type,estimated_minutes,due_at,deadline_certainty,created_by,created_at,updated_at,parent_id,sort_order) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
      const dues = fitSubtaskDues(items.map((it) => it.dueAt), t, dueMs(parent));
      items.forEach((it, i) => ins.run(id('task'), WS, parent.project_id, it.title, 'ready', 'not_required', 'human', it.minutes, dues[i], dues[i] ? 'inferred' : 'unknown', 'prep', t, t, parentId, i + 1));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.audit('prep_subtasks', parentId, 'ok', `${items.length} subtasks`);
    return this.listTasks().filter((x) => x.parent_id === parentId);
  }

  /** Store what was read from the text: a set time, a deadline, or a day to do it. Never overwrites what the user set. */
  applyWhen(taskId: string, w: When | null, keepDue: boolean) {
    if (!w) return;
    if (w.kind === 'at') this.db.prepare('UPDATE tasks SET scheduled_at=COALESCE(scheduled_at,?), scheduled_end=COALESCE(scheduled_end,?) WHERE id=?').run(w.startAt, w.endAt, taskId);
    else if (w.kind === 'on') this.db.prepare('UPDATE tasks SET plan_on=COALESCE(plan_on,?) WHERE id=?').run(w.date, taskId);
    else if (!keepDue) this.db.prepare("UPDATE tasks SET due_date=COALESCE(due_date,?), due_at=COALESCE(due_at,?), timezone=COALESCE(timezone,'Asia/Tokyo'), deadline_certainty=CASE WHEN deadline_certainty='confirmed' THEN 'confirmed' ELSE 'inferred' END WHERE id=?").run(w.date, w.dueAt, taskId);
  }
  /** Tasks whose day has come go into 今日やる by themselves: a set time today, a day to do it, or a deadline today/past. Not if the user took it off today. */
  autoToday(day = localDay()) {
    const d0 = new Date(`${day}T00:00:00`).getTime(); const d1 = d0 + 86_400_000;
    return this.db.prepare(`UPDATE tasks SET today_on=?, version=version+1 WHERE deleted_at IS NULL AND (today_on IS NULL OR today_on<>?) AND (today_skip IS NULL OR today_skip<>?)
      AND commitment IN ('accepted','not_required') AND status NOT IN ('completed','cancelled','detected','triaged')
      AND ((scheduled_at>=? AND scheduled_at<?) OR plan_on<=? OR due_date<=? OR (due_at IS NOT NULL AND due_at<?))`).run(day, day, day, d0, d1, day, day, d1).changes;
  }
  /** Earlier tasks: read dates from their text once (relative words are read against when the task was made). */
  backfillWhen() {
    const rows = this.db.prepare(`SELECT t.id, t.title, t.created_at, t.due_date, (SELECT s.content FROM task_sources ts JOIN source_items s ON s.id=ts.source_id WHERE ts.task_id=t.id LIMIT 1) AS src
      FROM tasks t WHERE t.deleted_at IS NULL AND t.status NOT IN ('completed','cancelled') AND t.scheduled_at IS NULL AND t.plan_on IS NULL`).all() as { id: string; title: string; created_at: number; due_date: string | null; src: string | null }[];
    for (const r of rows) this.applyWhen(r.id, parseWhen(r.src ?? r.title, new Date(r.created_at)), !!r.due_date);
  }
  /** The user sets or clears the calendar time of a task. */
  setSchedule(taskId: string, expectedVersion: number, startAt: number | null, endAt: number | null): Result<TaskRow> {
    if (startAt !== null && endAt !== null && endAt <= startAt) return err('VALIDATION', '終了は開始より後にしてください');
    const r = this.db.prepare('UPDATE tasks SET scheduled_at=?, scheduled_end=?, version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL').run(startAt, endAt, now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.audit('set_schedule', taskId, 'ok', startAt ? 'set' : 'cleared');
    return ok(this.getTask(taskId)!);
  }

  /** 「今日やる」: put an active task on today's plan, or take it off. Undoable. */
  setToday(taskId: string, expectedVersion: number, on: boolean): Result<TaskRow> {
    const cur = this.getTask(taskId);
    if (!cur) return err('NOT_FOUND', 'タスクがありません');
    if (on && (!(cur.commitment === 'accepted' || cur.commitment === 'not_required') || ['completed', 'cancelled', 'detected', 'triaged'].includes(cur.status))) return err('VALIDATION', 'このタスクは今日の予定に入れられません');
    const r = this.db.prepare('UPDATE tasks SET today_on=?, today_skip=?, version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL').run(on ? localDay() : null, on ? null : localDay(), now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.pushUndo(on ? '今日やる' : '今日から外す', { op: 'set_today', taskId, todayOn: cur.today_on });
    this.audit('set_today', taskId, 'ok', on ? 'on' : 'off');
    return ok(this.getTask(taskId)!);
  }

  /** Project auto-sort ---------------------------------------------------------------- */
  courseNames(): string[] { return (this.db.prepare('SELECT name FROM classroom_courses WHERE name IS NOT NULL').all() as { name: string }[]).map((r) => r.name); }
  /** Open top-level tasks in no project that nobody placed (or took out) and that were not sorted yet. */
  projectQueue(limit = 80): { id: string; title: string; text: string; integrationId: string | null }[] {
    return this.db.prepare(`SELECT t.id, t.title, s.content AS text, s.integration_id AS integrationId
      FROM tasks t LEFT JOIN task_sources ts ON ts.task_id=t.id LEFT JOIN source_items s ON s.id=ts.source_id
      WHERE t.deleted_at IS NULL AND t.parent_id IS NULL AND t.project_id IS NULL AND t.project_by IS NULL AND t.project_sorted_at IS NULL
        AND t.status NOT IN ('detected','completed','cancelled','archived') AND t.commitment<>'declined'
      GROUP BY t.id ORDER BY t.created_at LIMIT ?`).all(limit).map((r) => ({ ...(r as object), text: (r as { text: string | null }).text ?? '' })) as never;
  }
  /** The app puts a task (and its subtasks) into a project. Only a task still in none and never placed by the user. */
  autoProject(taskId: string, projectId: string, by: 'rule' | 'ai', reason: string): boolean {
    const t = now();
    const r = this.db.prepare('UPDATE tasks SET project_id=?, project_by=?, ai_project_reason=?, project_sorted_at=?, version=version+1, updated_at=? WHERE id=? AND project_id IS NULL AND project_by IS NULL AND deleted_at IS NULL').run(projectId, by, reason, t, t, taskId);
    if (!r.changes) return false;
    this.db.prepare('UPDATE tasks SET project_id=?, version=version+1, updated_at=? WHERE parent_id=? AND project_id IS NULL AND deleted_at IS NULL').run(projectId, t, taskId);
    this.audit('auto_project', taskId, 'ok', `${by}: ${reason}`.slice(0, 120));
    return true;
  }
  /** Judged, not moved: keep what the AI thought (a possible new project) for proposals. */
  markProjectSorted(taskId: string, newName: string | null, conf: number, reason: string): void {
    this.db.prepare('UPDATE tasks SET project_sorted_at=?, ai_project_new=?, ai_project_conf=?, ai_project_reason=? WHERE id=?').run(now(), newName, conf, reason, taskId);
  }
  /** Unsorted open tasks that the AI thought belong to a thing with no project yet. */
  projectNewRows(): { id: string; newName: string | null; conf: number }[] {
    return this.db.prepare(`SELECT id, ai_project_new AS newName, COALESCE(ai_project_conf,0) AS conf FROM tasks WHERE deleted_at IS NULL AND parent_id IS NULL AND project_id IS NULL AND project_by IS NULL
      AND ai_project_new IS NOT NULL AND status NOT IN ('detected','completed','cancelled','archived')`).all() as never;
  }
  /** The project with this name, made if missing. */
  ensureProject(name: string, same: (a: string, b: string) => boolean): Result<{ id: string; name: string }> {
    const p = (this.db.prepare("SELECT id, name FROM projects WHERE status<>'archived'").all() as { id: string; name: string }[]).find((q) => same(q.name, name));
    return p ? ok(p) : this.createProject(name);
  }

  createProject(name: string): Result<{ id: string; name: string }> {
    const n = name.trim();
    if (!n || n.length > 100) return err('VALIDATION', 'プロジェクト名は1〜100文字です');
    const pid = id('prj'); const t = now();
    const count = (this.db.prepare('SELECT COUNT(*) c FROM projects').get() as { c: number }).c;
    this.db.prepare('INSERT INTO projects(id,workspace_id,name,color,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(pid, WS, n, PROJECT_COLORS[count % PROJECT_COLORS.length], t, t);
    this.audit('create_project', pid, 'ok', n);
    return ok({ id: pid, name: n });
  }
  /** Progress is the ratio of completed tasks, shown as such (not a time estimate). */
  listProjects(): { id: string; name: string; status: string; color: string | null; total: number; completed: number; remainingMinutes: number; candidates: number }[] {
    return this.db.prepare(`SELECT p.id, p.name, p.status, p.color,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.deleted_at IS NULL AND t.status NOT IN ('cancelled')) AS total,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.deleted_at IS NULL AND t.status='completed') AS completed,
      (SELECT COALESCE(SUM(COALESCE(t.estimated_minutes,0)),0) FROM tasks t WHERE t.project_id=p.id AND t.deleted_at IS NULL AND t.status NOT IN ('completed','cancelled','detected')) AS remainingMinutes,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.deleted_at IS NULL AND t.status='detected') AS candidates
      FROM projects p WHERE p.status<>'archived' ORDER BY p.created_at, p.rowid`).all() as never;
  }
  createTask(input: { title: string; projectId?: string; estimatedMinutes?: number; today?: boolean; parentId?: string }): Result<TaskRow> {
    const title = input.title.trim();
    const parent = input.parentId ? this.getTask(input.parentId) : undefined;
    if (input.parentId && (!parent || parent.parent_id)) return err('VALIDATION', 'そのタスクの下には追加できません');
    if (!title || title.length > 200) return err('VALIDATION', 'タイトルは1〜200文字です');
    if (input.estimatedMinutes !== undefined && (!Number.isInteger(input.estimatedMinutes) || input.estimatedMinutes <= 0 || input.estimatedMinutes > 1440)) return err('VALIDATION', '所要時間は1〜1440分の整数です');
    if (input.projectId && !this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(input.projectId)) return err('NOT_FOUND', 'プロジェクトがありません');
    const tid = id('task'); const t = now();
    this.db.prepare("INSERT INTO tasks(id,workspace_id,project_id,title,status,commitment,execution_type,estimated_minutes,created_by,created_at,updated_at,today_on) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(tid, WS, input.projectId ?? null, title, 'ready', 'not_required', 'human', input.estimatedMinutes ?? null, 'user', t, t, input.today ? localDay() : null);
    if (parent) this.db.prepare('UPDATE tasks SET parent_id=?, project_id=COALESCE(project_id,?) WHERE id=?').run(parent.id, parent.project_id, tid);
    this.applyWhen(tid, parseWhen(title), false);
    this.pushUndo(`作成: ${title}`, { op: 'soft_delete', taskId: tid });
    this.audit('create_task', tid, 'ok', 'manual');
    return ok(this.getTask(tid)!);
  }
  updateTask(taskId: string, expectedVersion: number, patch: { title?: string; estimatedMinutes?: number | null; priority?: number | null; dueDate?: string | null }): Result<TaskRow> {
    if (patch.title !== undefined && !patch.title.trim()) return err('VALIDATION', 'タイトルが空です');
    if (patch.priority != null && (patch.priority < 0 || patch.priority > 100)) return err('VALIDATION', '優先度は0〜100です');
    if (patch.dueDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(patch.dueDate)) return err('VALIDATION', '日付形式が不正です');
    const cur = this.db.prepare('SELECT title,estimated_minutes,priority,due_date,deadline_certainty FROM tasks WHERE id=? AND deleted_at IS NULL').get(taskId) as Record<string, unknown> | undefined;
    if (!cur) return err('NOT_FOUND', 'タスクがありません');
    const r = this.db.prepare(`UPDATE tasks SET title=?, estimated_minutes=?, priority=?, due_date=?, timezone=?, deadline_certainty=?, version=version+1, updated_at=? WHERE id=? AND version=?`)
      .run(patch.title?.trim() ?? cur.title as string, patch.estimatedMinutes === undefined ? cur.estimated_minutes as number | null : patch.estimatedMinutes,
        patch.priority === undefined ? cur.priority as number | null : patch.priority,
        patch.dueDate === undefined ? cur.due_date as string | null : patch.dueDate, patch.dueDate ? 'Asia/Tokyo' : null,
        patch.dueDate === undefined ? cur.deadline_certainty as string : patch.dueDate ? 'confirmed' : 'unknown', now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    if (patch.priority != null) this.judgments.correct(taskId, 'priority', levelOf(patch.priority));
    this.audit('update_task', taskId, 'ok', Object.keys(patch).join(','));
    return ok(this.getTask(taskId)!);
  }
  /** Soft delete with undo. */
  deleteTask(taskId: string, expectedVersion: number): Result<{ id: string }> {
    const r = this.db.prepare('UPDATE tasks SET deleted_at=?, version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL').run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.pushUndo('削除', { op: 'restore', taskId });
    this.audit('delete_task', taskId, 'ok', 'soft');
    return ok({ id: taskId });
  }
  /** finish-to-start dependency; rejects self/cyclic edges. */
  addDependency(taskId: string, dependsOn: string): Result<{ ok: true }> {
    if (taskId === dependsOn) return err('VALIDATION', '自分自身には依存できません');
    const seen = new Set<string>(); const stack = [dependsOn];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === taskId) return err('VALIDATION', '循環する依存関係になります');
      if (seen.has(cur)) continue; seen.add(cur);
      for (const r of this.db.prepare('SELECT depends_on_task_id AS d FROM task_dependencies WHERE task_id=?').all(cur) as { d: string }[]) stack.push(r.d);
    }
    try { this.db.prepare('INSERT OR IGNORE INTO task_dependencies(task_id,depends_on_task_id) VALUES(?,?)').run(taskId, dependsOn); }
    catch { return err('NOT_FOUND', 'タスクがありません'); }
    return ok({ ok: true });
  }
  dependenciesOf(taskId: string): string[] { return (this.db.prepare('SELECT depends_on_task_id AS d FROM task_dependencies WHERE task_id=?').all(taskId) as { d: string }[]).map((r) => r.d); }
  /** Local search over titles and ingested source text (LIKE; escapes wildcards). */
  search(q: string): { kind: 'task' | 'source'; id: string; text: string }[] {
    const term = q.trim(); if (!term) return [];
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    return [
      ...(this.db.prepare("SELECT id, title AS text FROM tasks WHERE deleted_at IS NULL AND title LIKE ? ESCAPE '\\' LIMIT 20").all(like) as { id: string; text: string }[]).map((r) => ({ kind: 'task' as const, ...r })),
      ...(this.db.prepare("SELECT id, content AS text FROM source_items WHERE deleted_at IS NULL AND content LIKE ? ESCAPE '\\' LIMIT 20").all(like) as { id: string; text: string }[]).map((r) => ({ kind: 'source' as const, ...r })),
    ];
  }
  /** Consistent single-file backup (VACUUM INTO). Target must not exist. */
  backup(path: string): Result<{ path: string }> {
    try { this.db.prepare('VACUUM INTO ?').run(path); } catch (e) { return err('INTERNAL', String(e)); }
    this.audit('backup', 'db', 'ok', 'vacuum into'); return ok({ path });
  }

  // ---- Phase 3: Memory (user-controlled, evidence-backed, deletable) ----
  addMemory(input: { content: string; category: string; scope: 'personal' | 'project' | 'task' | 'session'; origin: 'user' | 'source' | 'observation' | 'inference'; evidenceNote?: string; expiresAt?: number }): Result<{ id: string; status: string }> {
    const c = input.content.trim();
    if (!c || c.length > 500) return err('VALIDATION', '記憶は1〜500文字です');
    // Anything not explicitly stated by the user waits for confirmation and must carry evidence.
    const needsConfirm = input.origin !== 'user';
    if (needsConfirm && !input.evidenceNote) return err('VALIDATION', '推定による記憶には根拠が必要です');
    const mid = id('mem');
    this.db.prepare("INSERT INTO memories(id,workspace_id,category,content,scope,origin_type,confidence,status,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(mid, WS, input.category, c, input.scope, input.origin, needsConfirm ? 'tentative' : 'confirmed', needsConfirm ? 'pending' : 'active', input.expiresAt ?? null, now());
    if (input.evidenceNote) this.db.prepare('INSERT INTO memory_evidence(id,memory_id,evidence_note) VALUES(?,?,?)').run(id('mev'), mid, input.evidenceNote);
    this.audit('add_memory', mid, 'ok', input.origin);
    return ok({ id: mid, status: needsConfirm ? 'pending' : 'active' });
  }
  setMemoryStatus(memoryId: string, status: 'active' | 'disabled' | 'deleted'): Result<{ status: string }> {
    if (status === 'deleted') { this.db.prepare('DELETE FROM memory_evidence WHERE memory_id=?').run(memoryId); const r = this.db.prepare("UPDATE memories SET status='deleted', content='', updated_at=? WHERE id=?").run(now(), memoryId); if (!r.changes) return err('NOT_FOUND', '記憶がありません'); }
    else if (!this.db.prepare('UPDATE memories SET status=?, updated_at=? WHERE id=?').run(status, now(), memoryId).changes) return err('NOT_FOUND', '記憶がありません');
    this.audit('memory_status', memoryId, 'ok', status);
    return ok({ status });
  }
  /** Only active, unexpired memories are ever offered to an AI call. */
  usableMemories(scope?: string): { id: string; content: string; origin: string }[] {
    return this.db.prepare("SELECT id, content, origin_type AS origin FROM memories WHERE status='active' AND (expires_at IS NULL OR expires_at>?) AND (? IS NULL OR scope=?) ORDER BY updated_at DESC").all(now(), scope ?? null, scope ?? null) as never;
  }
  listMemories() { return this.db.prepare("SELECT m.id, m.content, m.category, m.scope, m.origin_type AS origin, m.status, m.updated_at AS updatedAt, (SELECT evidence_note FROM memory_evidence e WHERE e.memory_id=m.id LIMIT 1) AS evidence FROM memories m WHERE m.status<>'deleted' ORDER BY m.updated_at DESC").all() as { id: string; content: string; category: string; scope: string; origin: string; status: string; evidence: string | null; updatedAt: number }[]; }

  /** User starts working: ready -> in_progress (optimistic lock). */
  startTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    const r = this.db.prepare("UPDATE tasks SET status='in_progress', version=version+1, updated_at=? WHERE id=? AND version=? AND status IN ('ready','paused') AND deleted_at IS NULL").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '開始できる状態ではないか、他の操作で更新されています', true);
    this.audit('start_task', taskId, 'ok', 'user');
    return ok(this.getTask(taskId)!);
  }
}
