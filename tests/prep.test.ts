import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { inviteFromSubject, parseAi, parseIcs, readMail, ruleBreakdown, type PrepContext } from '../src/core/prep';
import { runPrep } from '../src/main/prep-runner';

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const ICS = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nDTSTART:20261210T050000Z\r\nDTEND:20261210T060000Z\r\nSUMMARY:週次定例\r\nORGANIZER;CN=山田:mailto:yamada@example.com\r\nDESCRIPTION:参加: https://meet.google.com/abc-defg-hij\\n議題あり\r\nLOCATION:\r\nEND:VEVENT\r\nEND:VCALENDAR';
const base = (over: Partial<PrepContext>): PrepContext => ({ now: Date.UTC(2026, 11, 7, 0), task: { title: '週次定例', dueAt: null, minutes: null, kind: 'invite' }, mail: null, invite: null, calendar: [], conflicts: [], relatedMails: [], relatedTasks: [], memories: [], sources: [], ...over });

describe('下調べ: reading invites', () => {
  it('reads the body and the .ics part of a Gmail message', () => {
    const m = readMail({ payload: { headers: [{ name: 'Subject', value: '招待: 週次定例' }, { name: 'From', value: '山田 <yamada@example.com>' }], parts: [{ mimeType: 'text/plain', body: { data: b64('よろしくお願いします') } }, { mimeType: 'text/calendar', body: { data: b64(ICS) } }] } });
    expect(m.body).toBe('よろしくお願いします');
    const inv = parseIcs(m.ics!)!;
    expect(inv).toMatchObject({ title: '週次定例', startAt: Date.UTC(2026, 11, 10, 5), endAt: Date.UTC(2026, 11, 10, 6), organizer: '山田', url: 'https://meet.google.com/abc-defg-hij', method: 'REQUEST' });
  });
  it('reads Google Calendar invitation subjects', () => {
    const i = inviteFromSubject('招待: 定例 @ 2026年12月10日(木) 14:00～15:00 (JST) (me@example.com)')!;
    expect(i.title).toBe('定例'); expect(new Date(i.startAt).getHours()).toBe(14); expect(new Date(i.endAt!).getHours()).toBe(15);
    expect(inviteFromSubject('資料をお願いします')).toBeNull();
  });
});

describe('下調べ: breakdown', () => {
  it('invite: reply, settle the conflict, read, prepare, check how to join — all before the meeting', () => {
    const start = Date.UTC(2026, 11, 10, 5);
    const c = base({ invite: { title: '週次定例', startAt: start, endAt: start + 3_600_000, location: null, url: 'https://meet.google.com/x', organizer: '山田', method: 'REQUEST' }, conflicts: [{ title: '歯医者', startAt: start, endAt: start + 1_800_000 }] });
    const s = ruleBreakdown(c);
    expect(s.map((x) => x.title)).toEqual(['出欠を返信する(山田へ)', '予定の重なりを調整する(歯医者)', '議題と関連資料に目を通す', '話すこと・質問をメモしておく', '会議URLと音声・画面共有を確認する']);
    expect(s.every((x) => x.dueAt! > c.now && x.dueAt! <= start)).toBe(true);
  });
  it('AI output is validated: bad dates dropped, extra fields or junk rejected', () => {
    const c = base({ task: { title: 'x', dueAt: Date.UTC(2026, 11, 9), minutes: 60, kind: 'mail' } });
    const ok = parseAi('結果: {"subtasks":[{"title":"A","minutes":20,"due":"2026-12-08T09:00:00Z"},{"title":"B","minutes":999,"due":"2030-01-01T00:00:00Z"}]}', c)!;
    expect(ok[0]).toMatchObject({ title: 'A', minutes: 20, dueAt: Date.UTC(2026, 11, 8, 9) });
    expect(ok[1]).toMatchObject({ minutes: 240, dueAt: null });
    expect(parseAi('{"subtasks":[{"title":"A","minutes":5,"run":"rm -rf"}]}', c)).toBeNull();
    expect(parseAi('no json', c)).toBeNull();
  });
  it('runs after a request becomes a task, makes subtasks, and planning uses them', async () => {
    const db = openDb(); const s = new Service(db);
    const r = s.ingest({ externalId: 'm1', text: '招待: 定例 @ 2030年1月10日(木) 14:00～15:00 (JST)', recipient: 'self' });
    expect(r.ok).toBe(true);
    let id = r.ok ? r.data.taskId : null;
    if (!id) { const c = s.createTask({ title: '招待: 定例 @ 2030年1月10日(木) 14:00～15:00 (JST)' }); id = c.ok ? c.data.id : ''; }
    else s.acceptTask(id, 1);
    // manual tasks have no source; give it one so the subject is read
    const out = await runPrep(db, s, id!, { cred: null, prefs: { calendar: false, gmail: false }, ai: async () => '{"subtasks":[{"title":"資料を読む","minutes":30,"due":null},{"title":"論点をまとめる","minutes":30,"due":null}]}' });
    const kids = s.listTasks().filter((t) => t.parent_id === id);
    expect(out.count).toBe(kids.length); expect(kids.length).toBeGreaterThan(0);
    expect(s.getTask(id!)!.prep_status).toBe('done');
    // re-running replaces the unfinished ones instead of piling up
    await runPrep(db, s, id!, { cred: null, prefs: { calendar: false, gmail: false }, ai: null });
    expect(s.listTasks().filter((t) => t.parent_id === id).length).toBeLessThanOrEqual(5);
  });
});

import { consolidate } from '../src/core/prep';
describe('subtasks stay coarse', () => {
  const st = (title: string, minutes: number) => ({ title, minutes, dueAt: null });
  it('folds tiny steps into the next real one', () => {
    const r = consolidate([st('フォームを開く', 5), st('アンケートに回答する', 15), st('完了画面を確認する', 5)]);
    expect(r).toEqual([]); // 25 min in all: not worth splitting
  });
  it('keeps meaningful steps, folds the trivial, at most 4', () => {
    const r = consolidate([st('リンクを確認', 5), st('資料を読む', 30), st('下書き', 90), st('見直し', 30), st('提出', 10), st('提出確認', 5), st('清書', 45)]);
    expect(r.length).toBeLessThanOrEqual(4); expect(r.every((x) => x.minutes >= 15)).toBe(true);
    expect(r.reduce((s, x) => s + x.minutes, 0)).toBe(215);
  });
  it('a single step is no split', () => { expect(consolidate([st('作る', 120)])).toEqual([]); });
});
