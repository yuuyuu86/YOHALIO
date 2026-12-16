/** Runs inbox triage over the candidates not judged yet. AI when given; otherwise the rules (which only act on exact duplicates and sender rules). */
import type { Service } from './service';
import { jevTriageRequest, jevTriageVerdict, jevSortVerdict, projectQuestion, jevProjectAnswers, pool as runPool, type JevAsk } from './jev';
import { addressee, salutedOther, namePieces } from './addressee';
import { aiTriagePrompt, parseAiTriage, ruleTriage, decide, inviteVerdict, senderOf, senderSuggestions, pickExamples, type TriageItem, type TriageVerdict, type TriageExample } from './triage';

export type Ask = (prompt: string) => Promise<string>;
export interface TriageRunResult { judged: number; accepted: number; declined: number; merged: number; kept: number }

export const FROM: Record<string, string> = { int_slack: 'Slack', int_gmail_gas: 'Gmail', int_mock: '手入力' };
export const body = (text: string) => text.split('\n').slice(1).join('\n').replace(/\n— [^\n]*$/, '').trim() || text;
export const who = (text: string) => /\n— ([^\n]*)$/.exec(text)?.[1] ?? null;

/** The AI never declines by itself: a missed request costs more than an extra task. Its "not a task" stays a one-click suggestion.
 * Only a rule the user set for a sender ("always decline") declines automatically. */
/** The AI never declines by itself; a sender rule the user set does, and so does a calendar invite (the event is on the calendar). */
const noAutoDecline = <D extends { action: string; by: string }>(d: D): D => (d.action === 'decline' && d.by !== 'sender' && d.by !== 'invite' ? { ...d, action: 'keep' } : d);

/** jev: Jev judges each item (fast, a choice); Codex (ai) then judges only what Jev could not answer. */
/** stack: the model trained on the user's corrections, when it is in use (null otherwise): it replaces Jev's kind with what this user would decide. */
export type Stacker = (decision: 'triage' | 'slack' | 'weight' | 'calendar', probs: Record<string, number>) => { label: string; p: number } | null;
/** me: the user's own mail address (learned from To headers), for the rule on mails written to someone else. */
export async function runTriage(svc: Service, opts: { ai: Ask | null; auto: boolean; now?: number; jev?: JevAsk | null; stack?: Stacker | null; me?: string | null; myNames?: string[] }): Promise<TriageRunResult> {
  const now = opts.now ?? Date.now();
  const res: TriageRunResult = { judged: 0, accepted: 0, declined: 0, merged: 0, kept: 0 };
  // Turning auto on also handles what was judged earlier and left as a suggestion.
  if (opts.auto) for (const t of svc.triageSuggested()) {
    const d = noAutoDecline(decide({ id: t.id, kind: (t.triage_kind ?? 'unsure') as TriageVerdict['kind'], confidence: t.triage_conf ?? 0, reason: t.triage_reason ?? '', dupOf: t.triage_dup }, null, true));
    if (d.action === 'keep' || !svc.applyTriage(t.id, d).ok) continue;
    res.judged++; if (d.action === 'accept') res.accepted++; else if (d.action === 'decline') res.declined++; else res.merged++;
  }
  const queue = svc.triageQueue();
  if (!queue.length) return res;
  const rules = new Map(svc.triageRules().filter((r) => r.action !== 'ask').map((r) => [r.key, r.action as 'accept' | 'decline']));
  const open = svc.listTasks().filter((t) => !t.parent_id && !['completed', 'cancelled', 'archived'].includes(t.status) && t.commitment !== 'declined').map((t) => ({ id: t.id, title: t.title }));
  // The user's past decisions; each batch is shown the ones closest to it (same sender, similar title).
  const history = svc.triageHistory(300).map((h) => ({ title: h.title, text: body(h.text), from: h.integrationId ? FROM[h.integrationId] ?? null : null, decision: h.decision, senderKey: senderOf(h.integrationId, h.externalId, h.text)?.key ?? null }));
  for (let i = 0; i < queue.length; i += 16) {
    const batch = queue.slice(i, i + 16);
    const items: TriageItem[] = batch.map((q) => ({ id: q.id, title: q.title, text: body(q.text), from: q.integrationId ? FROM[q.integrationId] ?? null : null, sender: who(q.text) }));
    // Candidates in the same batch can be duplicates of each other too: the earlier one is the original.
    const pool = [...open.filter((o) => !batch.some((b) => b.id === o.id)), ...batch.map((b) => ({ id: b.id, title: b.title }))];
    let vs: TriageVerdict[] | null = null;
    // Calendar invites are settled by the rule (no AI asked).
    // Mails written to someone else (the user only in CC or on a list) are left for the user, also by rule.
    const invites = new Map(items.flatMap((it) => { const q = batch.find((b) => b.id === it.id)!; const v = inviteVerdict(it) ?? (addressee(q.text, opts.me ?? null) === 'other' ? { id: it.id, kind: 'unsure' as const, confidence: 0.5, reason: 'ほかの人宛て(自分はCC・一斉送信)', dupOf: null }
      : it.from === 'Gmail' && salutedOther(it.text, namePieces(opts.myNames ?? [])) ? { id: it.id, kind: 'unsure' as const, confidence: 0.5, reason: 'ほかの人宛て(本文の宛名)', dupOf: null } : null); return v ? [[it.id, v] as const] : []; }));
    const ex = pickExamples(batch.map((q) => ({ title: q.title, senderKey: senderOf(q.integrationId, q.externalId, q.text)?.key ?? null })), history) as TriageExample[];
    if (opts.jev) {
      const ask = opts.jev; const ids = pool.map((p) => p.id);
      // One request per message: the project question rides along, and its answer waits for the project sort.
      const pq = projectQuestion(svc.listProjects().map((p) => ({ id: p.id, name: p.name })), svc.courseNames());
      const got = await runPool(items.filter((it) => !invites.has(it.id)), 4, async (it) => {
        try {
          const res = await ask(jevTriageRequest(it, ex, pool.filter((o) => o.id !== it.id), now, pq?.question));
          if (pq) { const pv = jevSortVerdict(it.id, res, pq.options); if (pv) jevProjectAnswers.set(it.id, pv); }
          const v = jevTriageVerdict(it.id, res, ids);
          // News about an existing task stays as it is; otherwise the user's own model has the last word when it is in use.
          const st = v && !v.dupOf && v.probs ? opts.stack?.('triage', v.probs) : null;
          return v && st ? { ...v, kind: st.label as TriageVerdict['kind'], confidence: st.p, stacked: true, reason: `学習: ${st.label === 'task' ? 'タスク' : 'タスクではない'} ${Math.round(st.p * 100)}%` } : v;
        } catch { return null; }
      });
      vs = got.filter((v): v is TriageVerdict => !!v);
    }
    const missing = items.filter((it) => !invites.has(it.id) && !(vs ?? []).some((v) => v.id === it.id));
    if (opts.ai && missing.length) { try { const more = parseAiTriage(await opts.ai(aiTriagePrompt(missing, ex, pool, now)), missing.map((m) => m.id), pool.map((p) => p.id)) ?? []; vs = [...(vs ?? []), ...more]; } catch { /* rules */ } }
    const rulesV = new Map(ruleTriage(items, pool).map((v) => [v.id, v]));
    const byId = new Map((vs ?? []).map((v) => [v.id, v]));
    for (const q of batch) {
      // A duplicate must point at something older than itself.
      const inv = invites.get(q.id);
      if (inv) {
        const d = inv.kind === 'not' && (opts.auto) ? { action: 'decline' as const, by: 'invite' as const, reason: inv.reason, confidence: inv.confidence, dupOf: null, kind: inv.kind } : { action: 'keep' as const, by: 'invite' as const, reason: inv.reason, confidence: inv.confidence, dupOf: null, kind: inv.kind };
        if (svc.applyTriage(q.id, d).ok) { res.judged++; if (d.action === 'decline') res.declined++; else res.kept++; }
        continue;
      }
      let v = byId.get(q.id) ?? rulesV.get(q.id)!;
      if (v.dupOf) { const bi = batch.findIndex((b) => b.id === v.dupOf); if (bi >= batch.indexOf(q)) v = { ...v, dupOf: null }; }
      if (!opts.ai && !opts.jev && v.dupOf === null && v.confidence >= 0.85) v = { ...v, confidence: 0.6 }; // the rules alone never act, except on exact duplicates
      const s = senderOf(q.integrationId, q.externalId, q.text);
      const d0 = noAutoDecline(decide(v, s ? rules.get(s.key) ?? null : null, opts.auto || !!(s && rules.get(s.key))));
      // Only the AI's own verdicts count as 'ai' (they are what the agreement record measures).
      const d = d0.by === 'ai' && !byId.has(q.id) ? { ...d0, by: 'rule' as const } : d0;
      const r = svc.applyTriage(q.id, { ...d, reason: d.reason });
      if (!r.ok) continue;
      res.judged++;
      // The AI's own verdicts go into the record the user's decisions are measured against.
      if (byId.has(q.id)) {
        const engine = v.stacked ? 'stack' as const : v.engine === 'jev' ? 'jev' as const : 'codex' as const;
        svc.judgments.record({ taskId: q.id, decision: 'triage', aiValue: v.kind, conf: v.confidence, engine, probs: v.probs ?? null }, now);
        if (v.dupOf) svc.judgments.record({ taskId: q.id, decision: 'dup', aiValue: v.dupOf, conf: v.confidence, engine }, now);
      }
      if (d.action === 'accept') res.accepted++; else if (d.action === 'decline') res.declined++; else if (d.action === 'merge') res.merged++; else res.kept++;
    }
  }
  return res;
}

/** "This sender is always declined: do that automatically?" — from the user's own last decisions, once per sender. */
export function suggestions(svc: Service) {
  const skip = new Set(svc.triageRules().map((r) => r.key));
  const hist = svc.triageHistory(200).flatMap((h) => { const s = senderOf(h.integrationId, h.externalId, h.text); return s ? [{ ...s, decision: h.decision }] : []; });
  return senderSuggestions(hist, skip).slice(0, 2);
}
