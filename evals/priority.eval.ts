/**
 * Priority judge evaluation. `npm run eval:priority` (rules + recorded AI answers),
 * `npm run eval:priority -- ai` (asks Codex now and records the answers), `-- baseline` (accept current scores as the new floor).
 * Writes docs/evals/priority.md / .json and fails if a judge got worse than evals/priority-baseline.json.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { aiPriorityPrompt, parseAiPriority, aiWeightPrompt, parseAiWeight, needsWeight } from '../src/core/priority';
import { EVAL_NOW, resolveDue, ruleJudge, score, report, padded, hasMessage, compare, consistencyReport, ruleConsistency, type EvalCase, type Metrics, type Prediction, type Consistency, type Weights } from '../src/core/priority-eval';
import { codexRun } from '../src/main/integrations';
import { jevPriorityRequest, jevPriorityVerdict, jevWeightRequest, jevWeightVerdict, WEIGHT_LINE, pool } from '../src/core/jev';
import { jevEval } from './jev-client';

const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
const cases: EvalCase[] = readFileSync('fixtures/priority/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const REPLAY = 'fixtures/priority/ai-replay.json', BASE = 'evals/priority-baseline.json';
type Replay = { recordedAt: string; promptHash: string; batches: { ids: string[]; raw: string }[]; padded?: { ids: string[]; raw: string }[]; weights?: { ids: string[]; raw: string } };

const fmtDue = (ms: number | null) => { if (ms === null) return null; const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]}) ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const FROM: Record<string, string> = { slack: 'Slack', gmail: 'Gmail', classroom: 'Google Classroom の課題' };
const items = (cs: EvalCase[]) => cs.map((c) => ({ id: c.id, title: c.title, source: c.source ?? null, due: fmtDue(resolveDue(c.due)), status: c.status, from: c.provider ? FROM[c.provider] : null }));
const batches = (n: number, cs = cases) => Array.from({ length: Math.ceil(cs.length / n) }, (_, i) => cs.slice(i * n, i * n + n));
const promptHash = createHash('sha256').update(aiPriorityPrompt(items(cases.slice(0, 1)), EVAL_NOW)).digest('hex').slice(0, 12);

async function ask(cs: EvalCase[], into: { ids: string[]; raw: string }[]): Promise<Prediction[]> {
  const preds: Prediction[] = [];
  for (const b of batches(16, cs)) {
    const raw = await codexRun(aiPriorityPrompt(items(b), EVAL_NOW), 300_000);
    into.push({ ids: b.map((c) => c.id), raw }); preds.push(...(parseAiPriority(raw, b.map((c) => c.id)) ?? []));
  }
  return preds;
}
async function aiLive(): Promise<{ preds: Prediction[]; pad: Prediction[]; rec: Replay }> {
  const rec: Replay = { recordedAt: new Date().toISOString(), promptHash, batches: [], padded: [] };
  const preds = await ask(cases, rec.batches);
  const pad = await ask(cases.filter(hasMessage).map(padded), rec.padded!);
  const wc = cases.filter((c) => needsWeight({ source_text: c.source ?? null, provider: c.provider ?? null }));
  rec.weights = { ids: wc.map((c) => c.id), raw: await codexRun(aiWeightPrompt(wc.map((c) => ({ id: c.id, title: c.title }))), 300_000) };
  return { preds, pad, rec };
}
const read = (bs?: { ids: string[]; raw: string }[]) => (bs ?? []).flatMap((b) => parseAiPriority(b.raw, b.ids) ?? []);
function aiReplay(): { preds: Prediction[]; pad: Prediction[] } | null {
  if (!existsSync(REPLAY)) return null;
  const r = JSON.parse(readFileSync(REPLAY, 'utf8')) as Replay;
  return { preds: read(r.batches), pad: read(r.padded) };
}
function weights(): Weights | null {
  if (!existsSync(REPLAY)) return null; const r = JSON.parse(readFileSync(REPLAY, 'utf8')) as Replay; if (!r.weights) return null;
  return new Map((parseAiWeight(r.weights.raw, r.weights.ids) ?? []).map((v) => [v.id, v.weight]));
}

describe('priority judges', () => {
  it('scores every judge and does not regress', async () => {
    const ms: Metrics[] = [score('ルール', cases, ruleJudge(cases))];
    const cons: Record<string, Consistency[]> = { rules: await ruleConsistency(cases) };
    let ai: { preds: Prediction[]; pad: Prediction[] } | null = null;
    if (args.includes('ai')) { const r = await aiLive(); writeFileSync(REPLAY, JSON.stringify(r.rec, null, 1) + '\n'); ai = r; ms.push(score('AI(Codex)', cases, r.preds)); }
    else { ai = aiReplay(); if (ai) ms.push(score('AI(Codex・記録の再生)', cases, ai.preds)); }
    if (ai?.pad.length) { const withMsg = new Set(cases.filter(hasMessage).map((c) => c.id)); cons.ai = [compare('あいさつ文を前後に足す', ai.preds, ai.pad.filter((p) => withMsg.has(p.id.split('~')[0])), 'same')]; }
    // Jev: one task per request (`-- jev` asks now; otherwise the recorded answers).
    const JREP = 'fixtures/priority/jev-replay.json';
    let jrec: Record<string, unknown> = existsSync(JREP) ? JSON.parse(readFileSync(JREP, 'utf8')) : {};
    if (args.includes('jev')) { const its = items(cases); const got = await pool(its, 6, async (it) => [it.id, await jevEval(jevPriorityRequest(it, EVAL_NOW)).catch((e) => ({ error: String(e) }))] as const); jrec = Object.fromEntries(got); writeFileSync(JREP, JSON.stringify(jrec, null, 1) + '\n'); }
    const jp = cases.flatMap((c) => { const v = jrec[c.id] ? jevPriorityVerdict(c.id, jrec[c.id] as never) : null; return v ? [{ id: c.id, level: v.level, reason: `jev ${Math.round(v.conf * 100)}%` }] : []; });
    if (jp.length) ms.push(score(args.includes('jev') ? 'Jev' : 'Jev(記録の再生)', cases, jp as Prediction[]));
    // Rules, with the AI only telling light errands apart (what the app does in the background).
    const w = weights();
    if (w) { ms.splice(1, 0, score('ルール+AIの私用判定', cases, ruleJudge(cases, EVAL_NOW, w))); cons.hybrid = await ruleConsistency(cases, w); }
    // The same with Jev telling the kinds apart (what the app does now when Jev is on).
    const JW = 'fixtures/priority/jev-weight-replay.json';
    const wcs = cases.filter((c) => needsWeight({ source_text: c.source ?? null, provider: c.provider ?? null }));
    let jw: Record<string, unknown> = existsSync(JW) ? JSON.parse(readFileSync(JW, 'utf8')) : {};
    if (args.includes('jev')) { jw = Object.fromEntries(await pool(wcs, 6, async (c) => [c.id, await jevEval(jevWeightRequest(c.title)).catch((e) => ({ error: String(e) }))] as const)); writeFileSync(JW, JSON.stringify(jw, null, 1) + '\n'); }
    const jwm: Weights = new Map(wcs.flatMap((c) => { const v = jw[c.id] ? jevWeightVerdict(c.id, jw[c.id] as never) : null; return v ? [[c.id, v.weight] as const] : []; }));
    if (jwm.size) ms.splice(2, 0, score('ルール+Jevの私用判定', cases, ruleJudge(cases, EVAL_NOW, jwm)));
    // What the app does: Jev's kind when it is fairly sure (WEIGHT_LINE), Codex for the rest.
    const sure: Weights = new Map(wcs.flatMap((c) => { const v = jw[c.id] ? jevWeightVerdict(c.id, jw[c.id] as never) : null; return v && v.conf >= WEIGHT_LINE ? [[c.id, v.weight] as const] : w?.has(c.id) ? [[c.id, w.get(c.id)!] as const] : []; }));
    if (jwm.size && w) ms.splice(3, 0, score('ルール+Jevの私用判定(自信がないときはCodex)', cases, ruleJudge(cases, EVAL_NOW, sure)));
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/priority.md', report(ms) + consistencyReport('ルール', cons.rules) + (cons.hybrid ? consistencyReport('ルール+AIの私用判定', cons.hybrid) : '') + (cons.ai ? consistencyReport('AI(Codex)', cons.ai) : ''));
    writeFileSync('docs/evals/priority.json', JSON.stringify(ms.map(({ misses, ...m }) => ({ ...m, misses: misses.map((x) => x.id) })), null, 1) + '\n');
    console.log(report(ms));
    const key = (j: string) => (j.startsWith('AI') ? 'ai' : j.startsWith('Jev') ? 'jev' : j.includes('Codex)') ? 'jev-codex' : j.includes('Jevの私用') ? 'jev-hybrid' : j.includes('私用') ? 'hybrid' : 'rules');
    const held = (k: string) => Object.fromEntries((cons[k] ?? []).map((c) => [c.name, c.checked ? c.held / c.checked : 1]));
    if (args.includes('baseline')) { writeFileSync(BASE, JSON.stringify(Object.fromEntries(ms.map((m) => [key(m.judge), { accuracy: m.accuracy, severe: m.severe, consistency: held(key(m.judge)) }])), null, 1) + '\n'); return; }
    const base = existsSync(BASE) ? JSON.parse(readFileSync(BASE, 'utf8')) as Record<string, { accuracy: number; severe: number; consistency?: Record<string, number> }> : {};
    for (const m of ms) { const k = key(m.judge); const b = base[k]; if (!b) continue;
      expect(m.accuracy, `${m.judge}: 正解率が基準より下がりました`).toBeGreaterThanOrEqual(b.accuracy - 1e-9);
      expect(m.severe, `${m.judge}: 高⇔低の取り違えが増えました`).toBeLessThanOrEqual(b.severe);
      for (const [n, v] of Object.entries(held(k))) expect(v, `${m.judge}: 「${n}」の一貫性が下がりました`).toBeGreaterThanOrEqual((b.consistency?.[n] ?? 0) - 1e-9); }
  });
});
