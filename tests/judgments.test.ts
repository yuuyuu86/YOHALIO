import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';

const setup = () => { const svc = new Service(openDb(':memory:')); return svc; };

describe('record of AI judgements and the user\'s corrections', () => {
  it('an inbox decision corrects the AI\'s verdict (and Slack\'s, for a Slack message)', () => {
    const svc = setup();
    const r = svc.ingest({ externalId: 'm1', text: '明日までにアンケートに回答してください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    svc.judgments.record({ taskId: id, decision: 'triage', aiValue: 'not', conf: 0.7, engine: 'jev', probs: { task: 0.3, not: 0.7, unsure: 0 } });
    svc.judgments.record({ taskId: id, decision: 'slack', aiValue: 'task', conf: 0.9, engine: 'jev' });
    expect(svc.acceptTask(id, svc.getTask(id)!.version).ok).toBe(true);
    const st = Object.fromEntries(svc.judgments.stats().map((s) => [s.decision, s]));
    expect(st.triage).toMatchObject({ n: 1, agree: 0 });
    expect(st.slack).toMatchObject({ n: 1, agree: 1 });
    expect(svc.judgments.labeled('triage')[0]).toMatchObject({ aiValue: 'not', userValue: 'task', probs: { task: 0.3 } });
  });
  it('"unsure" is left out of the score but kept for learning', () => {
    const svc = setup();
    const r = svc.ingest({ externalId: 'm2', text: '来週の勉強会、参加できそうなら教えて', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    svc.judgments.record({ taskId: id, decision: 'triage', aiValue: 'unsure', conf: 0.6, engine: 'jev', probs: { task: 0.4, not: 0.2, unsure: 0.4 } });
    svc.declineTask(id, svc.getTask(id)!.version);
    expect(svc.judgments.stats().find((s) => s.decision === 'triage')).toMatchObject({ n: 0, total: 1 });
    expect(svc.judgments.labeled('triage')).toHaveLength(1);
  });
  it('moving a task, changing its priority or kind, and saying a calendar event is another thing are corrections', () => {
    const svc = setup();
    const t = svc.createTask({ title: '祭のパンフ原稿を書く' }); const id = t.ok ? t.data.id : '';
    const p = svc.createProject('まるごと祭'); const pid = p.ok ? p.data.id : '';
    svc.judgments.record({ taskId: id, decision: 'project', aiValue: 'none', conf: 0.6, engine: 'jev' });
    svc.judgments.record({ taskId: id, decision: 'priority', aiValue: '中', conf: null, engine: 'codex' });
    svc.judgments.record({ taskId: id, decision: 'weight', aiValue: 'errand', conf: 0.7, engine: 'jev' });
    svc.judgments.record({ taskId: id, decision: 'calendar', aiValue: 'same', conf: null, engine: 'rule' });
    svc.setTaskProject(id, svc.getTask(id)!.version, pid);
    svc.updateTask(id, svc.getTask(id)!.version, { priority: 80 });
    svc.setTaskWeight(id, 'work');
    svc.setCalUnmatch(id, true);
    const st = Object.fromEntries(svc.judgments.stats().map((s) => [s.decision, s]));
    for (const d of ['project', 'priority', 'weight', 'calendar']) expect(st[d]).toMatchObject({ n: 1, agree: 0 });
    expect(svc.getTask(id)).toMatchObject({ weight: 'work', weight_by: 'user', cal_unmatch: 1 });
    expect(svc.calUnmatched().has(id)).toBe(true);
    // The AI does not judge the kind again once the user set it.
    svc.setAiWeights([{ id, weight: 'errand' }], 'jev');
    expect(svc.getTask(id)!.weight).toBe('work');
  });
  it('a correction without an AI judgement is not recorded', () => {
    const svc = setup();
    const t = svc.createTask({ title: '買い物' }); const id = t.ok ? t.data.id : '';
    svc.setTaskWeight(id, 'errand');
    expect(svc.judgments.stats().every((s) => s.total === 0)).toBe(true);
  });
});

describe('reply tasks are named', () => {
  it('「返信: 件名」 when the mail\'s task is the reply', () => {
    const svc = setup();
    const r = svc.ingest({ externalId: 'm9', text: '面談の日程について\n都合のよい日を返信してください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    svc.applyTriage(id, { action: 'keep', by: 'ai', reason: '', confidence: 0.9, kind: 'task', reply: true });
    svc.acceptTask(id, svc.getTask(id)!.version);
    expect(svc.getTask(id)!.title.startsWith('返信: ')).toBe(true);
  });
});

describe('taking a subtask suggestion', () => {
  it('adds the inbox item under the existing task and counts the AI\'s link as right', () => {
    const svc = setup();
    const p = svc.createTask({ title: '避難器具訓練に参加する' }); const pid = p.ok ? p.data.id : '';
    const r = svc.ingest({ externalId: 's1', text: 'ヘルメット\n明日の訓練にヘルメットを持ってきてください', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    svc.applyTriage(id, { action: 'keep', by: 'ai', reason: '', confidence: 0.9, kind: 'unsure', dupOf: pid, sub: true });
    svc.judgments.record({ taskId: id, decision: 'dup', aiValue: pid, conf: 0.9, engine: 'jev' });
    const a = svc.acceptAsSubtask(id, svc.getTask(id)!.version, pid);
    expect(a.ok).toBe(true);
    expect(svc.getTask(id)).toMatchObject({ parent_id: pid, status: 'ready' });
    expect(svc.judgments.stats().find((s) => s.decision === 'dup')).toMatchObject({ n: 1, agree: 1 });
  });
});
