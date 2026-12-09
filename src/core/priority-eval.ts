/**
 * Evaluation harness for priority judges. A judge takes resolved cases and returns a level per case;
 * this scores it against the hand-made answers in fixtures/priority/cases.jsonl.
 */
import { autoPriority, type PriInput, type PriResult } from './priority';

export type Level = PriResult['level'];
export const LEVELS: Level[] = ['高', '中', '低'];
export interface EvalCase { id: string; set?: 'dev' | 'holdout'; cat: string; title: string; source?: string; provider?: string; due?: string; status?: string; expected: Level; note?: string }
export interface Prediction { id: string; level: Level; reason: string }
export interface Metrics {
  judge: string; total: number; correct: number; accuracy: number;
  /** 高 judged 低 or 低 judged 高: the costly mistakes. */
  severe: number;
  confusion: Record<Level, Record<Level, number>>; // expected -> predicted
  perLevel: Record<Level, { precision: number; recall: number }>;
  perCat: Record<string, { total: number; correct: number }>;
  /** dev = cases the rules and prompt were written against; holdout = added later, never used to tune. */
  perSet: Record<string, { total: number; correct: number; severe: number }>;
  misses: { id: string; set: string; cat: string; title: string; expected: Level; got: Level; reason: string; note?: string }[];
  missing: string[]; // cases the judge gave no answer for
}

/** The fixed "now" of the dataset: 2026-12-09 (Wed) 10:00 local time. */
export const EVAL_NOW = new Date(2026, 11, 9, 10, 0).getTime();

/** `+Nd`, `+Nd HH:MM`, `-Nd HH:MM` relative to EVAL_NOW's day. */
export function resolveDue(due: string | undefined, now = EVAL_NOW): number | null {
  if (!due) return null;
  const m = /^([+-]\d+)d(?: (\d{1,2}):(\d{2}))?$/.exec(due.trim());
  if (!m) throw new Error(`bad due: ${due}`);
  const d = new Date(now); d.setDate(d.getDate() + Number(m[1]));
  if (m[2]) d.setHours(Number(m[2]), Number(m[3]), 0, 0); else d.setHours(23, 59, 0, 0);
  return d.getTime();
}
export const toPriInput = (c: EvalCase, now = EVAL_NOW): PriInput => ({ title: c.title, source_text: c.source ?? null, due_at: resolveDue(c.due, now), status: c.status ?? 'ready', created_by: c.provider === 'classroom' ? 'classroom_sync' : null });

export const ruleJudge = (cases: EvalCase[], now = EVAL_NOW): Prediction[] =>
  cases.map((c) => { const r = autoPriority(toPriInput(c, now), now); return { id: c.id, level: r.level, reason: r.reasons.join('、') }; });

export function score(judge: string, cases: EvalCase[], preds: Prediction[]): Metrics {
  const by = new Map(preds.map((p) => [p.id, p]));
  const z = () => ({ 高: 0, 中: 0, 低: 0 });
  const confusion = { 高: z(), 中: z(), 低: z() } as Metrics['confusion'];
  const perCat: Metrics['perCat'] = {}; const perSet: Metrics['perSet'] = {}; const misses: Metrics['misses'] = []; const missing: string[] = [];
  let correct = 0, severe = 0;
  for (const c of cases) {
    const p = by.get(c.id); const pc = (perCat[c.cat] ??= { total: 0, correct: 0 }); pc.total++;
    const ps = (perSet[c.set ?? 'dev'] ??= { total: 0, correct: 0, severe: 0 }); ps.total++;
    if (!p) { missing.push(c.id); continue; }
    confusion[c.expected][p.level]++;
    if (p.level === c.expected) { correct++; pc.correct++; ps.correct++; continue; }
    if ((c.expected === '高' && p.level === '低') || (c.expected === '低' && p.level === '高')) { severe++; ps.severe++; }
    misses.push({ id: c.id, set: c.set ?? 'dev', cat: c.cat, title: c.title, expected: c.expected, got: p.level, reason: p.reason, note: c.note });
  }
  const perLevel = Object.fromEntries(LEVELS.map((l) => {
    const tp = confusion[l][l]; const predicted = LEVELS.reduce((s, e) => s + confusion[e][l], 0); const actual = LEVELS.reduce((s, g) => s + confusion[l][g], 0);
    return [l, { precision: predicted ? tp / predicted : 0, recall: actual ? tp / actual : 0 }];
  })) as Metrics['perLevel'];
  return { judge, total: cases.length, correct, accuracy: cases.length ? correct / cases.length : 0, severe, confusion, perLevel, perCat, perSet, misses, missing };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
export function report(ms: Metrics[]): string {
  const out: string[] = ['# 優先度判定の評価', '', `データ: fixtures/priority/cases.jsonl(${ms[0]?.total ?? 0}件、基準 2026-12-09 10:00)`, ''];
  const set = (m: Metrics, k: string) => { const v = m.perSet[k]; return v ? `${pct(v.correct / v.total)}(${v.correct}/${v.total})` : '-'; };
  out.push('| 判定 | 全体 | 調整に使った例(dev) | 未見の例(holdout) | 重大な取り違え(高⇔低) | 答えなし |', '|---|---|---|---|---|---|');
  for (const m of ms) out.push(`| ${m.judge} | ${pct(m.accuracy)}(${m.correct}/${m.total}) | ${set(m, 'dev')} | ${set(m, 'holdout')} | ${m.severe} | ${m.missing.length} |`);
  out.push('', '未見の例(holdout)は、ルールと AI への指示を書いた後に追加したもので、調整には使いません。本当の精度の目安はこちらです。');
  for (const m of ms) {
    out.push('', `## ${m.judge}`, '', '取り違えの表(行が正解、列が判定)', '', '| 正解＼判定 | 高 | 中 | 低 | 再現率 |', '|---|---|---|---|---|');
    for (const e of LEVELS) out.push(`| ${e} | ${LEVELS.map((g) => m.confusion[e][g]).join(' | ')} | ${pct(m.perLevel[e].recall)} |`);
    out.push(`| 適合率 | ${LEVELS.map((g) => pct(m.perLevel[g].precision)).join(' | ')} | |`);
    out.push('', '分類ごと', '', '| 分類 | 正解 |', '|---|---|');
    for (const [k, v] of Object.entries(m.perCat)) out.push(`| ${k} | ${v.correct}/${v.total} |`);
    if (m.misses.length) {
      out.push('', '外れた件', '', '| id | タイトル | 正解 | 判定 | 判定の理由 | 正解の理由 |', '|---|---|---|---|---|---|');
      for (const x of m.misses) out.push(`| ${x.id}${x.set === 'holdout' ? '(未見)' : ''} | ${x.title} | ${x.expected} | ${x.got} | ${x.reason} | ${x.note ?? ''} |`);
    }
  }
  return out.join('\n') + '\n';
}
