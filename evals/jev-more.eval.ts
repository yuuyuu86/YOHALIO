/**
 * The judgements moved to Jev in v1.13: is a Slack message a request, what kind a task is, and whether a calendar event
 * at the same time is the task though the names differ. Each is compared with what the app did before (rules / Codex).
 * `npm run eval:jev-more` replays recorded answers; `-- jev` asks Jev now, `-- ai` asks Codex now; `final` adds the sealed sets.
 * Writes docs/evals/jev-more.md. The examples are made up (fixtures/slack, fixtures/weight, fixtures/calmatch).
 */
import { describe, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { jevSlackRequest, jevSlackVerdict, jevWeightRequest, jevWeightVerdict, jevCalendarRequest, jevCalendarVerdict, pool } from '../src/core/jev';
import { aiJudgePrompt, parseAiJudge, ruleJudge, type Candidate } from '../src/main/slack';
import { aiWeightPrompt, parseAiWeight } from '../src/core/priority';
import { eventFor, nearOthers, type CalEvent } from '../src/core/calmatch';
import { codexRun } from '../src/main/integrations';
import { jevEval } from './jev-client';

const args = (process.env.EVAL_ARGS ?? '').split(/\s+/).filter(Boolean);
const SEALED = !args.includes('final');
const load = <T extends { set: string }>(p: string) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as T).filter((c) => !SEALED || !c.set.startsWith('final'));
type SlackCase = { id: string; set: string; who: string; direct: boolean; broadcast: boolean; text: string; want: 'task' | 'not' };
type WeightCase = { id: string; set: string; title: string; want: 'work' | 'errand' | 'life' };
type CalCase = { id: string; set: string; task: string; events: string[]; want: number | null };
const NOW = new Date('2026-12-16T10:00:00+09:00').getTime();
const sets = (xs: { set: string }[]) => [...new Set(xs.map((x) => x.set))];

/** Recorded answers, keyed by case id. Live answers replace them (and the sealed ones are kept when not asked). */
function replay(path: string): Record<string, unknown> { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}; }
function save(path: string, rec: Record<string, unknown>) { writeFileSync(path, JSON.stringify(rec, null, 1) + '\n'); }
async function jevAll<T extends { id: string }>(cs: T[], path: string, req: (c: T) => Parameters<typeof jevEval>[0]): Promise<Record<string, unknown>> {
  const rec = replay(path);
  if (args.includes('jev')) { const got = await pool(cs, 6, async (c) => [c.id, await jevEval(req(c)).catch((e) => ({ error: String(e) }))] as const); for (const [id, a] of got) rec[id] = a; save(path, rec); }
  return rec;
}

const rows: string[] = [];
const table = (title: string, head: string[], body: (string | number)[][]) => { rows.push(`\n## ${title}\n`, `| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)); };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');

describe('jev: slack, kind, calendar', () => {
  it('scores each judge', async () => {
    /* ---- Slack ---- */
    const sc = load<SlackCase>('fixtures/slack/cases.jsonl');
    const cand = (c: SlackCase): Candidate => ({ id: c.id, channel: 'C1', who: c.who, text: c.text, direct: c.direct, broadcast: c.broadcast });
    const jr = await jevAll(sc, 'fixtures/slack/jev-replay.json', (c) => jevSlackRequest(cand(c), NOW));
    const ar = replay('fixtures/slack/ai-replay.json') as Record<string, boolean>;
    if (args.includes('ai')) { const v = parseAiJudge(await codexRun(aiJudgePrompt(sc.map(cand), NOW), 300_000), sc.map(cand)) ?? []; for (const x of v) ar[x.id] = x.task; save('fixtures/slack/ai-replay.json', ar); }
    const rule = new Map((await ruleJudge(sc.map(cand), NOW)).map((v) => [v.id, v.task]));
    const sj: [string, (c: SlackCase) => boolean | null][] = [
      ['ルール', (c) => rule.get(c.id) ?? null],
      ['Codex', (c) => (c.id in ar ? ar[c.id] : null)],
      ['Jev', (c) => jevSlackVerdict(c.id, jr[c.id] as never, c.direct)?.task ?? null],
    ];
    const sb: (string | number)[][] = [];
    for (const [name, f] of sj) for (const set of sets(sc)) {
      const cs = sc.filter((c) => c.set === set); const got = cs.map((c) => ({ c, v: f(c) })).filter((x) => x.v !== null);
      if (!got.length) continue;
      const right = got.filter((x) => x.v === (x.c.want === 'task')).length;
      const missed = got.filter((x) => x.c.want === 'task' && !x.v).length, extra = got.filter((x) => x.c.want === 'not' && x.v).length;
      sb.push([name, set, got.length, right, pct(right, got.length), missed, extra]);
    }
    table('Slack: 自分への依頼か', ['判定', 'セット', '件数', '正しい', '正解率', '依頼を見落とした', '依頼でないのに通した'], sb);
    const sMiss = sc.filter((c) => { const v = jevSlackVerdict(c.id, jr[c.id] as never, c.direct); return v && v.task !== (c.want === 'task'); }).map((c) => { const v = jevSlackVerdict(c.id, jr[c.id] as never, c.direct)!; return [c.id, c.text.slice(0, 40).replace(/\|/g, '/'), c.want, v.task ? 'task' : 'not', `${Math.round(v.conf * 100)}%`]; });
    if (sMiss.length) table('Slack: Jev の間違い', ['id', '本文', '正解', 'Jev', '確信度'], sMiss);

    /* ---- Kind ---- */
    const wc = load<WeightCase>('fixtures/weight/cases.jsonl');
    const wjr = await jevAll(wc, 'fixtures/weight/jev-replay.json', (c) => jevWeightRequest(c.title));
    const war = replay('fixtures/weight/ai-replay.json') as Record<string, string>;
    if (args.includes('ai')) { const v = parseAiWeight(await codexRun(aiWeightPrompt(wc.map((c) => ({ id: c.id, title: c.title }))), 300_000), wc.map((c) => c.id)) ?? []; for (const x of v) war[x.id] = x.weight; save('fixtures/weight/ai-replay.json', war); }
    const wj: [string, (c: WeightCase) => { v: string; conf?: number } | null][] = [
      ['Codex', (c) => (c.id in war ? { v: war[c.id] } : null)],
      ['Jev', (c) => { const x = jevWeightVerdict(c.id, wjr[c.id] as never); return x ? { v: x.weight, conf: x.conf } : null; }],
    ];
    const wb: (string | number)[][] = [];
    for (const [name, f] of wj) for (const set of sets(wc)) {
      const got = wc.filter((c) => c.set === set).map((c) => ({ c, x: f(c) })).filter((g) => g.x);
      if (!got.length) continue;
      const right = got.filter((g) => g.x!.v === g.c.want).length;
      // The costly mistake: something that matters (work / life) taken for a light errand, which lowers its priority.
      const costly = got.filter((g) => g.c.want !== 'errand' && g.x!.v === 'errand').length;
      wb.push([name, set, got.length, right, pct(right, got.length), costly]);
    }
    table('種類(仕事・学業 / 軽い私用 / 大事な私用)', ['判定', 'セット', '件数', '正しい', '正解率', '大事なものを軽い私用にした'], wb);
    const wMiss = wc.flatMap((c) => { const x = jevWeightVerdict(c.id, wjr[c.id] as never); return x && x.weight !== c.want ? [[c.id, c.title, c.want, x.weight, `${Math.round(x.conf * 100)}%`]] : []; });
    if (wMiss.length) table('種類: Jev の間違い', ['id', 'タスク', '正解', 'Jev', '確信度'], wMiss);

    /* ---- Calendar ---- */
    const cc = load<CalCase>('fixtures/calmatch/cases.jsonl');
    const at = NOW + 3_600_000;
    const evs = (c: CalCase): CalEvent[] => c.events.map((t, i) => ({ title: t, startAt: at + i * 60_000, endAt: at + 3_600_000 }));
    const task = (c: CalCase) => ({ id: c.id, title: c.task, scheduled_at: at });
    const asked = cc.filter((c) => nearOthers(task(c), evs(c)).length);
    const cjr = await jevAll(asked, 'fixtures/calmatch/jev-replay.json', (c) => jevCalendarRequest({ title: c.task }, nearOthers(task(c), evs(c))));
    const ruleOf = (c: CalCase) => { const e = eventFor(task(c), evs(c)); return e ? evs(c).findIndex((x) => x.startAt === e.startAt) : null; };
    const withJev = (c: CalCase, line: number) => {
      const r = ruleOf(c); if (r !== null) return r;
      const others = nearOthers(task(c), evs(c)); const v = jevCalendarVerdict(cjr[c.id] as never, others.length);
      if (!v || v.index === null || v.p < line) return null;
      return evs(c).findIndex((x) => x.startAt === others[v.index!].startAt);
    };
    const cb: (string | number)[][] = [];
    const cj: [string, (c: CalCase) => number | null][] = [['ルール', ruleOf], ['ルール+Jev(確率0.7以上)', (c) => withJev(c, 0.7)], ['ルール+Jev(確率0.8以上)', (c) => withJev(c, 0.8)]];
    for (const [name, f] of cj) for (const set of sets(cc)) {
      const cs = cc.filter((c) => c.set === set);
      const right = cs.filter((c) => f(c) === c.want).length;
      const wrongSame = cs.filter((c) => f(c) !== null && f(c) !== c.want).length; // hidden from the calendar though it is another thing
      cb.push([name, set, cs.length, right, pct(right, cs.length), wrongSame]);
    }
    table('カレンダー: 同じ時間の予定と同じか', ['判定', 'セット', '件数', '正しい', '正解率', '別の予定なのに「同じ」とした'], cb);
    const cMiss = asked.flatMap((c) => { const o = nearOthers(task(c), evs(c)); const v = jevCalendarVerdict(cjr[c.id] as never, o.length); const got = v && v.index !== null ? o[v.index].title : 'なし'; const want = c.want === null ? 'なし' : c.events[c.want]; return got !== want ? [[c.id, c.task.slice(0, 30), want, got, v ? `${Math.round(v.p * 100)}%` : '-']] : []; });
    if (cMiss.length) table('カレンダー: Jev の間違い', ['id', 'タスク', '正解', 'Jev', '確信度'], cMiss);

    mkdirSync('docs/evals', { recursive: true });
    const md = ['# Jev に移した判断の評価(Slack・種類・カレンダー)', '', `作り物の例題。${SEALED ? '封印セット(final)は含まない。' : '封印セット(final)を含む。'}`, ...rows].join('\n') + '\n';
    writeFileSync('docs/evals/jev-more.md', md);
    console.log(md);
  }, 600_000);
});
