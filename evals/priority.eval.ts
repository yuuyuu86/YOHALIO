/**
 * Priority judge evaluation. `npm run eval:priority` (rules + recorded AI answers),
 * `npm run eval:priority -- ai` (asks Codex now and records the answers), `-- baseline` (accept current scores as the new floor).
 * Writes docs/evals/priority.md / .json and fails if a judge got worse than evals/priority-baseline.json.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { aiPriorityPrompt, parseAiPriority } from '../src/core/priority';
import { EVAL_NOW, resolveDue, ruleJudge, score, report, type EvalCase, type Metrics, type Prediction } from '../src/core/priority-eval';
import { codexRun } from '../src/main/integrations';

const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
const cases: EvalCase[] = readFileSync('fixtures/priority/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const REPLAY = 'fixtures/priority/ai-replay.json', BASE = 'evals/priority-baseline.json';
type Replay = { recordedAt: string; promptHash: string; batches: { ids: string[]; raw: string }[] };

const fmtDue = (ms: number | null) => { if (ms === null) return null; const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]}) ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const FROM: Record<string, string> = { slack: 'Slack', gmail: 'Gmail', classroom: 'Google Classroom の課題' };
const items = (cs: EvalCase[]) => cs.map((c) => ({ id: c.id, title: c.title, source: c.source ?? null, due: fmtDue(resolveDue(c.due)), status: c.status, from: c.provider ? FROM[c.provider] : null }));
const batches = (n: number) => Array.from({ length: Math.ceil(cases.length / n) }, (_, i) => cases.slice(i * n, i * n + n));
const promptHash = createHash('sha256').update(aiPriorityPrompt(items(cases.slice(0, 1)), EVAL_NOW)).digest('hex').slice(0, 12);

async function aiLive(): Promise<{ preds: Prediction[]; rec: Replay }> {
  const rec: Replay = { recordedAt: new Date().toISOString(), promptHash, batches: [] }; const preds: Prediction[] = [];
  for (const b of batches(16)) {
    const raw = await codexRun(aiPriorityPrompt(items(b), EVAL_NOW), 300_000);
    rec.batches.push({ ids: b.map((c) => c.id), raw });
    preds.push(...(parseAiPriority(raw, b.map((c) => c.id)) ?? []));
  }
  return { preds, rec };
}
function aiReplay(): Prediction[] | null {
  if (!existsSync(REPLAY)) return null;
  const r = JSON.parse(readFileSync(REPLAY, 'utf8')) as Replay;
  return r.batches.flatMap((b) => parseAiPriority(b.raw, b.ids) ?? []);
}

describe('priority judges', () => {
  it('scores every judge and does not regress', async () => {
    const ms: Metrics[] = [score('ルール', cases, ruleJudge(cases))];
    if (args.includes('ai')) {
      const { preds, rec } = await aiLive(); writeFileSync(REPLAY, JSON.stringify(rec, null, 1) + '\n');
      ms.push(score('AI(Codex)', cases, preds));
    } else { const p = aiReplay(); if (p) ms.push(score('AI(Codex・記録の再生)', cases, p)); }
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/priority.md', report(ms));
    writeFileSync('docs/evals/priority.json', JSON.stringify(ms.map(({ misses, ...m }) => ({ ...m, misses: misses.map((x) => x.id) })), null, 1) + '\n');
    console.log(report(ms));
    const key = (j: string) => (j.startsWith('AI') ? 'ai' : 'rules');
    if (args.includes('baseline')) { writeFileSync(BASE, JSON.stringify(Object.fromEntries(ms.map((m) => [key(m.judge), { accuracy: m.accuracy, severe: m.severe }])), null, 1) + '\n'); return; }
    const base = existsSync(BASE) ? JSON.parse(readFileSync(BASE, 'utf8')) as Record<string, { accuracy: number; severe: number }> : {};
    for (const m of ms) { const b = base[key(m.judge)]; if (!b) continue;
      expect(m.accuracy, `${m.judge}: 正解率が基準より下がりました`).toBeGreaterThanOrEqual(b.accuracy - 1e-9);
      expect(m.severe, `${m.judge}: 高⇔低の取り違えが増えました`).toBeLessThanOrEqual(b.severe); }
  });
});
