import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

/** Calendar mirror (mock). Notion Calendar reads the same Google Calendar source, so YOHALIO never writes a second copy. */
export interface ExtEvent { calendarId: string; eventId: string; instanceKey?: string; title?: string; startAt?: number; endAt?: number; startDate?: string; endDate?: string; deleted?: boolean; revision?: string }

export class CalendarMirror {
  constructor(private db: DatabaseSync, private ws = 'ws_default', private integrationId = 'int_gcal_mock') {
    if (!db.prepare('SELECT 1 FROM integrations WHERE id=?').get(integrationId)) {
      db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES(?,?,'google_calendar','synthetic','mock','{}')").run(integrationId, ws);
    }
  }
  /** Upsert by (calendar, event, instance). Timed and all-day are exclusive; all-day end is exclusive date. Deleted -> tombstone. */
  apply(events: ExtEvent[]): { upserted: number; deleted: number } {
    let up = 0, del = 0; const now = Date.now();
    this.db.exec('BEGIN');
    try {
      for (const e of events) {
        const key = [this.integrationId, e.calendarId, e.eventId, e.instanceKey ?? ''];
        if (e.deleted) { del += Number(this.db.prepare('UPDATE calendar_events SET deleted_at=?, last_synced_at=? WHERE integration_id=? AND external_calendar_id=? AND external_event_id=? AND instance_key=?').run(now, now, ...key).changes); continue; }
        const allDay = e.startDate !== undefined;
        if (allDay ? !(e.endDate && e.endDate > e.startDate!) : !(e.startAt !== undefined && e.endAt !== undefined && e.endAt > e.startAt)) throw new Error(`invalid event ${e.eventId}`);
        this.db.prepare(`INSERT INTO calendar_events(id,workspace_id,integration_id,external_calendar_id,external_event_id,instance_key,title,start_at,end_at,start_date,end_date,timezone,external_revision,last_synced_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(integration_id,external_calendar_id,external_event_id,instance_key) DO UPDATE SET title=excluded.title,start_at=excluded.start_at,end_at=excluded.end_at,start_date=excluded.start_date,end_date=excluded.end_date,external_revision=excluded.external_revision,last_synced_at=excluded.last_synced_at,deleted_at=NULL`)
          .run(`ev_${randomUUID().slice(0, 8)}`, this.ws, this.integrationId, e.calendarId, e.eventId, e.instanceKey ?? '', e.title ?? null, allDay ? null : e.startAt!, allDay ? null : e.endAt!, allDay ? e.startDate! : null, allDay ? e.endDate! : null, 'Asia/Tokyo', e.revision ?? null, now);
        up++;
      }
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    return { upserted: up, deleted: del };
  }
  /** Removes events in [from,to) that the latest full read no longer returned (deleted upstream). */
  pruneWindow(from: number, to: number, keepIds: Set<string>) {
    const rows = this.db.prepare('SELECT id, external_event_id e, instance_key k FROM calendar_events WHERE integration_id=? AND deleted_at IS NULL AND start_at IS NOT NULL AND start_at < ? AND end_at > ?').all(this.integrationId, to, from) as { id: string; e: string; k: string }[];
    for (const r of rows) if (!keepIds.has(`${r.e}|${r.k}`)) this.db.prepare('UPDATE calendar_events SET deleted_at=? WHERE id=?').run(Date.now(), r.id);
  }
  timedBetween(from: number, to: number) {
    return this.db.prepare('SELECT external_event_id AS eventId, title, start_at AS startAt, end_at AS endAt FROM calendar_events WHERE integration_id=? AND deleted_at IS NULL AND start_at IS NOT NULL AND start_at < ? AND end_at > ? ORDER BY start_at').all(this.integrationId, to, from) as { eventId: string; title: string; startAt: number; endAt: number }[];
  }
}
