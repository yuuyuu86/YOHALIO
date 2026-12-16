/**
 * Inbox triage evaluation. `npm run eval:triage` (rules + recorded AI answers), `npm run eval:triage -- ai` (asks Codex now and records).
 * "dev" and "holdout" were both seen while fixing the prompt (holdout errors were looked at after the first run, so it is no longer clean).
 * "fresh" cases were written after the last prompt change and never tuned on: the honest number.
 * Writes docs/evals/triage.md / .json. Auto-handling is on by default only if the AI meets the bar on both sets (see BAR).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { aiTriagePrompt, parseAiTriage, ruleTriage, decide, inviteVerdict, type TriageVerdict, type TriageItem } from '../src/core/triage';
import { codexRun } from '../src/main/integrations';
import { jevTriageRequest, jevTriageVerdict, pool } from '../src/core/jev';
import { jevEval } from './jev-client';
import { salutedOther, namePieces } from '../src/core/addressee';
/** The made-up user of the examples (the greeting rule needs a name). */
const EVAL_NAME = namePieces(['Yamada Taro 山田太郎']);
const JEV_REPLAY = 'fixtures/triage/jev-replay.json';

type Case = { id: string; set: 'dev' | 'holdout' | 'fresh' | 'train' | 'final' | 'hard' | 'final2' | 'final3' | 'finalj' | 'finalj2' | 'finalh' | 'reply' | 'finalr' | 'sub' | 'finalsub' | 'finalr2' | 'finalr3' | 'day' | 'finalday' | 'greet' | 'finalgreet' | 'finalbroad' | 'finalnotice' | 'finalphish' | 'finalpat'; from: string; sender: string; title: string; text: string; want: 'task' | 'not' | 'unsure'; dup?: string };
const all: Case[] = readFileSync('fixtures/triage/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
/** The final set is sealed: it is only asked and scored with `-- final`, once tuning is over. */
const SEALED = !(process.env.EVAL_ARGS ?? '').includes('final');
const cases = SEALED ? all.filter((c) => !c.set.startsWith('final')) : all;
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

function calib(vs: TriageVerdict[]): string[] {
  const by = new Map(cases.filter((c) => c.set !== 'final').map((c) => [c.id, c]));
  const ok = (v: TriageVerdict, c: Case) => v.dupOf ? c.dup === v.dupOf : v.kind === 'task' ? c.want === 'task' && !c.dup : v.kind === 'not' ? c.want === 'not' : false;
  return (['task', 'not', 'dup'] as const).map((k) => {
    const sel = vs.filter((v) => by.has(v.id) && (k === 'dup' ? !!v.dupOf : !v.dupOf && v.kind === k));
    const cell = (t: number) => { const xs = sel.filter((v) => v.confidence >= t); return xs.length ? `${Math.round(100 * xs.filter((v) => ok(v, by.get(v.id)!)).length / xs.length)}% (${xs.length})` : '-'; };
    return `| ${k === 'task' ? '追加' : k === 'not' ? '見送り' : 'まとめる'} | ${cell(0.8)} | ${cell(0.85)} | ${cell(0.9)} | ${cell(0.95)} |`;
  });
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
    if (args.includes('ai')) { rec = await aiLive(); if (SEALED && existsSync(REPLAY)) { const old = JSON.parse(readFileSync(REPLAY, 'utf8')).batches as { raw: string; ids: string[] }[]; rec.push(...old.filter((b) => b.ids.every((id) => (all.find((c) => c.id === id)?.set ?? '').startsWith('final')))); } writeFileSync(REPLAY, JSON.stringify({ recordedAt: new Date().toISOString(), batches: rec }, null, 1) + '\n'); }
    else if (existsSync(REPLAY)) rec = JSON.parse(readFileSync(REPLAY, 'utf8')).batches;
    // Jev: `-- jev` asks it now (needs TYPESAFE_API_KEY in your shell) and records its answers; otherwise the recorded ones.
    let jrec: Record<string, unknown> | null = null;
    if (args.includes('jev')) { jrec = existsSync(JEV_REPLAY) ? JSON.parse(readFileSync(JEV_REPLAY, 'utf8')).answers : {}; const got = await pool(cases, 6, async (c) => [c.id, await jevEval(jevTriageRequest(items([c])[0], [], open, NOW)).catch((e) => ({ error: String(e) }))] as const); for (const [id, a] of got) jrec![id] = a; writeFileSync(JEV_REPLAY, JSON.stringify({ at: new Date().toISOString(), answers: jrec }, null, 1) + '\n'); }
    else if (existsSync(JEV_REPLAY)) jrec = JSON.parse(readFileSync(JEV_REPLAY, 'utf8')).answers;
    // As in the app: calendar invites are settled by the rule before any AI is asked.
    const invite = (vs: TriageVerdict[]) => { const by = new Map(vs.map((v) => [v.id, v])); return cases.flatMap((c) => { const it0 = items([c])[0] as TriageItem & { sender?: string }; const iv = inviteVerdict(it0) ?? (c.from === 'Gmail' && salutedOther(c.text, EVAL_NAME) ? { id: c.id, kind: 'unsure' as const, confidence: 0.5, reason: 'ほかの人宛て(本文の宛名)', dupOf: null } : null); const v = iv ?? by.get(c.id); return v ? [v] : []; }); };
    if (jrec) judges.push(['Jev', invite(cases.flatMap((c) => { const r = jrec![c.id] as { answers?: Record<string, never> } | undefined; const v = r ? jevTriageVerdict(c.id, r, open.map((o) => o.id)) : null; return v ? [v] : []; }))]);
    if (rec) judges.push(['AI(Codex)', invite(rec.flatMap((b) => parseAiTriage(b.raw, b.ids, open.map((o) => o.id)) ?? []))]);
    const ms: M[] = []; const bad: string[] = [];
    for (const [name, vs] of judges) for (const set of (SEALED ? ['dev', 'holdout', 'fresh', 'train', 'hard', 'reply', 'sub', 'day', 'greet'] : ['dev', 'holdout', 'fresh', 'train', 'hard', 'final', 'final2', 'final3', 'finalj', 'finalj2', 'finalh', 'reply', 'finalr', 'sub', 'finalsub', 'finalr2', 'finalr3', 'day', 'finalday', 'greet', 'finalgreet', 'finalbroad', 'finalnotice', 'finalphish', 'finalpat']) as Case['set'][]) { const r = metrics(name, set, cases.filter((c) => c.set === set), vs); ms.push(r.m); bad.push(...r.rows); }
    const ai = ms.filter((m) => m.judge.startsWith('AI'));

    // Only the sealed final set decides (the others were looked at while tuning).
    const fins = ai.filter((m) => m.set.startsWith('final'));
    const pass = fins.length > 0 && fins.every((fin) => fin.precision >= BAR.precision && fin.costly <= BAR.costly);
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/triage.json', JSON.stringify({ at: new Date().toISOString(), bar: BAR, pass, metrics: ms }, null, 1) + '\n');
    writeFileSync('docs/evals/triage.md', [
      '# 受信箱の自動仕分け: 評価', '',
      `基準: 自動で仕分けたものの正しさ ${pct(BAR.precision)} 以上、本当のタスクを見送った件数 ${BAR.costly} 件。両方のセットで満たしたときだけ、自動仕分けを最初からオンにする。`, '',
      `結果: **${SEALED ? 'final セットは未採点(調整中)' : pass ? 'final セットで基準を満たした' : 'final セットで基準に届かない'}**`, '',
      '| 判定 | セット | 件数 | 自動で仕分け | 正しい | 間違い | タスクを見送った | 正しさ | 自動で片付いた割合 |', '|---|---|---|---|---|---|---|---|---|',
      ...ms.map((m) => `| ${m.judge} | ${m.set} | ${m.total} | ${m.handled} | ${m.right} | ${m.wrong} | ${m.costly} | ${pct(m.precision)} | ${pct(m.coverage)} |`), '',
      '## メールの返信(返信がタスクか)', '', '返信がタスクの例で、タスクにしたうえで「返信: 」と付けたか。返信すべきか分からない例を受信箱に残したか。', '',
      '| 判定 | セット | 返信がタスクの例 | 「返信」と判定 | 返信すべきか分からない例 | 受信箱に残した |', '|---|---|---|---|---|---|',
      ...judges.flatMap(([name, vs]) => { const by = new Map(vs.map((v) => [v.id, v])); return [...new Set(cases.filter((c) => c.set === 'reply' || c.set === 'finalr' || c.set === 'finalr2' || c.set === 'finalr3').map((c) => c.set))].map((set) => {
        const cs = cases.filter((c) => c.set === set); const rp = cs.filter((c) => (c as { reply?: boolean }).reply); const un = cs.filter((c) => c.want === 'unsure');
        const keptU = un.filter((c) => { const v = by.get(c.id); return !v || decide(v, null, true).action === 'keep'; }).length;
        return `| ${name} | ${set} | ${rp.length} | ${rp.filter((c) => by.get(c.id)?.reply).length} | ${un.length} | ${keptU} |`; }); }), '',
      '## 既存タスクのサブタスクの提案', '', 'サブタスクになる例で、正しい親を「サブタスクにする」と提案したか。親と関係はあるがサブタスクではない例(変更・中止・お礼)や、関係する親がない例で、間違って提案しなかったか。', '',
      '| 判定 | セット | サブタスクになる例 | 正しい親で提案 | サブタスクでない例 | 間違って提案 |', '|---|---|---|---|---|---|',
      ...judges.flatMap(([name, vs]) => { const by = new Map(vs.map((v) => [v.id, v])); return [...new Set(cases.filter((c) => c.set === 'sub' || c.set === 'finalsub').map((c) => c.set))].map((set) => {
        const cs = cases.filter((c) => c.set === set); const yes = cs.filter((c) => (c as { sub?: boolean }).sub); const no = cs.filter((c) => !(c as { sub?: boolean }).sub);
        return `| ${name} | ${set} | ${yes.length} | ${yes.filter((c) => by.get(c.id)?.sub && by.get(c.id)?.dupOf === c.dup).length} | ${no.length} | ${no.filter((c) => by.get(c.id)?.sub).length} |`; }); }), '',
      '## 確信度ごとの正しさ(final 以外)', '', '判定ごとに、この確信度以上だけを仕分けたときの正しさ。基準値の決め方に使う。', '',
      '| 判定 | 0.8 | 0.85 | 0.9 | 0.95 |', '|---|---|---|---|---|',
      ...calib(judges.find((j) => j[0].startsWith('AI'))?.[1] ?? []), '',
      '## 間違えた例', '', '| 判定 | id | 件名 | 正解 | した処理 | 理由 |', '|---|---|---|---|---|---|', ...bad, '',
    ].join('\n'));
    for (const m of ms.filter((m) => m.judge === 'ルール')) expect(m.costly).toBe(0); // the rules never throw a task away
  });
});
