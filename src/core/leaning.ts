/**
 * What the AI left for the user is not all alike. This splits it into "decide" and "probably not needed", and says why in plain words.
 * On the user's own 44 judged items, none of the 19 where Jev leaned under 40% to "task" was one (2026-12-22);
 * above that the leaning does not tell (about half were), so those all stay in "decide".
 * It only groups and explains: nothing is declined without the user.
 */
export interface LeanInput {
  triage_at?: number | null; triage_kind?: string | null; triage_reason?: string | null; triage_dup?: string | null; triage_sub?: number | null;
  triage_probs?: string | null; scheduled_at?: number | null; scheduled_end?: number | null; arrived_at?: number | null;
}
export type LeanGroup = 'decide' | 'maybe_not';
export const LEAN_NOT = 0.4;

/** Jev's P(task) against P(not), leaving "unsure" out. Null without probabilities. */
export function leanOf(probs: string | null | undefined): number | null {
  if (!probs) return null;
  try { const p = JSON.parse(probs) as Record<string, number>; const t = Number(p.task) || 0, n = Number(p.not) || 0; return t + n > 0 ? t / (t + n) : null; } catch { return null; }
}

export function leaning(t: LeanInput, now = Date.now()): { group: LeanGroup; why: string } {
  if (!t.triage_at) return { group: 'decide', why: 'これから判定' };
  const r = t.triage_reason ?? '';
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
  // Related to a task that is already there: always worth a look.
  if (t.triage_dup) return { group: 'decide', why: t.triage_sub ? 'いまあるタスクの一部かも' : 'いまあるタスクの続報かも' };
  const end = t.scheduled_end ?? t.scheduled_at;
  if (end && end < day0.getTime()) return { group: 'maybe_not', why: '日時が過ぎています' };
  if (r.includes('その場で済む連絡')) {
    // "Bring a helmet tomorrow" still counts the next day, so only after a full day in between.
    const old = !end && !!t.arrived_at && t.arrived_at < day0.getTime() - 86_400_000;
    return old ? { group: 'maybe_not', why: '当日の連絡(もう過ぎています)' } : { group: 'decide', why: 'その場で済む連絡' };
  }
  if (r.includes('ほかの人宛て')) return { group: 'maybe_not', why: 'ほかの人宛て' };
  if (r.includes('返事すべきか分からない')) return { group: 'decide', why: '自分が返事するものか不明' };
  if (r.includes('準備や返事の頼み')) return { group: 'decide', why: '招待に準備の頼みがあります' };
  const l = leanOf(t.triage_probs);
  if (t.triage_kind === 'not' || (l !== null && l < LEAN_NOT)) return { group: 'maybe_not', why: '頼みごとではなさそう' };
  return { group: 'decide', why: l !== null && l >= 0.6 ? 'タスクかも' : '判断がつきません' };
}
