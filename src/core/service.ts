import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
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

export interface TaskRow { id: string; title: string; status: string; commitment: string; deadline_certainty: string; due_date: string | null; estimated_minutes: number | null; priority: number | null; version: number; execution_type: string }

export class Service {
  constructor(private db: DatabaseSync) {
    if (!db.prepare('SELECT 1 FROM workspaces WHERE id=?').get(WS)) {
      db.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(WS, 'Personal', now());
      db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_mock',?,'mock','synthetic','mock','{}')").run(WS);
    }
  }

  private audit(action: string, target: string, result: string, summary: string, op?: string) {
    this.db.prepare('INSERT INTO audit_logs(id,workspace_id,actor,action,target_ref,operation_id,result,safe_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id('aud'), WS, 'system', action, target, op ?? null, result, summary, now());
  }

  /** Vertical slice step 1-3: synthetic request -> structured -> source-linked task candidate. Idempotent per externalId. */
  ingest(input: { externalId: string; text: string; recipient: Recipient }): Result<{ duplicate: boolean; extraction: Extraction; taskId: string | null }> {
    if (!input.text.trim()) return err('VALIDATION', '本文が空です');
    const dup = this.db.prepare('SELECT id FROM source_items WHERE integration_id=? AND external_id=?').get('int_mock', input.externalId) as { id: string } | undefined;
    const ex = extract(input.text, input.recipient);
    if (dup) return ok({ duplicate: true, extraction: ex, taskId: null });
    const sid = id('src');
    const t = now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare("INSERT INTO source_items(id,integration_id,external_id,source_type,author_ref,content,content_hash,occurred_at,synced_at,processing_status) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .run(sid, 'int_mock', input.externalId, 'synthetic_message', 'synthetic', input.text, digest(input.text), t, t, ex.label === 'ignore' ? 'ignored' : 'processed');
      let taskId: string | null = null;
      if (ex.label === 'candidate') {
        taskId = id('task');
        const dueDate = ex.deadline.kind === 'date' ? ex.deadline.date : null;
        this.db.prepare("INSERT INTO tasks(id,workspace_id,title,status,commitment,execution_type,due_date,timezone,deadline_certainty,estimated_minutes,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(taskId, WS, ex.title, 'detected', ex.commitment === 'accepted' ? 'accepted' : 'proposed', 'human', dueDate, dueDate ? 'Asia/Tokyo' : null, dueDate ? 'inferred' : 'unknown', 60, 'mock_extractor', t, t);
        this.db.prepare('INSERT INTO task_sources(task_id,source_id) VALUES(?,?)').run(taskId, sid);
        this.db.prepare("INSERT INTO task_field_evidence(id,task_id,field_name,source_id,origin,certainty,value_json) VALUES(?,?,?,?,?,?,?)")
          .run(id('ev'), taskId, 'commitment', sid, 'inference', 'inferred', JSON.stringify(ex.commitment));
      }
      this.db.exec('COMMIT');
      this.audit('ingest', sid, 'ok', `${ex.label}: ${ex.reason}`);
      return ok({ duplicate: false, extraction: ex, taskId });
    } catch (e) {
      this.db.exec('ROLLBACK');
      return err('INTERNAL', String(e));
    }
  }

  listTasks(): TaskRow[] {
    return this.db.prepare("SELECT id,title,status,commitment,deadline_certainty,due_date,estimated_minutes,priority,version,execution_type FROM tasks WHERE deleted_at IS NULL ORDER BY created_at, id").all() as unknown as TaskRow[];
  }
  inbox(): { sourceId: string; content: string; status: string }[] {
    return this.db.prepare("SELECT id AS sourceId, content, processing_status AS status FROM source_items ORDER BY synced_at DESC").all() as never;
  }

  /** The user explicitly accepts a candidate; AI never marks acceptance by itself. Optimistic locking via version. */
  acceptTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    const r = this.db.prepare("UPDATE tasks SET commitment='accepted', status='ready', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています。再読み込みしてください', true);
    this.audit('accept_task', taskId, 'ok', 'user accepted');
    return ok(this.listTasks().find((t) => t.id === taskId)!);
  }

  completeTask(taskId: string, expectedVersion: number): Result<TaskRow> {
    const r = this.db.prepare("UPDATE tasks SET status='completed', version=version+1, updated_at=? WHERE id=? AND version=? AND deleted_at IS NULL").run(now(), taskId, expectedVersion);
    if (r.changes === 0) return err('CONFLICT', '他の操作で更新されています', true);
    this.audit('complete_task', taskId, 'ok', 'user completed');
    return ok(this.listTasks().find((t) => t.id === taskId)!);
  }

  /** Today's plan: fixed/protected time is never moved. Returns unplaced reasons. */
  plan(input: SchedInput) { return schedule(input); }

  /** Step 5: mock executor produces an artifact in review state. Needs an accepted task. No external side effect. */
  delegate(taskId: string, instruction: string): Result<{ runId: string; status: string; artifact: { name: string; content: string }; notice: string }> {
    const task = this.listTasks().find((t) => t.id === taskId);
    if (!task) return err('NOT_FOUND', 'タスクがありません');
    if (task.commitment !== 'accepted') return err('PERMISSION_DENIED', '受諾前のタスクはAIに実行させません');
    const runId = id('run');
    const t = now();
    const content = `# ${task.title}\n\n${MOCK_NOTICE}\n\n指示: ${instruction}\n\n- 下書きの構成案(モック生成)\n- 確認が必要な事項は Inbox に集約`;
    this.db.exec('BEGIN');
    this.db.prepare("INSERT INTO agent_runs(id,workspace_id,task_id,agent_type,provider,model,status,instruction,result_summary,started_at,finished_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(runId, WS, taskId, 'executor', 'mock', 'mock', 'review', instruction, 'モック成果物を生成', t, t, t);
    this.db.prepare('INSERT INTO artifacts(id,run_id,name,relative_path,mime_type,sha256,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id('art'), runId, 'draft.md', `runs/${runId}/draft.md`, 'text/markdown', digest(content), t);
    this.db.exec('COMMIT');
    this.audit('delegate', runId, 'ok', 'mock run -> review');
    return ok({ runId, status: 'review', artifact: { name: 'draft.md', content }, notice: MOCK_NOTICE });
  }

  /** Side effects (send/publish) require an approval bound to the payload digest; consumed once. */
  requestApproval(runId: string, tool: string, payload: unknown): Result<{ approvalId: string; payloadDigest: string }> {
    const aid = id('apr');
    this.db.prepare("INSERT INTO approvals(id,workspace_id,run_id,operation_id,tool,payload_digest,status,requested_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(aid, WS, runId, id('op'), tool, digest(payload), 'pending', now(), now() + 15 * 60_000);
    return ok({ approvalId: aid, payloadDigest: digest(payload) });
  }
  decideApproval(approvalId: string, payloadDigest: string, decision: 'approve' | 'reject'): Result<{ status: string }> {
    const row = this.db.prepare('SELECT payload_digest, status FROM approvals WHERE id=?').get(approvalId) as { payload_digest: string; status: string } | undefined;
    if (!row) return err('NOT_FOUND', '承認要求がありません');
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
    this.db.prepare("UPDATE approvals SET status='consumed', consumed_at=? WHERE id=? AND status='granted'").run(now(), approvalId!);
    this.audit('side_effect', tool, 'ok', 'mock executed');
    return ok({ executed: true, notice: MOCK_NOTICE });
  }

  auditLog(): { action: string; result: string; summary: string }[] {
    return this.db.prepare('SELECT action,result,safe_summary AS summary FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT 100').all() as never;
  }
}
