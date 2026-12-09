/**
 * iPhone link over a plain iCloud Drive folder (no server, no account of ours).
 *
 *   iCloud Drive/YOHALIO/
 *     mac.json            ← written only by the Mac: a snapshot the phone shows (tasks, today's plan, events)
 *     phone-<device>.jsonl ← written only by that phone: an append-only log of what the user did there
 *
 * Each file has one writer, so iCloud never has to merge a file. The Mac applies phone ops once
 * (by op id, kept in mobile_ops) and lists the ids it applied in mac.json so the phone can drop them.
 * Phone ops are the user's own actions; they go through the same Service methods as Mac clicks.
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Service, TaskRow } from './service';
import type { PlanView } from '../shared/api';

export const SYNC_VERSION = 1;

export const PhoneOp = z.discriminatedUnion('kind', [
  z.object({ id: z.string().min(8).max(64), at: z.number(), kind: z.literal('capture'), text: z.string().min(1).max(2000),
    title: z.string().min(1).max(200).optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    startAt: z.number().nullable().optional(), endAt: z.number().nullable().optional(), minutes: z.number().int().min(1).max(1440).nullable().optional(), today: z.boolean().optional() }),
  z.object({ id: z.string().min(8).max(64), at: z.number(), kind: z.enum(['accept', 'decline', 'complete', 'start', 'today', 'untoday']), taskId: z.string().min(1).max(64) }),
]);
export type PhoneOp = z.infer<typeof PhoneOp>;

export interface SnapshotTask { id: string; title: string; status: string; commitment: string; version: number; dueDate: string | null; dueAt: number | null; certainty: string;
  scheduledAt: number | null; scheduledEnd: number | null; todayOn: string | null; minutes: number | null; project: string | null; projectColor: string | null;
  source: string | null; provider: string | null; sourceUrl: string | null; parentId: string | null }
export interface Snapshot { v: number; generatedAt: number; day: string; schedule: { dayStart: number; dayEnd: number };
  tasks: SnapshotTask[]; plan: { taskId: string; title: string; start: string; end: string; fixed?: boolean }[];
  events: { id: string; title: string; startAt: number; endAt: number }[]; applied: string[];
  /** Phone ops the Mac could not carry out, so the phone can say so instead of the change quietly "coming back". */
  rejected: { id: string; kind: string; result: string; at: number; title: string | null }[];
  /** How often the Mac rewrites mac.json even when nothing changed; older than ~3x this means the Mac is asleep or closed. */
  heartbeatSec: number }
export const HEARTBEAT_SEC = 120;

export function ensureTable(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS mobile_ops (id TEXT PRIMARY KEY, device TEXT NOT NULL, kind TEXT NOT NULL, result TEXT NOT NULL, applied_at INTEGER NOT NULL, task_id TEXT)');
}

/** Parse a phone log. Bad lines are skipped (a half-synced last line is normal while iCloud is uploading). */
export function parseLog(text: string): PhoneOp[] {
  const out: PhoneOp[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { const p = PhoneOp.safeParse(JSON.parse(line)); if (p.success) out.push(p.data); } catch { /* partial line */ }
  }
  return out;
}

const active = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);

/** Apply ops not seen before. Returns how many changed something. Never throws on one bad op. */
export function applyOps(db: DatabaseSync, svc: Service, device: string, ops: PhoneOp[]): { applied: number; skipped: number } {
  ensureTable(db);
  const seen = db.prepare('SELECT 1 FROM mobile_ops WHERE id=?');
  const mark = db.prepare('INSERT OR IGNORE INTO mobile_ops(id,device,kind,result,applied_at,task_id) VALUES(?,?,?,?,?,?)');
  // A task captured on the phone is known there by its capture op id until the next snapshot.
  const captured = db.prepare("SELECT task_id FROM mobile_ops WHERE id=? AND kind='capture'");
  let applied = 0, skipped = 0;
  for (const op of [...ops].sort((a, b) => a.at - b.at)) {
    if (seen.get(op.id)) continue;
    let result = 'ok'; let made: string | null = null;
    try {
      if (op.kind === 'capture') {
        const r = svc.createTask({ title: (op.title ?? op.text).split('\n')[0].slice(0, 200), estimatedMinutes: op.minutes ?? undefined, today: op.today });
        if (!r.ok) result = r.error.code;
        else {
          let t = r.data; made = t.id;
          // A date read from speech is a guess: stored as such (inferred), never as confirmed.
          if (op.dueDate) {
            const u = svc.updateTask(t.id, t.version, { dueDate: op.dueDate }); // updateTask treats a typed date as confirmed…
            if (u.ok) { t = u.data; db.prepare("UPDATE tasks SET deadline_certainty='inferred' WHERE id=?").run(t.id); } // …a spoken/parsed one is not
          }
          if (op.startAt && op.endAt && op.endAt > op.startAt) svc.setSchedule(t.id, t.version, op.startAt, op.endAt);
        }
      } else {
        const tid = op.taskId.startsWith('op-') ? ((captured.get(op.taskId) as { task_id: string | null } | undefined)?.task_id ?? op.taskId) : op.taskId;
        const t = svc.getTask(tid); made = t ? t.id : null;
        // Latest state wins only where the phone's intent still makes sense; otherwise the op is dropped, not forced.
        if (!t) result = 'NOT_FOUND';
        else if (op.kind === 'accept') result = t.commitment === 'proposed' ? res(svc.acceptTask(t.id, t.version)) : 'NOOP';
        else if (op.kind === 'decline') result = t.commitment === 'proposed' ? res(svc.declineTask(t.id, t.version)) : 'NOOP';
        else if (op.kind === 'complete') result = t.status === 'completed' ? 'NOOP' : res(svc.completeTask(t.id, t.version));
        else if (op.kind === 'start') result = ['ready', 'paused'].includes(t.status) ? res(svc.startTask(t.id, t.version)) : 'NOOP';
        else if (op.kind === 'today' || op.kind === 'untoday') result = active(t) ? res(svc.setToday(t.id, t.version, op.kind === 'today')) : 'NOOP';
      }
    } catch { result = 'INTERNAL'; }
    mark.run(op.id, device.slice(0, 64), op.kind, result, Date.now(), made);
    if (result === 'ok') applied++; else skipped++;
  }
  return { applied, skipped };
}
const res = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);

export function buildSnapshot(db: DatabaseSync, svc: Service, plan: PlanView, day: string, now = Date.now()): Snapshot {
  ensureTable(db);
  const dayStart = new Date(`${day}T00:00:00`).getTime();
  // Open work, inbox candidates, and what was finished today (so a phone tick shows as done, not vanished).
  const tasks = svc.listTasks().filter((t) => !['cancelled', 'archived'].includes(t.status) && t.commitment !== 'declined'
    && (t.status !== 'completed' || t.updated_at >= dayStart)).slice(0, 500);
  const applied = (db.prepare('SELECT id FROM mobile_ops ORDER BY applied_at DESC LIMIT 1000').all() as { id: string }[]).map((r) => r.id);
  // NOOP on complete/untoday means "already so" (fine); on accept/decline/start/today it means the Mac state moved on.
  const rejected = (db.prepare(`SELECT id, kind, result, applied_at at, task_id FROM mobile_ops WHERE applied_at >= ? AND result <> 'ok'
    AND NOT (result = 'NOOP' AND kind IN ('complete','untoday','capture')) ORDER BY applied_at DESC LIMIT 50`).all(now - 3 * 86_400_000) as { id: string; kind: string; result: string; at: number; task_id: string | null }[])
    .map((r) => ({ id: r.id, kind: r.kind, result: r.result, at: r.at, title: r.task_id ? (svc.getTask(r.task_id)?.title ?? null) : null }));
  return {
    v: SYNC_VERSION, generatedAt: now, day,
    schedule: { dayStart: plan.schedule?.dayStart ?? 540, dayEnd: plan.schedule?.dayEnd ?? 1080 },
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, commitment: t.commitment, version: t.version, dueDate: t.due_date, dueAt: t.due_at,
      certainty: t.deadline_certainty, scheduledAt: t.scheduled_at, scheduledEnd: t.scheduled_end, todayOn: t.today_on, minutes: t.estimated_minutes,
      project: t.project_name, projectColor: t.project_color, source: t.source_text ? t.source_text.slice(0, 600) : null, provider: t.provider, sourceUrl: t.source_url, parentId: t.parent_id })),
    plan: plan.placed,
    events: (plan.events ?? []).filter((e) => e.endAt > dayStart - 86_400_000).map((e) => ({ id: e.eventId, title: e.title, startAt: e.startAt, endAt: e.endAt })),
    applied, rejected, heartbeatSec: HEARTBEAT_SEC,
  };
}
