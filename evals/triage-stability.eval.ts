/**
 * How much the AI's triage answers move between runs. `npm run eval:triage-stability` asks Codex 3 times over every non-final case
 * and lists cases whose automatic action changed between runs (those are the risky ones). Writes docs/evals/triage-stability.md.
 */
import { describe, it } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { aiTriagePrompt, parseAiTriage, decide, type TriageVerdict } from '../src/core/triage';
import { codexRun } from '../src/main/integrations';

type Case = { id: string; set: string; from: string; sender: string; title: string; text: string; want: 'task' | 'not' | 'unsure'; dup?: string };
const cases: Case[] = readFileSync('fixtures/triage/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c: Case) => c.set !== 'final' && c.set !== 'final2');
const open: { id: string; title: string }[] = JSON.parse(readFileSync('fixtures/triage/open.json', 'utf8'));
const NOW = Date.parse('2026-12-14T09:00:00+09:00');
const RUNS = 3;
const act = (v?: TriageVerdict) => { if (!v) return '残す'; const d = decide(v, null, true); return d.action === 'keep' ? '残す' : d.action === 'accept' ? '追加' : d.action === 'decline' ? '見送り' : `まとめる→${d.dupOf}`; };
const right = (c: Case, a: string) => a === '残す' ? null : c.want === 'task' ? (c.dup ? a === `まとめる→${c.dup}` : a === '追加') : c.want === 'not' ? a === '見送り' : false;

describe('triage stability', () => {
  it('asks the same cases several times', async () => {
    const runs: Map<string, TriageVerdict>[] = [];
    for (let r = 0; r < RUNS; r++) {
      const m = new Map<string, TriageVerdict>();
      // Different batch order each run, as in real use the neighbours of a message change.
      const order = r === 0 ? cases : r === 1 ? [...cases].reverse() : [...cases].sort((a, b) => a.id.localeCompare(b.id) * (a.id.length % 2 ? 1 : -1));
      for (let i = 0; i < order.length; i += 16) {
        const b = order.slice(i, i + 16);
        const raw = await codexRun(aiTriagePrompt(b.map((c) => ({ id: c.id, title: c.title, text: c.text, from: c.from, sender: c.sender })), [], open, NOW), 300_000);
        for (const v of parseAiTriage(raw, b.map((c) => c.id), open.map((o) => o.id)) ?? []) m.set(v.id, v);
      }
      runs.push(m);
    }
    const rows: string[] = []; let moved = 0, wrongAny = 0, lost = 0, handled = 0, ok = 0;
    for (const c of cases) {
      const as = runs.map((m) => act(m.get(c.id)));
      const rs = as.map((a) => right(c, a));
      for (const r of rs) if (r !== null) { handled++; if (r) ok++; }
      if (as.some((a, i) => a === '見送り' && c.want === 'task')) lost++;
      const changed = new Set(as).size > 1; const bad = rs.some((r) => r === false);
      if (changed) moved++; if (bad) wrongAny++;
      if (changed || bad) rows.push(`| ${c.id} | ${c.title} | ${c.want}${c.dup ? `(${c.dup})` : ''} | ${as.join(' / ')} | ${runs.map((m) => m.get(c.id)?.confidence ?? '-').join(' / ')} |`);
    }
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/triage-stability.md', [
      '# 自動仕分け: 答えの揺れ', '', `final 以外の ${cases.length} 件を、並び順を変えて ${RUNS} 回判定した(${new Date().toISOString().slice(0, 10)})。`, '',
      `- 自動で仕分けた延べ ${handled} 件のうち正しい ${ok} 件(${Math.round((100 * ok) / Math.max(1, handled))}%)`,
      `- 回によって処理が変わった問題: ${moved} 件 / 1回でも間違えた問題: ${wrongAny} 件 / 本当のタスクを見送った問題: ${lost} 件`, '',
      '| id | 件名 | 正解 | 処理(1回目 / 2回目 / 3回目) | 確信度 |', '|---|---|---|---|---|', ...rows, '',
    ].join('\n'));
  });
});
