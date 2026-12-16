/**
 * Learning from the user's past inbox decisions: each item the user decided themselves (added or declined) is judged again by Jev,
 * as of when it arrived, and recorded together with what the user decided. Jev sees the user's other decisions as examples, as it
 * does for a new message, but never the decision on the item itself (that would give the answer away).
 * `all`: judge every decided item again (when the way of asking changed), not only those without a record. This is the agreement record and the training data for the model stacked on Jev.
 * Runs inside the app; the mail goes only to Jev, as for any new message.
 */
import type { Service } from './service';
import { FROM, body, who } from './triage-run';
import { pickExamples, senderOf, inviteVerdict, type TriageItem, type TriageVerdict } from './triage';
import { salutedOther, namePieces } from './addressee';
/** The rules the app applies before asking any AI: calendar invites, and mails greeting someone else by name. */
function ruleFirst(it: TriageItem, myNames: string[]): TriageVerdict | null {
  return inviteVerdict(it) ?? (it.from === 'Gmail' && salutedOther(it.text, namePieces(myNames)) ? { id: it.id, kind: 'unsure', confidence: 0.5, reason: 'ほかの人宛て(本文の宛名)', dupOf: null } : null);
}
import { jevTriageRequest, jevTriageVerdict, jevSortVerdict, jevSlackRequest, jevSlackVerdict, projectQuestion, pool, type JevAsk } from './jev';

export interface BackfillResult { judged: number; failed: number; triage: number; slack: number; project: number; /** suggested as a subtask of a task that is open now */ sub: number }

/** One past message for practice: Jev's verdict is recorded (as for a new message, with the user's other decisions as examples) and the message is returned to show. */
export async function practiceItem(svc: Service, jev: JevAsk, myNames: string[] = []): Promise<{ key: string; title: string; body: string; from: string | null; sender: string | null; slack: boolean } | null> {
  const q = svc.practiceQueue(1)[0]; if (!q) return null;
  const title = q.text.split('\n')[0] ?? '';
  const it = { id: q.key, title, text: body(q.text), from: FROM[q.integrationId] ?? null, sender: who(q.text) };
  const open = svc.listTasks().filter((t) => !t.parent_id && !['completed', 'cancelled', 'archived'].includes(t.status) && t.commitment !== 'declined' && t.id !== q.key).map((t) => ({ id: t.id, title: t.title }));
  const history = svc.decidedInbox(1000, true).map((h) => ({ title: h.title, text: body(h.text), from: h.integrationId ? FROM[h.integrationId] ?? null : null, decision: h.decision === 'task' ? 'accept' as const : 'decline' as const, senderKey: senderOf(h.integrationId, h.externalId, h.text)?.key ?? null }));
  const iv = ruleFirst(it, myNames);
  if (iv) svc.judgments.record({ taskId: q.key, decision: 'triage', aiValue: iv.kind, conf: iv.confidence, engine: 'rule' });
  else {
    const ex = pickExamples([{ title, senderKey: senderOf(q.integrationId, q.externalId, q.text)?.key ?? null }], history);
    const v = jevTriageVerdict(q.key, await jev(jevTriageRequest(it, ex, open, q.at)), open.map((o) => o.id));
    if (!v) throw new Error('Jev の答えを読めませんでした');
    svc.judgments.record({ taskId: q.key, decision: 'triage', aiValue: v.dupOf ? 'unsure' : v.kind, conf: v.confidence, engine: 'jev', probs: v.probs ?? null });
  }
  const slack = q.integrationId === 'int_slack';
  if (slack) {
    const text = q.text.replace(/\n— [^\n]*$/, ''); const broadcast = /@(channel|here|everyone)\b/.test(text);
    const sv = jevSlackVerdict(q.key, await jev(jevSlackRequest({ id: q.key, who: who(q.text) ?? 'someone', text, direct: !broadcast, broadcast }, q.at)), !broadcast);
    if (sv) svc.judgments.record({ taskId: q.key, decision: 'slack', aiValue: sv.task ? 'task' : 'not', conf: sv.conf, engine: 'jev', probs: sv.probs });
  }
  return { key: q.key, title, body: body(q.text).slice(0, 2000), from: it.from, sender: it.sender, slack };
}
/** Judge the practice answers again (a new way of asking): Jev's record changes, the user's answers stay. */
export async function rejudgePractice(svc: Service, jev: JevAsk, myNames: string[] = []): Promise<number> {
  const items = svc.practiced(); let n = 0;
  const open = svc.listTasks().filter((t) => !t.parent_id && !['completed', 'cancelled', 'archived'].includes(t.status) && t.commitment !== 'declined').map((t) => ({ id: t.id, title: t.title }));
  const history = svc.decidedInbox(1000, true).map((h) => ({ id: h.id, title: h.title, text: body(h.text), from: h.integrationId ? FROM[h.integrationId] ?? null : null, decision: h.decision === 'task' ? 'accept' as const : 'decline' as const, senderKey: senderOf(h.integrationId, h.externalId, h.text)?.key ?? null }));
  await pool(items, 4, async (q) => {
    try {
      const title = q.text.split('\n')[0] ?? '';
      const it = { id: q.key, title, text: body(q.text), from: FROM[q.integrationId] ?? null, sender: who(q.text) };
      const iv = ruleFirst(it, myNames);
      if (iv) { svc.judgments.record({ taskId: q.key, decision: 'triage', aiValue: iv.kind, conf: iv.confidence, engine: 'rule' }); n++; return; }
      const ex = pickExamples([{ title, senderKey: senderOf(q.integrationId, q.externalId, q.text)?.key ?? null }], history.filter((h) => h.id !== q.key));
      const v = jevTriageVerdict(q.key, await jev(jevTriageRequest(it, ex, open.filter((o) => o.id !== q.key), q.at)), open.map((o) => o.id));
      if (v) { svc.judgments.record({ taskId: q.key, decision: 'triage', aiValue: v.dupOf ? 'unsure' : v.kind, conf: v.confidence, engine: 'jev', probs: v.probs ?? null }); n++; }
    } catch { /* next time */ }
  });
  return n;
}
/** The user's answer in practice. 'skip' takes it off the list without an answer. */
export function practiceAnswer(svc: Service, key: string, answer: 'task' | 'not' | 'skip'): void {
  svc.judgments.correct(key, 'triage', answer);
  svc.judgments.correct(key, 'slack', answer);
}

export async function backfillJudgments(svc: Service, jev: JevAsk, limit = 300, all = false, myNames: string[] = []): Promise<BackfillResult> {
  const res: BackfillResult = { judged: 0, failed: 0, triage: 0, slack: 0, project: 0, sub: 0 };
  const items = svc.decidedInbox(limit, all);
  // Every decided item (recorded or not) can be an example for the others.
  const history = svc.decidedInbox(1000, true).map((h) => ({ id: h.id, title: h.title, text: body(h.text), from: h.integrationId ? FROM[h.integrationId] ?? null : null, decision: h.decision === 'task' ? 'accept' as const : 'decline' as const, senderKey: senderOf(h.integrationId, h.externalId, h.text)?.key ?? null }));
  if (!items.length) return res;
  const open = svc.listTasks().filter((t) => !t.parent_id && !['completed', 'cancelled', 'archived'].includes(t.status) && t.commitment !== 'declined').map((t) => ({ id: t.id, title: t.title }));
  const pq = projectQuestion(svc.listProjects().map((p) => ({ id: p.id, name: p.name })), svc.courseNames());
  await pool(items, 4, async (q) => {
    try {
      const it = { id: q.id, title: q.title, text: body(q.text), from: q.integrationId ? FROM[q.integrationId] ?? null : null, sender: who(q.text) };
      // A calendar invite is settled by the rule, as in the app (recorded as the rule's verdict, not learned from).
      const iv = ruleFirst(it, myNames);
      if (iv) { svc.judgments.record({ taskId: q.id, decision: 'triage', aiValue: iv.kind, conf: iv.confidence, engine: 'rule' }); svc.judgments.correct(q.id, 'triage', q.decision); res.triage++; res.judged++; return; }
      const ex = pickExamples([{ title: q.title, senderKey: senderOf(q.integrationId, q.externalId, q.text)?.key ?? null }], history.filter((h) => h.id !== q.id));
      const ans = await jev(jevTriageRequest(it, ex, open.filter((o) => o.id !== q.id), q.createdAt, pq?.question));
      const v = jevTriageVerdict(q.id, ans, open.map((o) => o.id));
      if (!v) { res.failed++; return; }
      // Only the kind is learned from here: a duplicate link to a task that exists now may not have existed when the message came.
      svc.judgments.record({ taskId: q.id, decision: 'triage', aiValue: v.dupOf ? 'unsure' : v.kind, conf: v.confidence, engine: 'jev', probs: v.probs ?? null });
      if (v.sub) res.sub++;
      svc.judgments.correct(q.id, 'triage', q.decision); res.triage++;
      // The project the user put it in themselves is the answer for the project question.
      if (pq && q.decision === 'task' && q.projectBy === 'user') {
        const pv = jevSortVerdict(q.id, ans, pq.options);
        if (pv) { svc.judgments.record({ taskId: q.id, decision: 'project', aiValue: pv.project ?? 'none', conf: pv.confidence, engine: 'jev', probs: pv.probs ?? null }); svc.judgments.correct(q.id, 'project', q.projectId ?? 'none'); res.project++; }
      }
      // A Slack message: was it a request? (It passed the Slack judge to reach the inbox; the user's decision says whether it was right.)
      if (q.integrationId === 'int_slack') {
        // It reached the inbox because it mentioned the user or everyone: without @channel / @here it was a mention of the user.
        const text = q.text.replace(/\n— [^\n]*$/, ''); const broadcast = /@(channel|here|everyone)\b/.test(text);
        const sv = jevSlackVerdict(q.id, await jev(jevSlackRequest({ id: q.id, who: who(q.text) ?? 'someone', text, direct: !broadcast, broadcast }, q.createdAt)), !broadcast);
        if (sv) { svc.judgments.record({ taskId: q.id, decision: 'slack', aiValue: sv.task ? 'task' : 'not', conf: sv.conf, engine: 'jev', probs: sv.probs }); svc.judgments.correct(q.id, 'slack', q.decision); res.slack++; }
      }
      res.judged++;
    } catch { res.failed++; }
  });
  return res;
}
