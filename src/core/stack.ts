/**
 * A small model stacked on Jev, trained on this user's own corrections (the method TypeSafe recommends: Jev's weights cannot be tuned).
 * Input: Jev's probability for each option. Output: what this user decides. A multinomial logistic regression, trained on this Mac;
 * nothing leaves it. It is used only once there are enough corrections (STACK_MIN) and only if, in cross-validation on those same
 * corrections, it gets clearly more right than Jev alone (STACK_GAIN). Otherwise Jev's answer stands.
 */
import type { Decision, LabeledRow } from './judgments';

/** The decisions whose Jev answer has a fixed set of options (the model needs the same inputs every time). */
export const STACKABLE: Partial<Record<Decision, { options: string[]; labels: string[]; toLabel: (ai: string) => string }>> = {
  triage: { options: ['task', 'not', 'unsure'], labels: ['task', 'not'], toLabel: (a) => (a === 'task' ? 'task' : 'not') },
  slack: { options: ['task', 'not'], labels: ['task', 'not'], toLabel: (a) => a },
  weight: { options: ['work', 'errand', 'life'], labels: ['work', 'errand', 'life'], toLabel: (a) => a },
  calendar: { options: ['same', 'different'], labels: ['same', 'different'], toLabel: (a) => a },
};
export const STACK_MIN = 50;
/** How much more the stacked model must get right than Jev (share of corrections, in cross-validation) before it is used. */
export const STACK_GAIN = 0.03;

export interface StackModel { decision: Decision; labels: string[]; options: string[]; w: number[][]; n: number; cvStack: number; cvJev: number; use: boolean; at: number }

/** Jev's probabilities as model inputs. Calendar answers name events (e0, e1…): "same" is everything but none. */
export function features(decision: Decision, probs: Record<string, number>): number[] {
  const spec = STACKABLE[decision]!;
  if (decision === 'calendar') { const none = probs.none ?? 0; return [1 - none, none, 1]; }
  return [...spec.options.map((o) => probs[o] ?? 0), 1];
}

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

/** Trains on the rows and decides whether to use the model (5-fold cross-validation against Jev's own answer). */
export function trainStack(decision: Decision, rows: LabeledRow[], at = Date.now()): StackModel | null {
  const spec = STACKABLE[decision]; if (!spec) return null;
  const usable = rows.filter((r) => r.probs && spec.labels.includes(r.userValue));
  if (usable.length < STACK_MIN) return null;
  const xs = usable.map((r) => features(decision, r.probs!)), ys = usable.map((r) => spec.labels.indexOf(r.userValue));
  const jevRight = usable.filter((r) => spec.toLabel(r.aiValue) === r.userValue).length;
  let stackRight = 0; const K = 5;
  for (let f = 0; f < K; f++) {
    const tr = xs.map((_, i) => i).filter((i) => i % K !== f), te = xs.map((_, i) => i).filter((i) => i % K === f);
    const w = fit(tr.map((i) => xs[i]), tr.map((i) => ys[i]), spec.labels.length);
    for (const i of te) { const p = predict(w, xs[i]); if (p.indexOf(Math.max(...p)) === ys[i]) stackRight++; }
  }
  const cvStack = stackRight / usable.length, cvJev = jevRight / usable.length;
  return { decision, labels: spec.labels, options: spec.options, w: fit(xs, ys, spec.labels.length), n: usable.length, cvStack, cvJev, use: cvStack >= cvJev + STACK_GAIN, at };
}

/** The stacked answer for Jev's probabilities: the label and how likely the user is to agree with it. */
export function applyStack(m: StackModel, probs: Record<string, number>): { label: string; p: number } {
  const p = predict(m.w, features(m.decision, probs)); const i = p.indexOf(Math.max(...p));
  return { label: m.labels[i], p: p[i] };
}

/** One line per decision for the settings screen. */
export function stackStatus(decision: Decision, labeled: number, m: StackModel | undefined): string {
  if (!STACKABLE[decision]) return '対象外(Jev の答えの形が毎回違う、または Jev を使っていない)';
  if (!m) return `記録 ${labeled}件(${STACK_MIN}件たまったら学習)`;
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  return m.use ? `学習済み・使用中(${m.n}件で、Jev ${pc(m.cvJev)} → ${pc(m.cvStack)})` : `学習済み・未使用(${m.n}件で、Jev ${pc(m.cvJev)} と差がない: ${pc(m.cvStack)})`;
}
