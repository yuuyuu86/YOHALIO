/** Runs 下調べ for one task: gather context from the places YOHALIO can read, break it down, store subtasks. */
import type { DatabaseSync } from 'node:sqlite';
import type { Service, TaskRow } from '../core/service';
import { CalendarMirror } from '../core/calendar';
import { aiPrompt, consolidate, inviteFromSubject, noteOf, parseAi, parseIcs, readMail, ruleBreakdown, type PrepContext, type Subtask } from '../core/prep';
import { gasCall, type GasCred } from './integrations';

const D = 86_400_000;
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9]{3,}|[぀-ヿ一-鿿]{2,}/g) ?? []).filter((w) => !['ください', 'について', 'お願い', 'します', 'いたします', '招待', 'invitation'].includes(w));
/** A date-only deadline ends when the working day ends (設定の作業時間, default 18:00). */
const dueOf = (t: TaskRow, dayEnd = 18 * 60) => t.due_at ?? (t.due_date ? new Date(`${t.due_date}T00:00:00`).getTime() + dayEnd * 60_000 : null);

export async function gatherContext(db: DatabaseSync, svc: Service, cred: GasCred | null, t: TaskRow, opts: { calendar: boolean; gmail: boolean; dayEnd?: number; slackThread?: (externalId: string) => Promise<string[]> }, now = Date.now()): Promise<PrepContext> {
  const src = svc.sourceOf(t.id);
  const sources: string[] = [];
  let mail: PrepContext['mail'] = null; let invite: PrepContext['invite'] = null;
  const kind: PrepContext['task']['kind'] = t.created_by === 'classroom_sync' ? 'classroom' : src?.integrationId === 'int_gmail_gas' || src?.integrationId === 'int_slack' ? 'mail' : 'manual';

  // 1) The original mail, in full (body + calendar invite attachment).
  if (src?.integrationId === 'int_gmail_gas' && cred && opts.gmail) {
    try {
      const m = readMail(await gasCall(cred, 'gmail.messages.get', { messageId: src.externalId.replace(/^gmail:/, ''), format: 'full' }));
      mail = { subject: m.subject, from: m.from, date: m.date, body: m.body };
      sources.push('メール本文');
      if (m.ics) { invite = parseIcs(m.ics); if (invite) sources.push('招待ファイル'); }
    } catch { /* fall back to the stored subject/snippet */ }
  }
  // Slack: the whole thread the request came from.
  if (src?.integrationId === 'int_slack' && opts.slackThread) {
    try { const th = await opts.slackThread(src.externalId); if (th.length > 1) { mail = { subject: src.content.split('\n')[0], from: /^— (.+)$/.exec(src.content.split('\n').at(-1) ?? '')?.[1] ?? null, date: null, body: th.join('\n---\n').slice(0, 4000) }; sources.push('Slackのスレッド'); } } catch { /* optional */ }
  }
  if (!mail && src) { mail = { subject: src.content.split('\n')[0], from: null, date: null, body: src.content.slice(0, 2000) }; sources.push('依頼の文面'); }
  if (!invite && mail) invite = inviteFromSubject(mail.subject, now);
  if (invite && !invite.title) invite.title = t.title;

  // 2) Calendar: around the meeting or until the deadline; anything at the same time is a conflict.
  const dueAt = invite?.startAt ?? dueOf(t, opts.dayEnd);
  const cal: PrepContext['calendar'] = []; const conflicts: PrepContext['conflicts'] = [];
  if (opts.calendar) {
    const from = now, to = Math.max(now + 2 * D, (dueAt ?? now) + D);
    const evs = new CalendarMirror(db, 'ws_default', 'int_gcal_gas').timedBetween(from, Math.min(to, now + 60 * D));
    for (const e of evs) cal.push({ title: e.title, startAt: e.startAt, endAt: e.endAt });
    if (invite) {
      const end = invite.endAt ?? invite.startAt + 3_600_000;
      const same = (x: { title: string; startAt: number }) => x.startAt === invite!.startAt && (x.title === invite!.title || words(x.title).some((w) => words(invite!.title).includes(w)));
      for (const e of cal) if (e.startAt < end && e.endAt > invite.startAt && !same(e)) conflicts.push(e);
    }
    sources.push('カレンダー');
  }

  // 3) Other mails from the same sender / about the same thing (subjects + snippets only).
  const relatedMails: PrepContext['relatedMails'] = [];
  if (cred && opts.gmail && mail) {
    const addr = /<([^>]+)>/.exec(mail.from ?? '')?.[1] ?? (mail.from && /@/.test(mail.from) ? mail.from : null);
    const kw = words(invite?.title ?? t.title).slice(0, 3).join(' ');
    // Same sender AND about the same thing; only one of them when the other is unknown.
    const q = [addr ? `from:${addr}` : '', kw ? `(${kw.split(' ').join(' OR ')})` : ''].filter(Boolean).join(' ');
    if (q) {
      try {
        const r = await gasCall<{ items?: { id: string; subject?: string; snippet?: string }[] }>(cred, 'gmail.messages.list', { q: `${q} newer_than:60d`, includeSummary: true, pageSize: 6 });
        for (const x of r.items ?? []) if (`gmail:${x.id}` !== src?.externalId) relatedMails.push({ subject: (x.subject ?? '').slice(0, 120), snippet: (x.snippet ?? '').slice(0, 160) });
        if (relatedMails.length) sources.push(`関連メール${relatedMails.length}件`);
      } catch { /* optional */ }
    }
  }

  // 4) Related tasks and what the user told YOHALIO to remember.
  const tw = words(t.title);
  const relatedTasks = svc.listTasks().filter((x) => x.id !== t.id && x.parent_id !== t.id && !['cancelled'].includes(x.status) && words(x.title).some((w) => tw.includes(w))).slice(0, 5).map((x) => ({ title: x.title, status: x.status }));
  if (relatedTasks.length) sources.push(`関連タスク${relatedTasks.length}件`);
  const memories = svc.usableMemories().slice(0, 10).map((m) => m.content.slice(0, 200));
  if (memories.length) sources.push('記憶');

  return { now, task: { title: t.title, dueAt, minutes: t.estimated_minutes, kind: invite ? 'invite' : kind }, mail, invite, calendar: cal, conflicts, relatedMails, relatedTasks, memories, sources };
}

export async function runPrep(db: DatabaseSync, svc: Service, taskId: string, deps: { cred: GasCred | null; prefs: { calendar: boolean; gmail: boolean; dayEnd?: number; slackThread?: (externalId: string) => Promise<string[]> }; ai: ((prompt: string) => Promise<string>) | null; now?: number }): Promise<{ count: number; by: 'ai' | 'rules' }> {
  const t = svc.getTask(taskId); if (!t || t.parent_id) return { count: 0, by: 'rules' };
  svc.setPrep(taskId, 'running', null);
  try {
    const ctx = await gatherContext(db, svc, deps.cred, t, deps.prefs, deps.now);
    let items: Subtask[] | null = null; let by: 'ai' | 'rules' = 'rules';
    if (deps.ai) { try { items = parseAi(await deps.ai(aiPrompt(ctx)), ctx); if (items) by = 'ai'; } catch { items = null; } }
    if (!items) items = consolidate(ruleBreakdown(ctx));
    svc.replaceSubtasks(taskId, items.map((i) => ({ title: i.title, minutes: i.minutes, dueAt: i.dueAt })));
    // An invitation's real deadline is the meeting itself.
    if (ctx.invite && !t.due_at) db.prepare("UPDATE tasks SET due_at=?, deadline_certainty='confirmed' WHERE id=?").run(ctx.invite.startAt, taskId);
    svc.setPrep(taskId, 'done', noteOf(ctx, by));
    return { count: items.length, by };
  } catch (e) {
    svc.setPrep(taskId, 'failed', e instanceof Error ? e.message.slice(0, 200) : '下調べに失敗しました');
    throw e;
  }
}
