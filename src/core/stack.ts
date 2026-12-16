/**
 * A small model stacked on Jev, trained on this user's own corrections (the method TypeSafe recommends: Jev's weights cannot be tuned).
 * Input: Jev's probability for each option. Output: what this user decides. A multinomial logistic regression, trained on this Mac;
 * nothing leaves it. It is used only once there are enough corrections (STACK_MIN) and only if, in cross-validation on those same
 * corrections, it gets clearly more right than Jev alone (STACK_GAIN). Otherwise Jev's answer stands.
 */
import type { Decision, LabeledRow } from './judgments';

/** The decisions whose Jev answer has a fixed set of options (the model needs the same inputs every time). */
/**
 * costly: the mistake that hurts (a real task dropped, something that matters taken for a light errand, a different event hiding a task).
 * The model is never used if it makes more of these than Jev, even when it is right more often overall.
 */
export const STACKABLE: Partial<Record<Decision, { options: string[]; labels: string[]; toLabel: (ai: string) => string; costly: (user: string, said: string) => boolean }>> = {
  triage: { options: ['task', 'not', 'unsure'], labels: ['task', 'not'], toLabel: (a) => (a === 'task' ? 'task' : 'not'), costly: (u, s) => u === 'task' && s === 'not' },
  slack: { options: ['task', 'not'], labels: ['task', 'not'], toLabel: (a) => a, costly: (u, s) => u === 'task' && s === 'not' },
  weight: { options: ['work', 'errand', 'life'], labels: ['work', 'errand', 'life'], toLabel: (a) => a, costly: (u, s) => u !== 'errand' && s === 'errand' },
  calendar: { options: ['same', 'different'], labels: ['same', 'different'], toLabel: (a) => a, costly: (u, s) => u === 'different' && s === 'same' },
};
/** Only the latest corrections are learned from, so a change in how the user decides is followed. */
export const STACK_WINDOW = 300;
/** Below STACK_MIN the cross-validation is still shown (as a preview), from this many corrections. */
export const STACK_PREVIEW = 20;
export const STACK_MIN = 50;
/** How much more the stacked model must get right than Jev (share of corrections, in cross-validation) before it is used. */
export const STACK_GAIN = 0.03;

export interface StackModel { decision: Decision; labels: string[]; options: string[]; w: number[][]; n: number; cvStack: number; cvJev: number; costlyStack: number; costlyJev: number;
  /** In cross-validation: corrections only the model got right, and only Jev got right. */ wins: number; losses: number; use: boolean; at: number }

/**
 * Jev's probabilities as model inputs, plus how sure Jev is overall (the highest probability) and each probability times it,
 * so the model can learn rules like "when Jev is unsure, it is work" (a plain linear model cannot).
 * Calendar answers name events (e0, e1…): "same" is everything but none.
 */
export function features(decision: Decision, probs: Record<string, number>): number[] {
  const spec = STACKABLE[decision]!;
  const base = decision === 'calendar' ? [1 - (probs.none ?? 0), probs.none ?? 0] : spec.options.map((o) => probs[o] ?? 0);
  const top = Math.max(...base), unsure = 1 - top;
  return [...base, top, ...base.map((b) => b * top), ...base.map((b) => b * unsure * unsure * 4), 1];
}
/**
 * How many more costly mistakes than Jev the model may make in cross-validation: none when Jev already makes some
 * (the simulation showed that a small allowance let noisy users' models drop more real tasks), one when Jev makes none.
 */
export const costlySlack = (costlyJev: number) => (costlyJev === 0 ? 1 : 0);
/**
 * Is the model's gain real, not luck? Paired count on the same corrections: `wins` where only the model was right, `losses` where only Jev was.
 * McNemar-style: wins − losses must be at least twice the square root of wins + losses (about 95%).
 */
export const realGain = (wins: number, losses: number) => wins > losses && wins - losses >= 2 * Math.sqrt(wins + losses);

function softmax(z: number[]): number[] { const m = Math.max(...z); const e = z.map((x) => Math.exp(x - m)); const s = e.reduce((a, b) => a + b, 0); return e.map((x) => x / s); }
export function predict(w: number[][], x: number[]): number[] { return softmax(w.map((row) => row.reduce((a, wi, i) => a + wi * x[i], 0))); }

/** Plain steepest-descent fitting with a little L2, so a few corrections cannot push the weights far. */
export function fit(xs: number[][], ys: number[], k: number, opts = { epochs: 400, lr: 0.5, l2: 0.01 }): number[][] {
  const d = xs[0].length; const w = Array.from({ length: k }, () => new Array(d).fill(0));
  for (let ep = 0; ep < opts.epochs; ep++) {
    const g = Array.from({ length: k }, () => new Array(d).fill(0));
    xs.forEach((x, n) => { const p = predict(w, x); for (let c = 0; c < k; c++) { const err = p[c] - (ys[n] === c ? 1 : 0); for (let i = 0; i < d; i++) g[c][i] += err * x[i]; } });
    for (let c = 0; c < k; c++) for (let i = 0; i < d; i++) w[c][i] -= opts.lr * (g[c][i] / xs.length + opts.l2 * w[c][i]);
  }
  return w;
}

/**
 * Trains on the latest corrections and decides whether to use the model: 5-fold cross-validation against Jev's own answer on the same rows.
 * Used only with STACK_MIN corrections or more, STACK_GAIN more right than Jev, and no more costly mistakes than Jev.
 * `preview`: from STACK_PREVIEW corrections, the numbers are worked out (to show) but the model is never used.
 */
export function trainStack(decision: Decision, rows: LabeledRow[], at = Date.now(), preview = false): StackModel | null {
  const spec = STACKABLE[decision]; if (!spec) return null;
  const usable = rows.filter((r) => r.probs && spec.labels.includes(r.userValue)).slice(-STACK_WINDOW);
  if (usable.length < (preview ? STACK_PREVIEW : STACK_MIN)) return null;
  const xs = usable.map((r) => features(decision, r.probs!)), ys = usable.map((r) => spec.labels.indexOf(r.userValue));
  let jevRight = 0, costlyJev = 0;
  for (const r of usable) { const s = spec.toLabel(r.aiValue); if (s === r.userValue) jevRight++; else if (spec.costly(r.userValue, s)) costlyJev++; }
  let stackRight = 0, costlyStack = 0, wins = 0, losses = 0; const K = 5;
  for (let f = 0; f < K; f++) {
    const tr = xs.map((_, i) => i).filter((i) => i % K !== f), te = xs.map((_, i) => i).filter((i) => i % K === f);
    if (new Set(tr.map((i) => ys[i])).size < 2) { for (const i of te) { const s = spec.toLabel(usable[i].aiValue); if (s === usable[i].userValue) stackRight++; else if (spec.costly(usable[i].userValue, s)) costlyStack++; } continue; } // one label only: no model, Jev stands
    const w = fit(tr.map((i) => xs[i]), tr.map((i) => ys[i]), spec.labels.length);
    for (const i of te) {
      const p = predict(w, xs[i]); const k = p.indexOf(Math.max(...p)); const jevOk = spec.toLabel(usable[i].aiValue) === usable[i].userValue;
      if (k === ys[i]) { stackRight++; if (!jevOk) wins++; } else { if (jevOk) losses++; if (spec.costly(usable[i].userValue, spec.labels[k])) costlyStack++; }
    }
  }
  const n = usable.length, cvStack = stackRight / n, cvJev = jevRight / n;
  const enough = !preview && n >= STACK_MIN && new Set(ys).size >= 2;
  return { decision, labels: spec.labels, options: spec.options, w: fit(xs, ys, spec.labels.length), n, cvStack, cvJev, costlyStack, costlyJev, wins, losses,
    use: enough && cvStack >= cvJev + STACK_GAIN && realGain(wins, losses) && costlyStack <= costlyJev + costlySlack(costlyJev), at };
}

/** The stacked answer for Jev's probabilities: the label and how likely the user is to agree with it. */
export function applyStack(m: StackModel, probs: Record<string, number>): { label: string; p: number } {
  const p = predict(m.w, features(m.decision, probs)); const i = p.indexOf(Math.max(...p));
  return { label: m.labels[i], p: p[i] };
}

/** One line per decision for the settings screen. */
export function stackStatus(decision: Decision, labeled: number, m: StackModel | undefined): string {
  if (!STACKABLE[decision]) return '対象外(Jev の答えの形が毎回違う、または Jev を使っていない)';
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  if (!m) return `記録 ${labeled}件(${STACK_MIN}件たまったら学習)`;
  if (m.n < STACK_MIN) return `記録 ${m.n}件(${STACK_MIN}件たまったら学習)。参考: いま学習すると Jev ${pc(m.cvJev)} → ${pc(m.cvStack)}`;
  if (m.use) return `学習済み・使用中(${m.n}件で、Jev ${pc(m.cvJev)} → ${pc(m.cvStack)})`;
  if (!realGain(m.wins, m.losses) && m.cvStack >= m.cvJev + STACK_GAIN) return `学習済み・未使用(${m.n}件では、Jev より良いのが偶然でないと言い切れない)`;
  if (m.costlyStack > m.costlyJev + costlySlack(m.costlyJev)) return `学習済み・未使用(大事なものを落とす間違いが Jev より多い: ${m.costlyJev}件 → ${m.costlyStack}件)`;
  return `学習済み・未使用(${m.n}件で、Jev ${pc(m.cvJev)} と差がない: ${pc(m.cvStack)})`;
}
