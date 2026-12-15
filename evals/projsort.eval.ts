/**
 * Project auto-sort evaluation. `npm run eval:projsort` (rules + recorded AI), `-- ai` asks Codex now and records.
 * "final" was written before any tuning and is sealed: scored only with `-- final`.
 * Bar: what the app moves by itself is ≥95% right (on final). Writes docs/evals/projsort.md / .json.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { ruleSort, aiSortPrompt, parseAiSort, combine, autoTarget, proposals, sameProject, type SortItem, type SortVerdict } from '../src/core/projsort';
import { codexRun } from '../src/main/integrations';
import { jevSortRequest, jevSortVerdict, pool } from '../src/core/jev';
import { jevEval } from './jev-client';
const JEV_REPLAY = 'fixtures/projsort/jev-replay.json';

type Case = { id: string; set: string; from: string; sender: string | null; title: string; text: string; want: string[] };
const all: Case[] = readFileSync('fixtures/projsort/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
const SEALED = !args.includes('final');
const cases = SEALED ? all.filter((c) => !c.set.startsWith('final')) : all;
const ctx = JSON.parse(readFileSync('fixtures/projsort/context.json', 'utf8')) as { projects: { id: string; name: string }[]; courses: string[]; examples: { title: string; project: string }[] };
const REPLAY = 'fixtures/projsort/ai-replay.json';
export const BAR = { precision: 0.95 };

const items = (cs: Case[]): SortItem[] => cs.map((c) => ({ id: c.id, title: c.title, text: c.text, from: c.from, sender: c.sender }));
const fits = (want: string[], target: string) => want.some((w) => w === target || (w.startsWith('new:') && target.startsWith('new:') && sameProject(w.slice(4), target.slice(4))));

describe('project sort', () => {
  it('scores rules and AI', async () => {
    const rules = new Map(ruleSort(items(cases), ctx.projects, ctx.courses).map((v) => [v.id, v]));
    let rec: { raw: string; ids: string[] }[] | null = null;
    if (args.includes('ai')) {
      rec = [];
      for (let i = 0; i < cases.length; i += 20) { const b = cases.slice(i, i + 20); rec.push({ ids: b.map((c) => c.id), raw: await codexRun(aiSortPrompt(items(b), ctx.projects, ctx.courses, ctx.examples), 300_000) }); }
      if (SEALED && existsSync(REPLAY)) rec.push(...(JSON.parse(readFileSync(REPLAY, 'utf8')).batches as { raw: string; ids: string[] }[]).filter((b) => b.ids.some((id) => all.find((c) => c.id === id)?.set.startsWith('final'))));
      writeFileSync(REPLAY, JSON.stringify({ at: new Date().toISOString(), batches: rec }, null, 1) + '\n');
    } else if (existsSync(REPLAY)) rec = JSON.parse(readFileSync(REPLAY, 'utf8')).batches;
    const ai = new Map((rec ?? []).flatMap((b) => parseAiSort(b.raw, b.ids, ctx.projects, ctx.courses) ?? []).map((v) => [v.id, v]));
    const judges: [string, (c: Case) => SortVerdict | null][] = [['ルールだけ', (c) => combine(rules.get(c.id), undefined)]];
    let jrec: Record<string, unknown> | null = null;
    if (args.includes('jev')) { jrec = existsSync(JEV_REPLAY) ? JSON.parse(readFileSync(JEV_REPLAY, 'utf8')).answers : {}; const got = await pool(cases, 6, async (c) => [c.id, await jevEval(jevSortRequest(items([c])[0], ctx.projects, ctx.courses).req).catch((e) => ({ error: String(e) }))] as const); for (const [id, a] of got) jrec![id] = a; writeFileSync(JEV_REPLAY, JSON.stringify({ at: new Date().toISOString(), answers: jrec }, null, 1) + '\n'); }
    else if (existsSync(JEV_REPLAY)) jrec = JSON.parse(readFileSync(JEV_REPLAY, 'utf8')).answers;
    if (jrec) judges.push(['ルール+Jev', (c) => { const r = jrec![c.id] as { answers?: Record<string, never> } | undefined; return combine(rules.get(c.id), r ? jevSortVerdict(c.id, r, jevSortRequest(items([c])[0], ctx.projects, ctx.courses).options) ?? undefined : undefined); }]);
    if (rec) judges.push(['ルール+AI', (c) => combine(rules.get(c.id), ai.get(c.id))]);
    // What the app does with both on: rules, then Jev; Codex only for what Jev did not place (and the names of new things).
    if (rec && jrec) judges.push(['ルール+Jev+Codex', (c) => { const j = judges.find((x) => x[0] === 'ルール+Jev')![1](c); return autoTarget(j) ? j : combine(rules.get(c.id), ai.get(c.id)) ?? j; }]);
    const sets = [...new Set(cases.map((c) => c.set))];
    const rows: string[] = [], bad: string[] = [], props: string[] = []; const out: Record<string, unknown>[] = [];
    let pass = !SEALED;
    for (const [name, judge] of judges) for (const set of sets) {
      const cs = cases.filter((c) => c.set === set);
      let handled = 0, right = 0, missed = 0, abstainOk = 0, hits = 0;
      const wantN = cs.filter((c) => c.want.length).length, emptyN = cs.length - wantN;
      for (const c of cs) {
        const v = judge(c); const t = autoTarget(v);
        if (t) {
          handled++;
          const target = 'project' in t ? t.project : `new:${t.course}`;
          if (fits(c.want, target)) right++; else bad.push(`| ${name} | ${c.id} | ${c.title} | ${c.want.join(' / ') || '入れない'} | ${target} | ${v?.reason ?? ''} |`);
        } else if (!c.want.length) abstainOk++;
        else { missed++; if (v?.newName && fits(c.want, `new:${v.newName}`)) hits++; }
      }
      const pr = handled ? right / handled : 1;
      if (!SEALED && set.startsWith('final') && name !== 'ルールだけ') pass = pass && pr >= BAR.precision;
      out.push({ judge: name, set, total: cs.length, handled, right, precision: pr, wantN, coverage: wantN ? right / wantN : 1, missed, proposalHits: hits, emptyN, abstainOk });
      rows.push(`| ${name} | ${set} | ${cs.length} | ${handled} | ${right} | ${handled - right} | ${Math.round(pr * 100)}% | ${right}/${wantN} | ${hits} | ${abstainOk}/${emptyN} |`);
      if (name !== 'ルールだけ') {
        const pg = proposals(cs.filter((c) => !autoTarget(judge(c))).map((c) => ({ id: c.id, newName: judge(c)?.newName ?? null, conf: judge(c)?.confidence ?? 0 })), [], 2);
        for (const g of pg) { const ok = g.taskIds.every((id) => fits(cases.find((c) => c.id === id)!.want, `new:${g.name}`)); props.push(`| ${set} | ${g.name} | ${g.taskIds.length} | ${ok ? '正しい' : '混ざっている'} |`); }
      }
    }
    mkdirSync('docs/evals', { recursive: true });
    writeFileSync('docs/evals/projsort.json', JSON.stringify({ at: new Date().toISOString(), bar: BAR, pass: SEALED ? null : pass, metrics: out }, null, 1) + '\n');
    writeFileSync('docs/evals/projsort.md', [
      '# プロジェクトの自動仕分け: 評価', '',
      `基準: アプリが自分で入れたものの正しさ ${BAR.precision * 100}% 以上(final セット)。`,
      `結果: **${SEALED ? 'final セットは未採点(調整中)' : pass ? 'final セットで基準を満たした' : 'final セットで基準に届かない'}**`, '',
      '| 判定 | セット | 件数 | 自動で入れた | 正しい | 間違い | 正しさ | 入るべきもののうち自動で入った | 提案で拾えた | 入れないのが正解のものを入れなかった |', '|---|---|---|---|---|---|---|---|---|---|',
      ...rows, '', '## 新しいプロジェクトの提案(2件以上でまとめた場合)', '', '| セット | 名前 | 件数 | 中身 |', '|---|---|---|---|', ...props, '',
      '## 間違えた例', '', '| 判定 | id | 件名 | 正解 | 入れた先 | 理由 |', '|---|---|---|---|---|---|', ...bad, '',
    ].join('\n'));
    // The rules never put a task where it does not belong.
    for (const o of out.filter((o) => o.judge === 'ルールだけ')) expect(o.right).toBe(o.handled);
  });
});
