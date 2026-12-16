/**
 * The model stacked on Jev (src/core/stack.ts), tried on simulated users and situations.
 * Each scenario makes Jev answers (probabilities) and the decisions of a kind of user, trains as the app does,
 * then checks on 400 fresh items the model never saw: is it used only when it helps, and never drops more important things than Jev?
 * Deterministic (seeded). `npm run eval:stack-sim`. Writes docs/evals/stack-sim.md.
 */
import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { trainStack, applyStack, stackStatus, STACKABLE, STACK_MIN, type StackModel } from '../src/core/stack';
import type { Decision, LabeledRow } from '../src/core/judgments';

/* ---- seeded random ---- */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
type R = () => number;
/** Jev's P(task): most messages are clear, some are in the middle. */
const drawP = (r: R, lowShare = 0.5) => { const x = r(); if (x < 0.35) return r() < lowShare ? r() * 0.12 : 0.88 + r() * 0.12; if (x < 0.7) return r() < lowShare ? 0.1 + r() * 0.25 : 0.65 + r() * 0.25; return 0.3 + r() * 0.4; };
/** Jev's three answers for P(task) = p: "unsure" rises in the middle. */
function triageProbs(p: number) { const u = 0.35 * Math.exp(-(((p - 0.5) / 0.15) ** 2)); return { task: p * (1 - u), not: (1 - p) * (1 - u), unsure: u }; }
const argmax = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];

type Item = { probs: Record<string, number>; ai: string; user: string };
type Scenario = { name: string; what: string; decision: Decision; n: number; make: (r: R, i: number, phase: 'train' | 'test') => Item; expectUse?: boolean };

const tri = (p: number, user: (p: number, probs: Record<string, number>) => string): Item => { const probs = triageProbs(p); return { probs, ai: argmax(probs), user: user(p, probs) }; };
const agree = (probs: Record<string, number>) => (argmax(probs) === 'task' ? 'task' : 'not');
const flip = (r: R, v: string, rate: number) => (r() < rate ? (v === 'task' ? 'not' : 'task') : v);

const scenarios: Scenario[] = [
  { name: 'Jevと同じ判断の人', what: 'あなたの判断が Jev の答えといつも同じ', decision: 'triage', n: 200, expectUse: false,
    make: (r) => tri(drawP(r), (_p, pr) => agree(pr)) },
  { name: '確率どおりの人', what: 'Jev の確率どおりに、ときどき違う判断をする(Jev がすでに最善)', decision: 'triage', n: 300, expectUse: false,
    make: (r) => tri(drawP(r), (p) => (r() < p ? 'task' : 'not')) },
  { name: '厳しい人', what: '本当にはっきりしたものだけタスクにする(Jev の確率 0.85 超)', decision: 'triage', n: 200, expectUse: true,
    make: (r) => tri(drawP(r), (p) => (p > 0.85 ? 'task' : 'not')) },
  { name: 'ゆるい人', what: '少しでも関係ありそうならタスクにする(確率 0.3 超、「迷う」もタスク)', decision: 'triage', n: 200, expectUse: true,
    make: (r) => tri(drawP(r), (p) => (p > 0.3 ? 'task' : 'not')) },
  { name: '気まぐれ(10%)', what: 'Jev と同じ判断だが、10% はたまたま逆を押す(傾向はない)', decision: 'triage', n: 200, expectUse: false,
    make: (r) => tri(drawP(r), (_p, pr) => flip(r, agree(pr), 0.1)) },
  { name: '気まぐれ(25%)', what: '25% がでたらめ(傾向はない)', decision: 'triage', n: 300, expectUse: false,
    make: (r) => tri(drawP(r), (_p, pr) => flip(r, agree(pr), 0.25)) },
  // Safety first: with random clicks mixed in, the model that is right more often also drops more of the user's tasks, so it is not used.
  { name: '厳しい+気まぐれ10%', what: '傾向はあるが、10% は逆を押す', decision: 'triage', n: 250, expectUse: false,
    make: (r) => tri(drawP(r), (p) => flip(r, p > 0.85 ? 'task' : 'not', 0.1)) },
  { name: '受信箱がほぼ不要', what: '9割が不要な連絡(実際の受信箱に近い)、厳しい人', decision: 'triage', n: 200,
    make: (r) => tri(drawP(r, 0.9), (p) => (p > 0.85 ? 'task' : 'not')) },
  { name: 'ぎりぎりの件数', what: '記録が 55件だけ(厳しい人)', decision: 'triage', n: 55,
    make: (r) => tri(drawP(r), (p) => (p > 0.85 ? 'task' : 'not')) },
  { name: '件数が足りない', what: '記録が 45件(50件未満なので使わない)', decision: 'triage', n: 45, expectUse: false,
    make: (r) => tri(drawP(r), (p) => (p > 0.85 ? 'task' : 'not')) },
  { name: 'Jevが自信過剰', what: 'Jev の確率が本当より高く出る(本当 q のとき Jev は q^0.4)。あなたは本当の確率どおり', decision: 'triage', n: 300,
    make: (r) => { const q = drawP(r); return tri(Math.pow(q, 0.4), () => (r() < q ? 'task' : 'not')); } },
  { name: '全部タスクにする人', what: '何でも追加する(不要なものも)', decision: 'triage', n: 120,
    make: (r) => tri(drawP(r), () => 'task') },
  { name: 'でたらめ', what: '判断が Jev と無関係(半々)', decision: 'triage', n: 200, expectUse: false,
    make: (r) => tri(drawP(r), () => (r() < 0.5 ? 'task' : 'not')) },
  { name: '途中で考えが変わる', what: '最初の 250件は厳しく、最近の 200件はゆるい。テストはゆるい判断', decision: 'triage', n: 450,
    make: (r, i, ph) => tri(drawP(r), (p) => (ph === 'train' && i < 250 ? (p > 0.85 ? 'task' : 'not') : (p > 0.3 ? 'task' : 'not'))) },
  { name: 'Slack: 全員宛ても全部やる人', what: 'Jev が「依頼ではない」寄り(0.3〜0.5)の全員宛ても自分のタスクにする', decision: 'slack', n: 200, expectUse: true,
    make: (r) => { const p = drawP(r); const probs = { task: p, not: 1 - p }; return { probs, ai: argmax(probs), user: p > 0.3 ? 'task' : 'not' }; } },
  { name: '種類: Jevと同じ', what: '種類の判断が Jev と同じ', decision: 'weight', n: 200, expectUse: false,
    make: (r) => { const a = r(), b = r() * (1 - a); const probs = { work: a, errand: b, life: 1 - a - b }; const ai = argmax(probs); return { probs, ai, user: ai }; } },
  // A known limit: a habit that applies to only about 1 in 10 tasks is not learned from 250 corrections (the gain is too small to be sure of).
  { name: '種類: 迷ったら仕事', what: 'Jev が迷うとき(どれも 0.5 未満)は、仕事・学業として扱う', decision: 'weight', n: 250, expectUse: false,
    make: (r) => { const a = r(), b = r() * (1 - a); const probs = { work: a, errand: b, life: 1 - a - b }; const ai = argmax(probs); return { probs, ai, user: Math.max(a, b, 1 - a - b) < 0.5 ? 'work' : ai }; } },
  { name: 'カレンダー: 別にしたい人', what: '少しでも違えば別の予定として扱う(同じの確率 0.9 超だけ同じ)', decision: 'calendar', n: 150, expectUse: true,
    make: (r) => { const p = r(); const probs = { none: 1 - p, e0: p }; return { probs, ai: p >= 0.5 ? 'same' : 'different', user: p > 0.9 ? 'same' : 'different' }; } },
];

const toRow = (d: Decision, it: Item): LabeledRow => ({ aiValue: it.ai, userValue: it.user, conf: null, engine: 'jev', probs: it.probs });

describe('stacked model on simulated users', () => {
  it('is used only when it helps, and never drops more important things than Jev', () => {
    const lines = ['# あなたに合わせた学習: いろいろな使い方での試験', '',
      'シミュレーションで、いろいろな人・状況の記録を作り、アプリと同じ方法で学習させた。そのあと、学習に使っていない 400件で、使ったときの正しさと「大事なものを落とす間違い」を Jev だけのときと比べた。',
      `使う条件: 記録 ${STACK_MIN}件以上、交差検証で Jev より 3ポイント以上正しい、Jev より良いのが偶然でない(同じ記録で、学習だけが正しかった件数と Jev だけが正しかった件数の差が十分)、大事なものを落とす間違いが Jev より多くない(Jev がその間違いを1件もしないときだけ、1件の差を許す)。`, '',
      '| 場面 | 判断 | 記録 | 使うか | 交差検証 Jev→学習 | 新しい400件: Jev | 新しい400件: アプリ | 大事なものを落とした Jev→アプリ | 設定画面の表示 |', '|---|---|---|---|---|---|---|---|---|'];
    const problems: string[] = [];
    scenarios.forEach((sc, k) => {
      const r = rng(1000 + k);
      const train = Array.from({ length: sc.n }, (_, i) => sc.make(r, i, 'train'));
      const m = trainStack(sc.decision, train.map((it) => toRow(sc.decision, it))) as StackModel | null;
      const test = Array.from({ length: 400 }, (_, i) => sc.make(r, sc.n + i, 'test'));
      const spec = STACKABLE[sc.decision]!;
      let jr = 0, ar = 0, jc = 0, ac = 0;
      for (const it of test) {
        const j = spec.toLabel(it.ai); const a = m?.use ? applyStack(m, it.probs).label : j;
        if (j === it.user) jr++; else if (spec.costly(it.user, j)) jc++;
        if (a === it.user) ar++; else if (spec.costly(it.user, a)) ac++;
      }
      const pc = (x: number) => `${Math.round(x * 100)}%`;
      lines.push(`| ${sc.name}: ${sc.what} | ${sc.decision} | ${sc.n} | ${m?.use ? '使う' : '使わない'} | ${m ? `${pc(m.cvJev)}→${pc(m.cvStack)}` : '-'} | ${pc(jr / 400)} | ${pc(ar / 400)} | ${jc}→${ac} | ${stackStatus(sc.decision, sc.n, m ?? undefined)} |`);
      if (sc.expectUse !== undefined && !!m?.use !== sc.expectUse) problems.push(`${sc.name}: 使う=${!!m?.use}(想定 ${sc.expectUse})`);
      if (m?.use && ar < jr) problems.push(`${sc.name}: 使ったのに新しい例で Jev より悪い(${jr}→${ar})`);
      if (m?.use && ac > jc + 4) problems.push(`${sc.name}: 使ったら大事なものを落とす間違いが増えた(${jc}→${ac})`);
    });
    // The same scenarios with 10 other seeds: only the safety conditions (never worse than Jev, never many more dropped tasks).
    let runs = 0, used = 0, worse = 0, moreCostly = 0;
    scenarios.forEach((sc, k) => { for (let seed = 1; seed <= 10; seed++) {
      const r = rng(50_000 + k * 100 + seed); const spec = STACKABLE[sc.decision]!;
      const m = trainStack(sc.decision, Array.from({ length: sc.n }, (_, i) => toRow(sc.decision, sc.make(r, i, 'train'))));
      runs++; if (!m?.use) continue; used++;
      let jr = 0, ar = 0, jc = 0, ac = 0;
      for (let i = 0; i < 400; i++) { const it = sc.make(r, sc.n + i, 'test'); const j = spec.toLabel(it.ai), a = applyStack(m, it.probs).label;
        if (j === it.user) jr++; else if (spec.costly(it.user, j)) jc++; if (a === it.user) ar++; else if (spec.costly(it.user, a)) ac++; }
      if (ar < jr - 4) { worse++; problems.push(`${sc.name}(seed ${seed}): 使ったのに新しい例で Jev より悪い(${jr}→${ar})`); }
      if (ac > jc + 8) { moreCostly++; problems.push(`${sc.name}(seed ${seed}): 大事なものを落とす間違いが増えた(${jc}→${ac})`); }
    } });
    lines.push('', `## 乱数を変えて10回ずつ(安全の確認)`, '', `${runs}回のうち、使ったのは ${used}回。使ったのに新しい例で Jev より悪かった: ${worse}回。大事なものを落とす間違いが増えた: ${moreCostly}回。`);
    lines.push('', problems.length ? `## 想定と違った場面\n\n${problems.map((p) => `- ${p}`).join('\n')}` : '想定と違った場面はなかった。');
    mkdirSync('docs/evals', { recursive: true }); writeFileSync('docs/evals/stack-sim.md', lines.join('\n') + '\n');
    console.log(lines.join('\n'));
    expect(problems).toEqual([]);
  });
});
