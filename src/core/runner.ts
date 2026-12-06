import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

/** Durable job queue: idempotency key, lease, heartbeat, attempts, checkpoint, cancel/resume, daily budget (no auto paid fallback). */
const WS = 'ws_default';
export type JobStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'unknown_external_result';
export interface Job { id: string; kind: string; status: JobStatus; attempts: number; maxAttempts: number; payload: unknown; lastErrorCode: string | null }

export class Runner {
  constructor(private db: DatabaseSync, private clock: () => number = Date.now) {}
  private row(id: string) { return this.db.prepare('SELECT id,kind,status,attempts,max_attempts AS maxAttempts,payload_json AS p,last_error_code AS lastErrorCode FROM jobs WHERE id=?').get(id) as (Omit<Job, 'payload'> & { p: string }) | undefined; }
  get(id: string): Job | undefined { const r = this.row(id); return r && { ...r, payload: JSON.parse(r.p) }; }

  enqueue(idempotencyKey: string, kind: string, payload: unknown = {}): { id: string; duplicate: boolean } {
    const ex = this.db.prepare('SELECT id FROM jobs WHERE workspace_id=? AND idempotency_key=?').get(WS, idempotencyKey) as { id: string } | undefined;
    if (ex) return { id: ex.id, duplicate: true };
    const id = `job_${randomUUID().slice(0, 8)}`;
    this.db.prepare("INSERT INTO jobs(id,workspace_id,idempotency_key,kind,status,payload_json,next_run_at) VALUES(?,?,?,?,'queued',?,?)").run(id, WS, idempotencyKey, kind, JSON.stringify(payload), this.clock());
    return { id, duplicate: false };
  }
  /** Reclaim jobs whose lease expired (e.g. app quit while running). */
  recover(): number {
    return Number(this.db.prepare("UPDATE jobs SET status='queued', lease_owner=NULL, lease_expires_at=NULL WHERE status='running' AND lease_expires_at<?").run(this.clock()).changes);
  }
  claim(owner: string, leaseMs = 30_000): Job | undefined {
    const r = this.db.prepare("SELECT id FROM jobs WHERE status='queued' AND next_run_at<=? ORDER BY next_run_at,id LIMIT 1").get(this.clock()) as { id: string } | undefined;
    if (!r) return undefined;
    const u = this.db.prepare("UPDATE jobs SET status='running', attempts=attempts+1, lease_owner=?, lease_expires_at=? WHERE id=? AND status='queued'").run(owner, this.clock() + leaseMs, r.id);
    return u.changes ? this.get(r.id) : undefined;
  }
  heartbeat(id: string, owner: string, leaseMs = 30_000): boolean { return this.db.prepare("UPDATE jobs SET lease_expires_at=? WHERE id=? AND lease_owner=? AND status='running'").run(this.clock() + leaseMs, id, owner).changes > 0; }
  complete(id: string, owner: string): boolean { return this.db.prepare("UPDATE jobs SET status='completed', lease_owner=NULL WHERE id=? AND lease_owner=? AND status='running'").run(id, owner).changes > 0; }
  /** Failure: retry with backoff until attempts are exhausted. External-effect jobs may pass unknownExternal to avoid blind retries. */
  fail(id: string, owner: string, code: string, opts: { unknownExternal?: boolean } = {}): JobStatus {
    const j = this.get(id); if (!j) return 'failed';
    let status: JobStatus = opts.unknownExternal ? 'unknown_external_result' : j.attempts >= j.maxAttempts ? 'failed' : 'queued';
    this.db.prepare('UPDATE jobs SET status=?, last_error_code=?, lease_owner=NULL, next_run_at=? WHERE id=? AND lease_owner=?').run(status, code, this.clock() + 1000 * 2 ** j.attempts, id, owner);
    return status;
  }
  cancel(id: string): boolean { return this.db.prepare("UPDATE jobs SET status='cancelled', lease_owner=NULL WHERE id=? AND status IN ('queued','running','paused')").run(id).changes > 0; }
  pause(id: string): boolean { return this.db.prepare("UPDATE jobs SET status='paused', lease_owner=NULL WHERE id=? AND status IN ('queued','running')").run(id).changes > 0; }
  resume(id: string): boolean { return this.db.prepare("UPDATE jobs SET status='queued', next_run_at=? WHERE id=? AND status='paused'").run(this.clock(), id).changes > 0; }
  /** Budget: counts model calls per UTC day in settings. Exhausted -> refuse (caller pauses job). Never switches to a paid tier. */
  spend(dailyLimit: number): { allowed: boolean; used: number } {
    const day = new Date(this.clock()).toISOString().slice(0, 10); const key = `budget:${day}`;
    const cur = this.db.prepare('SELECT value_json v FROM settings WHERE workspace_id=? AND key=?').get(WS, key) as { v: string } | undefined;
    const used = cur ? JSON.parse(cur.v) as number : 0;
    if (used >= dailyLimit) return { allowed: false, used };
    this.db.prepare('INSERT INTO settings(workspace_id,key,value_json) VALUES(?,?,?) ON CONFLICT(workspace_id,key) DO UPDATE SET value_json=excluded.value_json, version=version+1').run(WS, key, JSON.stringify(used + 1));
    return { allowed: true, used: used + 1 };
  }
  checkpoint(id: string, data: unknown) { this.db.prepare("UPDATE jobs SET payload_json=json_set(payload_json,'$.checkpoint',json(?)) WHERE id=?").run(JSON.stringify(data), id); }

  list(): { id: string; kind: string; status: JobStatus; attempts: number; done: number; steps: number }[] {
    return (this.db.prepare('SELECT id,kind,status,attempts,payload_json p FROM jobs ORDER BY rowid DESC LIMIT 20').all() as { id: string; kind: string; status: JobStatus; attempts: number; p: string }[])
      .map((r) => { const p = JSON.parse(r.p); return { id: r.id, kind: r.kind, status: r.status, attempts: r.attempts, done: p.checkpoint?.done ?? 0, steps: p.steps ?? 0 }; });
  }
}
