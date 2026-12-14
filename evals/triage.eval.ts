/**
 * Inbox triage evaluation. `npm run eval:triage` (rules + recorded AI answers), `npm run eval:triage -- ai` (asks Codex now and records).
 * "dev" and "holdout" were both seen while fixing the prompt (holdout errors were looked at after the first run, so it is no longer clean).
 * "fresh" cases were written after the last prompt change and never tuned on: the honest number.
 * Writes docs/evals/triage.md / .json. Auto-handling is on by default only if the AI meets the bar on both sets (see BAR).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { aiTriagePrompt, parseAiTriage, ruleTriage, decide, type TriageVerdict, type TriageItem } from '../src/core/triage';
import { codexRun } from '../src/main/integrations';

type Case = { id: string; set: 'dev' | 'holdout' | 'fresh'; from: string; sender: string; title: string; text: string; want: 'task' | 'not' | 'unsure'; dup?: string };
const cases: Case[] = readFileSync('fixtures/triage/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const open: { id: string; title: string }[] = JSON.parse(readFileSync('fixtures/triage/open.json', 'utf8'));
const REPLAY = 'fixtures/triage/ai-replay.json';
const NOW = Date.parse('2026-12-14T09:00:00+09:00');
const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
/** Auto-handling may be on by default only when, on every set: what it handles is ≥95% right, and it never throws away a real task. */
export const BAR = { precision: 0.95, costly: 0 };

const items = (cs: Case[]): TriageItem[] => cs.map((c) => ({ id: c.id, title: c.title, text: c.text, from: c.from, sender: c.sender }));
type Outcome = 'right' | 'safe' | 'wrong' | 'costly';
/** right: handled correctly. safe: left for the user. wrong: handled the wrong way (extra task, missed merge). costly: a task thrown away. */
function grade(c: Case, v: TriageVerdict | undefined): { outcome: Outcome; action: string } {
  if (!v) return { outcome: 'safe', action: 'なし' };
  const d = decide(v, null, true);
  if (d.action === 'keep') return { outcome: 'safe', action: '残す' };
  if (c.want === 'task') {
    if (d.action === 'decline') return { outcome: 'costly', action: '見送り' };
    if (c.dup) return d.action === 'merge' && d.dupOf === c.dup ? { outcome: 'right', action: `まとめる→${d.dupOf}` } : { outcome: 'wrong', action: d.action === 'merge' ? `まとめる→${d.dupOf}` : '追加(重複)' };
    return d.action === 'accept' ? { outcome: 'right', action: '追加' } : { outcome: 'wrong', action: `まとめる→${d.dupOf}` };
  }
  if (c.want === 'not') return d.action === 'decline' ? { outcome: 'right', action: '見送り' } : { outcome: 'wrong', action: d.action === 'accept' ? '追加' : 'まとめる' };
  return { outcome: 'wrong', action: d.action === 'decline' ? '見送り' : d.action === 'accept' ? '追加' : 'まとめる' };
}
type M = { judge: string; set: string; total: number; handled: number; right: number; wrong: number; costly: number; precision: number; coverage: number };
function metrics(judge: string, set: string, cs: Case[], vs: TriageVerdict[]): { m: M; rows: string[] } {
  const by = new Map(vs.map((v) => [v.id, v])); const rows: string[] = [];
  let handled = 0, right = 0, wrong = 0, costly = 0;
  for (const c of cs) {
    const g = grade(c, by.get(c.id));
    if (g.outcome !== 'safe') handled++;
    if (g.outcome === 'right') right++; else if (g.outcome === 'wrong') wrong++; else if (g.outcome === 'costly') costly++;
    if (g.outcome === 'wrong' || g.outcome === 'costly') rows.push(`| ${judge} | ${c.id} | ${c.title} | ${c.want}${c.dup ? `(${c.dup})` : ''} | ${g.action} | ${by.get(c.id)?.reason ?? ''} |`);
  }
  return { m: { judge, set, total: cs.length, handled, right, wrong, costly, precision: handled ? right / handled : 1, coverage: right / cs.length }, rows };
}

async function aiLive(): Promise<{ raw: string; ids: string[] }[]> {
  const out: { raw: string; ids: string[] }[] = [];
  for (let i = 0; i < cases.length; i += 16) { const b = cases.slice(i, i + 16); out.push({ ids: b.map((c) => c.id), raw: await codexRun(aiTriagePrompt(items(b), [], open, NOW), 300_000) }); }
  return out;
}

describe('triage judges', () => {
  it('scores rules and AI on dev and holdout', async () => {
    const judges: [string, TriageVerdict[]][] = [['ルール', ruleTriage(items(cases), open)]];
    let rec: { raw: string; ids: string[] }[] | null = null;
    if (args.includes('ai')) { rec = await aiLive(); writeFileSync(REPLAY, JSON.stringify({ recordedAt: new Date().toISOString(), batches: rec }, null, 1) + '\n'); }
    else if (existsSync(REPLAY)) rec = JSON.parse(readFileSync(REPLAY, 'utf8')).batches;
    if (rec) judges.push(['AI(Codex)', rec.flatMap((b) => parseAiTriage(b.raw, b.ids, open.map((o) => o.id)) ?? [])]);
    const ms: M[] = []; const bad: string[] = [];
    for (const [name, vs] of judges) for (const set of ['dev', 'holdout', 'fresh'] as const) { const r = metrics(name, set, cases.filter((c) => c.set === set), vs); ms.push(r.m); bad.push(...r.rows); }
    const ai = ms.filter((m) => m.judge.startsWith('AI'));
    const pass = ai.length === 3 && ai.every((m) => m.precision >= BAR.precision && m.costly <= BAR.costly);
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/triage.json', JSON.stringify({ at: new Date().toISOString(), bar: BAR, pass, metrics: ms }, null, 1) + '\n');
    writeFileSync('docs/evals/triage.md', [
      '# 受信箱の自動仕分け: 評価', '',
      `基準: 自動で仕分けたものの正しさ ${pct(BAR.precision)} 以上、本当のタスクを見送った件数 ${BAR.costly} 件。両方のセットで満たしたときだけ、自動仕分けを最初からオンにする。`, '',
      `結果: **${pass ? '基準を満たした(自動仕分けを既定でオン)' : '基準に届かない(提案だけ)'}**`, '',
      '| 判定 | セット | 件数 | 自動で仕分け | 正しい | 間違い | タスクを見送った | 正しさ | 自動で片付いた割合 |', '|---|---|---|---|---|---|---|---|---|',
      ...ms.map((m) => `| ${m.judge} | ${m.set} | ${m.total} | ${m.handled} | ${m.right} | ${m.wrong} | ${m.costly} | ${pct(m.precision)} | ${pct(m.coverage)} |`), '',
      '## 間違えた例', '', '| 判定 | id | 件名 | 正解 | した処理 | 理由 |', '|---|---|---|---|---|---|', ...bad, '',
    ].join('\n'));
    for (const m of ms.filter((m) => m.judge === 'ルール')) expect(m.costly).toBe(0); // the rules never throw a task away
  });
});
