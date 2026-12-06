import type { DatabaseSync } from 'node:sqlite';
import { digest } from './gate';

/** Gmail read-only mock (G10-1 logic). Body is stored only when retention is allowed; AI transfer is a separate permission. */
export interface GmailMsg { id: string; threadId: string; subject: string; body: string; internalDate: number; deleted?: boolean }
export interface GmailPage { messages: GmailMsg[]; nextPageToken?: string; historyId?: string; failed?: boolean; expired?: boolean }
export interface GmailPolicy { readAllowed: boolean; retentionAllowed: boolean; aiTransferAllowed: boolean }

export class GmailSync {
  constructor(private db: DatabaseSync, private integrationId = 'int_gmail_mock', private ws = 'ws_default') {
    if (!db.prepare('SELECT 1 FROM integrations WHERE id=?').get(integrationId)) {
      db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES(?,?,'gmail','synthetic','mock','{}')").run(integrationId, ws);
    }
  }
  cursor(): string | null { return (this.db.prepare("SELECT cursor c FROM sync_cursors WHERE integration_id=? AND scope_ref='gmail'").get(this.integrationId) as { c: string } | undefined)?.c ?? null; }
  /** All pages first; the historyId cursor moves only after every page succeeded. Expired cursor -> bounded resync (caller restarts with null). */
  sync(policy: GmailPolicy, fetchPage: (token: string | undefined, since: string | null) => GmailPage): { status: 'ok' | 'partial' | 'blocked' | 'resync'; processed: number } {
    if (!policy.readAllowed) return { status: 'blocked', processed: 0 };
    const msgs: GmailMsg[] = []; let token: string | undefined; let history: string | undefined; let guard = 0;
    do {
      const p = fetchPage(token, this.cursor());
      if (p.expired) { this.db.prepare("DELETE FROM sync_cursors WHERE integration_id=? AND scope_ref='gmail'").run(this.integrationId); return { status: 'resync', processed: 0 }; }
      if (p.failed || ++guard > 100) return { status: 'partial', processed: 0 };
      msgs.push(...p.messages); history = p.historyId ?? history; token = p.nextPageToken;
    } while (token);
    const now = Date.now(); this.db.exec('BEGIN');
    try {
      for (const m of msgs) {
        if (m.deleted) { this.db.prepare('UPDATE source_items SET deleted_at=?, content=NULL WHERE integration_id=? AND external_id=?').run(now, this.integrationId, m.id); continue; }
        this.db.prepare(`INSERT INTO source_items(id,integration_id,external_id,source_type,content,content_hash,occurred_at,synced_at,processing_status) VALUES(?,?,?,?,?,?,?,?,'pending')
          ON CONFLICT(integration_id,external_id) DO UPDATE SET content=excluded.content, content_hash=excluded.content_hash, synced_at=excluded.synced_at, deleted_at=NULL`)
          .run(`src_${this.integrationId}_${m.id}`, this.integrationId, m.id, 'gmail_message', policy.retentionAllowed ? `${m.subject}\n${m.body}` : null, digest(m.body), m.internalDate, now);
      }
      if (history) this.db.prepare("INSERT INTO sync_cursors(integration_id,scope_ref,cursor,last_success_at) VALUES(?,'gmail',?,?) ON CONFLICT(integration_id,scope_ref) DO UPDATE SET cursor=excluded.cursor,last_success_at=excluded.last_success_at").run(this.integrationId, history, now);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return { status: 'ok', processed: msgs.length };
  }
  /** Text that may be sent to an AI: only with explicit permission, only retained text. */
  aiReadable(policy: GmailPolicy): { id: string; text: string }[] {
    if (!policy.aiTransferAllowed || !policy.retentionAllowed) return [];
    return this.db.prepare('SELECT external_id id, content text FROM source_items WHERE integration_id=? AND deleted_at IS NULL AND content IS NOT NULL').all(this.integrationId) as { id: string; text: string }[];
  }
}
