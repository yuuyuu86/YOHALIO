import { z } from 'zod';

/** Mirrors schemas/manager-decision.schema.json. AI output is untrusted: parse strictly, then apply policy. */
const Certainty = z.enum(['unknown', 'inferred', 'confirmed']);
export const ManagerDecision = z.strictObject({
  action: z.enum(['ignore', 'create_candidate', 'propose_internal_update', 'propose_delegation', 'request_review']),
  sourceIds: z.array(z.string()).refine((a) => new Set(a).size === a.length, 'sourceIds must be unique'),
  reason: z.string().min(1),
  certainty: Certainty,
  task: z.strictObject({
    title: z.string().min(1),
    commitment: z.enum(['proposed', 'accepted', 'declined', 'not_required', 'unknown']),
    executionType: z.enum(['human', 'agent', 'hybrid', 'unknown']),
    deadline: z.strictObject({ raw: z.string().nullable(), iso: z.string().nullable(), certainty: Certainty }),
    estimatedMinutes: z.number().int().min(1).nullable(),
    completionCriteria: z.array(z.string()),
  }).nullable(),
  requiredTools: z.array(z.string()).refine((a) => new Set(a).size === a.length, 'requiredTools must be unique'),
}).superRefine((d, ctx) => {
  if (d.action === 'ignore' && d.task !== null) ctx.addIssue({ code: 'custom', message: 'ignore must have null task' });
  if (d.action === 'create_candidate' && d.task === null) ctx.addIssue({ code: 'custom', message: 'create_candidate needs a task' });
});
export type ManagerDecision = z.infer<typeof ManagerDecision>;

/** Tools the Manager may even request. Side-effecting ones still go through the approval gate. */
export const TOOL_ALLOWLIST = new Set(['read_source', 'draft_document', 'web_research', 'send_message']);
export const SIDE_EFFECT_TOOLS = new Set(['send_message']);

export type Validated = { ok: true; decision: ManagerDecision; downgrades: string[]; needsApproval: string[] } | { ok: false; error: string };

export function validateDecision(raw: unknown): Validated {
  const p = ManagerDecision.safeParse(raw);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'invalid' };
  const d = structuredClone(p.data); const downgrades: string[] = [];
  const bad = d.requiredTools.find((t) => !TOOL_ALLOWLIST.has(t));
  if (bad) return { ok: false, error: `許可されていないツール: ${bad}` };
  if (d.task) {
    // The AI may not mark a request as accepted/confirmed without a source; unknown stays unknown.
    if (d.task.commitment === 'accepted' && (d.certainty !== 'confirmed' || d.sourceIds.length === 0)) { d.task.commitment = 'proposed'; downgrades.push('commitment: accepted -> proposed(根拠不足)'); }
    if (d.task.deadline.certainty === 'confirmed' && d.sourceIds.length === 0) { d.task.deadline.certainty = 'inferred'; downgrades.push('deadline: confirmed -> inferred(出典なし)'); }
    if (d.task.executionType === 'agent' && d.task.commitment !== 'accepted') downgrades.push('agent実行はタスクに追加した後のみ');
  }
  return { ok: true, decision: d, downgrades, needsApproval: d.requiredTools.filter((t) => SIDE_EFFECT_TOOLS.has(t)) };
}
