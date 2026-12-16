/**
 * One Jev request per message: the inbox questions (task? same as an existing task?) and the project question asked together.
 * Checks that asking them together judges as well as asking them apart, on the same made-up examples (all sets, sealed ones included:
 * nothing is tuned here, the two ways of asking are only compared). `npm run eval:jev-combined` replays; `-- jev` asks Jev now.
 */
import { describe, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { jevTriageRequest, jevTriageVerdict, jevSortRequest, jevSortVerdict, projectQuestion, pool } from '../src/core/jev';
import { decide, type TriageVerdict } from '../src/core/triage';
import { ruleSort, combine, autoTarget, sameProject, type SortItem } from '../src/core/projsort';
import { jevEval } from './jev-client';

const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
type TCase = { id: string; set: string; from: string; sender: string; title: string; text: string; want: 'task' | 'not' | 'unsure'; dup?: string };
type PCase = { id: string; set: string; from: string | null; sender: string | null; title: string; text: string; want: string[] };
const tcases: TCase[] = readFileSync('fixtures/triage/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const pcases: PCase[] = readFileSync('fixtures/projsort/cases.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const open: { id: string; title: string }[] = JSON.parse(readFileSync('fixtures/triage/open.json', 'utf8'));
const ctx = JSON.parse(readFileSync('fixtures/projsort/context.json', 'utf8')) as { projects: { id: string; name: string }[]; courses: string[] };
const NOW = Date.parse('2026-12-14T09:00:00+09:00');
const REC = 'fixtures/jev-combined-replay.json';

/** Same grading as evals/triage.eval.ts: right / wrong / costly (a real task declined) for what was handled automatically. */
function grade(c: TCase, v: TriageVerdict | null): 'right' | 'safe' | 'wrong' | 'costly' {
  if (!v) return 'safe';
  const d = decide(v, null, true);
  if (d.action === 'keep') return 'safe';
  if (c.want === 'task') { if (d.action === 'decline') return 'costly'; if (c.dup) return d.action === 'merge' && d.dupOf === c.dup ? 'right' : 'wrong'; return d.action === 'accept' ? 'right' : 'wrong'; }
  if (c.want === 'not') return d.action === 'decline' ? 'right' : 'wrong';
  return 'wrong';
}
const fits = (want: string[], t: string) => want.some((w) => w === t || (w.startsWith('new:') && t.startsWith('new:') && sameProject(w.slice(4), t.slice(4))));

describe('one jev request per message', () => {
  it('judges as well as separate requests', async () => {
    const pq = projectQuestion(ctx.projects, ctx.courses)!;
    const titem = (c: TCase) => ({ id: c.id, title: c.title, text: c.text, from: c.from, sender: c.sender });
    const pitem = (c: PCase): SortItem => ({ id: c.id, title: c.title, text: c.text, from: c.from, sender: c.sender });
    let rec: Record<string, unknown> = existsSync(REC) ? JSON.parse(readFileSync(REC, 'utf8')) : {};
    if (args.includes('jev')) {
      const t = await pool(tcases, 6, async (c) => [`t:${c.id}`, await jevEval(jevTriageRequest(titem(c), [], open, NOW, pq.question)).catch((e) => ({ error: String(e) }))] as const);
      const p = await pool(pcases, 6, async (c) => [`p:${c.id}`, await jevEval(jevTriageRequest({ ...pitem(c), from: c.from ?? '', sender: c.sender ?? '' }, [], [], NOW, pq.question)).catch((e) => ({ error: String(e) }))] as const);
      rec = Object.fromEntries([...t, ...p]); writeFileSync(REC, JSON.stringify(rec, null, 1) + '\n');
    }
    const sepT = JSON.parse(readFileSync('fixtures/triage/jev-replay.json', 'utf8')).answers as Record<string, never>;
    const sepP = JSON.parse(readFileSync('fixtures/projsort/jev-replay.json', 'utf8')).answers as Record<string, never>;
    const ids = open.map((o) => o.id);
    const out: string[] = ['# 1通につき Jev への問い合わせを1回にまとめる: 比較', '', '同じ作り物の例題で、別々に聞いたときと、まとめて聞いたときを比べる(どちらも Jev jev-1.14.0)。', '',
      '## 受信箱の仕分け', '', '| 聞き方 | 件数 | 自動で仕分け | 正しい | 間違い | タスクを見送った |', '|---|---|---|---|---|---|'];
    for (const [name, get] of [['別々', (c: TCase) => sepT[c.id] ? jevTriageVerdict(c.id, sepT[c.id], ids) : null], ['まとめる', (c: TCase) => rec[`t:${c.id}`] ? jevTriageVerdict(c.id, rec[`t:${c.id}`] as never, ids) : null]] as const) {
      const g = tcases.map((c) => grade(c, get(c)));
      const n = (o: string) => g.filter((x) => x === o).length;
      out.push(`| ${name} | ${tcases.length} | ${n('right') + n('wrong') + n('costly')} | ${n('right')} | ${n('wrong')} | ${n('costly')} |`);
    }
    out.push('', '## プロジェクト分け(ルール+Jev)', '', '| 聞き方 | 件数 | 自動で入れた | 正しい | 間違い | 入れないのが正解のものを入れなかった |', '|---|---|---|---|---|---|');
    const rules = new Map(ruleSort(pcases.map(pitem), ctx.projects, ctx.courses).map((v) => [v.id, v]));
    for (const [name, get] of [['別々', (c: PCase) => sepP[c.id] ? jevSortVerdict(c.id, sepP[c.id], jevSortRequest(pitem(c), ctx.projects, ctx.courses).options) : null], ['まとめる', (c: PCase) => rec[`p:${c.id}`] ? jevSortVerdict(c.id, rec[`p:${c.id}`] as never, pq.options) : null]] as const) {
      let handled = 0, right = 0, abst = 0; const empty = pcases.filter((c) => !c.want.length).length;
      for (const c of pcases) { const v = combine(rules.get(c.id), get(c) ?? undefined); const t = autoTarget(v); if (t) { handled++; if (fits(c.want, 'project' in t ? t.project : `new:${t.course}`)) right++; } else if (!c.want.length) abst++; }
      out.push(`| ${name} | ${pcases.length} | ${handled} | ${right} | ${handled - right} | ${abst}/${empty} |`);
    }
    mkdirSync('docs/evals', { recursive: true }); writeFileSync('docs/evals/jev-combined.md', out.join('\n') + '\n'); console.log(out.join('\n'));
  }, 900_000);
});
