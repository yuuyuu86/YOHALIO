/**
 * Automatic priority: a rule-based score 0–100 with the reasons behind it, so the user can see why.
 * A priority the user set by hand always wins; this only fills in when none is set.
 * Rules are checked by fixtures/priority_cases.jsonl (tests/priority.test.ts, `npm run eval:priority`).
 */
export interface PriInput {
  title: string; source_text?: string | null; due_at?: number | null; due_date?: string | null;
  status?: string; created_by?: string | null;
}
export interface PriResult { score: number; level: '高' | '中' | '低'; reasons: string[] }

const URGENT = /至急|大至急|急ぎで|お急ぎ|今日中|本日中|すぐに|ASAP|urgent/i;
const RELAXED = /急ぎません|急ぎではない|いつでも|時間があれば|余裕があれば|お手すきの|任意/;
const DAY = 86_400_000;

export const levelOf = (p: number): PriResult['level'] => (p >= 70 ? '高' : p <= 30 ? '低' : '中');

/** When the task is due, in ms: a time if known, else the end of the due day. */
export function dueMs(t: PriInput): number | null {
  if (t.due_at) return t.due_at;
  if (t.due_date) { const [y, m, d] = t.due_date.split('-').map(Number); return new Date(y, m - 1, d, 23, 59).getTime(); }
  return null;
}

export function autoPriority(t: PriInput, now = Date.now()): PriResult {
  let score = 50; const reasons: string[] = [];
  const add = (n: number, why: string) => { score += n; reasons.push(why); };
  const due = dueMs(t);
  if (due !== null) {
    const today0 = new Date(now); today0.setHours(0, 0, 0, 0);
    const days = Math.floor((due - today0.getTime()) / DAY); // 0 = today, 1 = tomorrow
    if (due < now) add(35, '期限を過ぎている');
    else if (days <= 0) add(30, '今日が期限');
    else if (days === 1) add(15, '明日が期限');
    else if (days <= 3) add(10, '3日以内に期限');
    else if (days >= 14) add(-10, '期限まで2週間以上');
  }
  const text = `${t.title}\n${t.source_text ?? ''}`;
  // 「急ぎではない」 contains 「急ぎで」: the relaxed wording is checked first.
  if (RELAXED.test(text)) add(-25, '急ぎではないと書かれている');
  else if (URGENT.test(text)) add(20, '急ぎと書かれている');
  if (t.status === 'in_progress') add(5, '作業中');
  score = Math.max(5, Math.min(95, score));
  return { score, level: levelOf(score), reasons: reasons.length ? reasons : ['特に急ぐ理由はない'] };
}
