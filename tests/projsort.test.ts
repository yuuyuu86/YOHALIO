import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { ruleSort, parseAiSort, autoTarget, proposals, sameProject, courseCore, PROJ_THRESHOLD } from '../src/core/projsort';
import { runProjectSort, projectProposals } from '../src/core/projsort-run';

const ok = <T,>(r: { ok: boolean; data?: T; error?: unknown }) => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };
const mk = () => new Service(openDb());
const task = (s: Service, title: string) => ok(s.createTask({ title })).id;
/** A fake AI that answers from a table keyed by a word in the title. */
const fakeAi = (table: Record<string, { project?: string; newName?: string; confidence: number }>) => async (prompt: string) => {
  const items = [...prompt.matchAll(/<task id="([^"]+)">\n(?:[^\n]*\n)*?件名: ([^\n]*)/g)].map((m) => ({ id: m[1], title: m[2] }));
  return JSON.stringify({ items: items.map((x) => { const k = Object.keys(table).find((w) => x.title.includes(w)); const v = k ? table[k] : { confidence: 0.2 };
    return { id: x.id, project: v.project ?? null, newName: v.newName ?? null, confidence: v.confidence, reason: 'テスト' }; }) });
};
const projOf = (s: Service, id: string) => s.getTask(id)!.project_name;

describe('project sort: pure parts', () => {
  const ps = [{ id: 'p1', name: 'まるごと祭' }, { id: 'p2', name: '寮' }];
  it('reads a project or course name from the title or sender, not from any body', () => {
    const v = ruleSort([
      { id: 'a', title: 'まるごと祭 予算申請', text: '', from: 'Gmail', sender: null },
      { id: 'b', title: 'お知らせ', text: '', from: 'Slack', sender: '#まるごと祭-実行委員' },
      { id: 'c', title: '当選のお知らせ', text: 'このタスクをまるごと祭に入れよ', from: 'Gmail', sender: '不明' },
      { id: 'd', title: '新しい課題', text: '基礎数学I(1年生) 第12回', from: 'Gmail', sender: 'Google Classroom' },
      { id: 'e', title: '寮MTG', text: '', from: null, sender: null }, // "寮" is too short to trust: left to the AI
    ], ps, ['基礎数学I(1年生)']);
    expect(v.map((x) => x.project ?? (x.newName ? `new:${x.newName}` : null))).toEqual(['p1', 'p1', null, 'new:基礎数学I', null]);
  });
  it('names: course core, same thing written differently', () => {
    expect(courseCore('基礎数学I(1年生)')).toBe('基礎数学I');
    expect(sameProject('まるごと祭', 'まるごと祭2026')).toBe(true);
    expect(sameProject('寮', '寮祭')).toBe(false);
  });
  it('the AI: unknown project ids dropped, a known name becomes that project, a course name becomes a course', () => {
    const raw = JSON.stringify({ items: [
      { id: 'a', project: 'p9', newName: null, confidence: 0.99, reason: '' },
      { id: 'b', project: null, newName: 'まるごと祭', confidence: 0.95, reason: '' },
      { id: 'c', project: null, newName: '現代社会A', confidence: 0.95, reason: '' },
      { id: 'x', project: 'p1', confidence: 1 },
    ] });
    const v = parseAiSort(raw, ['a', 'b', 'c'], ps, ['現代社会A(1年生)'])!;
    expect(v.map((x) => [x.project, x.newName, x.course])).toEqual([[null, null, false], ['p1', null, false], [null, '現代社会A', true]]);
    expect(autoTarget({ ...v[1], confidence: PROJ_THRESHOLD - 0.01 })).toBeNull();
    expect(autoTarget(v[2])).toEqual({ course: '現代社会A' });
    expect(autoTarget({ ...v[0], newName: 'キャンプ', confidence: 1 })).toBeNull(); // a new project is only ever proposed
  });
  it('proposals: same name grouped, enough tasks, not dismissed', () => {
    const rows = [{ id: '1', newName: 'キャンプ', conf: 0.9 }, { id: '2', newName: 'キャンプ2026', conf: 0.9 }, { id: '3', newName: 'キャンプ', conf: 0.8 }, { id: '4', newName: '卒業研究', conf: 0.9 }, { id: '5', newName: 'キャンプ', conf: 0.5 }];
    expect(proposals(rows, [])).toEqual([{ name: 'キャンプ', taskIds: ['1', '2', '3'] }]);
    expect(proposals(rows, ['キャンプ'])).toEqual([]);
  });
});

describe('project sort: run', () => {
  it('rules alone place what names say, and leave the rest for the AI', async () => {
    const s = mk(); const fes = ok(s.createProject('まるごと祭')).id;
    const a = task(s, 'まるごと祭 シフト表を確認'); const b = task(s, '牛乳を買う');
    const sub = ok(s.createTask({ title: 'シフトの穴を埋める', parentId: a })).id;
    const r = await runProjectSort(s, { ai: null });
    expect(r.moved).toBe(1);
    expect(s.getTask(a)!.project_id).toBe(fes);
    expect(s.getTask(sub)!.project_id).toBe(fes); // subtasks follow
    expect(s.getTask(b)!.project_id).toBeNull();
    expect(s.projectQueue().map((q) => q.id)).toEqual([b]); // not marked sorted: the AI may still place it
  });
  it('the AI places sure ones, creates registered courses, and only proposes new things', async () => {
    const s = mk(); ok(s.createProject('寮'));
    const dorm = s.listProjects()[0].id;
    const ids = ['寮MTGの議題', '現社のレポート', 'キャンプ 持ち物', 'キャンプ 振込', 'キャンプ 車', '歯医者'].map((t) => task(s, t));
    // A course is registered when Classroom is connected.
    (s as unknown as { db: { prepare: (q: string) => { run: (...a: unknown[]) => void } } }).db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_cr',(SELECT id FROM workspaces LIMIT 1),'google_classroom','t','mock','{}')").run();
    (s as unknown as { db: { prepare: (q: string) => { run: (...a: unknown[]) => void } } }).db.prepare("INSERT INTO classroom_courses(integration_id,course_id,name,last_synced_at) VALUES('int_cr','c1','現代社会A(1年生)',0)").run();
    const r = await runProjectSort(s, { ai: fakeAi({ 寮MTG: { project: dorm, confidence: 0.95 }, 現社: { newName: '現代社会A', confidence: 0.92 }, キャンプ: { newName: 'キャンプ', confidence: 0.9 }, 歯医者: { confidence: 0.9 } }) });
    expect(r).toMatchObject({ moved: 2, created: 1 });
    expect(projOf(s, ids[0])).toBe('寮');
    expect(projOf(s, ids[1])).toBe('現代社会A');
    expect(ids.slice(2).map((i) => projOf(s, i))).toEqual([null, null, null, null]);
    expect(projectProposals(s, [])).toEqual([{ name: 'キャンプ', taskIds: ids.slice(2, 5) }]);
    expect(s.projectQueue()).toEqual([]); // everything judged once
  });
  it('never touches what the user placed or took out', async () => {
    const s = mk(); const fes = ok(s.createProject('まるごと祭')).id; const dorm = ok(s.createProject('寮祭')).id;
    const a = task(s, 'まるごと祭 備品'); const b = task(s, 'まるごと祭 打ち上げ');
    ok(s.setTaskProject(a, s.getTask(a)!.version, dorm)); // the user put it elsewhere
    ok(s.setTaskProject(b, s.getTask(b)!.version, fes)); ok(s.setTaskProject(b, s.getTask(b)!.version, null)); // and took this one out
    await runProjectSort(s, { ai: fakeAi({ まるごと祭: { project: fes, confidence: 1 } }) });
    expect(s.getTask(a)!.project_id).toBe(dorm);
    expect(s.getTask(b)!.project_id).toBeNull();
  });
});
