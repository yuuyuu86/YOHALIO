import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { ClassroomSync, classifyResponse, classroomDue, connectionAllowed, isActionAllowed, nextPageAction, resolveSubmission, autoCompletesTask, canonicalKey, type CwItem } from '../src/core/google';

const fx = Object.fromEntries(JSON.parse(readFileSync('fixtures/google_workspace_cases.json', 'utf8')).map((c: any) => [c.id, c]));
const item = (o: Partial<CwItem> = {}): CwItem => ({ courseId: 'c1', courseName: '授業A', courseworkId: 'cw1', title: '課題1', dueDate: { year: 2026, month: 12, day: 7 }, dueTime: { hours: 15, minutes: 30 }, submission: { fetch: 'ok', state: 'NEW' }, ...o });
const setup = () => { const db = openDb(); new Service(db); return { db, cs: new ClassroomSync(db) }; };

describe('fixtures/google_workspace_cases.json (mock)', () => {
  it('GW01 HTTP 200 with FORBIDDEN is blocked', () => expect(classifyResponse(fx.GW01.input)).toBe('blocked'));
  it('GW02 UTC due -> Tokyo', () => expect(classroomDue(fx.GW02.input.dueDate, fx.GW02.input.dueTime)).toMatchObject({ tokyo: fx.GW02.expectedTokyo }));
  it('GW03 failed submission fetch is unknown (not "unsubmitted")', () => expect(resolveSubmission('failed', 'NEW')).toBe('unknown'));
  it('GW04 empty page with token continues', () => expect(nextPageAction([], fx.GW04.input.nextPageToken)).toBe('continue'));
  it('GW05 unverified gasapi is blocked; mock is allowed as demo', () => {
    expect(connectionAllowed('gasapi', 'unverified').allowed).toBe(false);
    expect(connectionAllowed('gasapi', 'blocked').allowed).toBe(false);
    expect(connectionAllowed('mock', 'unverified').allowed).toBe(true);
  });
  it('GW06 provider switch keeps one task', () => {
    const { db, cs } = setup();
    cs.sync({ fetchPage: () => ({ items: [item()] }) });
    cs.sync({ fetchPage: () => ({ items: [item({ title: '課題1 (更新)' })] }) });
    expect(cs.list()).toHaveLength(1);
    expect((db.prepare("SELECT COUNT(*) c FROM tasks WHERE deleted_at IS NULL").get() as any).c).toBe(1);
    expect(canonicalKey('c1', 'cw1')).toBe('classroom:c1:cw1');
  });
  it('GW07 expired sync token -> authorized resync', () => expect(classifyResponse({ httpStatus: 200, ok: false, code: fx.GW07.input.error })).toBe('authorized-resync'));
  it('GW08 RETURNED never auto-completes', () => {
    expect(autoCompletesTask('RETURNED')).toBe(false);
    const { db, cs } = setup();
    cs.sync({ fetchPage: () => ({ items: [item({ submission: { fetch: 'ok', state: 'RETURNED' } })] }) });
    expect(cs.list()[0].submissionState).toBe('RETURNED');
    expect((db.prepare("SELECT status FROM tasks").get() as any).status).not.toBe('completed');
  });
  it('GW09 submit/turn-in/reclaim/grade actions are denied', () => {
    for (const a of ['classroom.submissions.turnIn', 'classroom.submissions.reclaim', 'classroom.submissions.return', 'gmail.messages.send', 'calendar.events.insert', 'classroom.students.list']) expect(isActionAllowed(a)).toBe(false);
    expect(isActionAllowed('classroom.submissions.list')).toBe(true);
  });
  it('GW10 partial sync: no delete, no cursor advance', () => {
    const { db, cs } = setup();
    cs.sync({ fetchPage: () => ({ items: [item()] }) });
    const before = (db.prepare('SELECT last_success_at t FROM sync_cursors').get() as any).t;
    const r = cs.sync({ fetchPage: (t) => (t ? { items: [], failed: true } : { items: [], nextPageToken: 'p2' }) });
    expect(r.status).toBe('partial');
    expect(cs.list()).toHaveLength(1);
    expect((db.prepare('SELECT last_success_at t FROM sync_cursors').get() as any).t).toBe(before);
  });
});

describe('Classroom mapping rules', () => {
  it('date-only due is not given a guessed time; no due is unknown', () => {
    expect(classroomDue({ year: 2026, month: 12, day: 7 })).toMatchObject({ kind: 'date_only', needsReview: true });
    expect(classroomDue()).toEqual({ kind: 'unknown' });
  });
  it('disconnect removes derived rows but keeps manual tasks; reconnect has no duplicates', () => {
    const { db, cs } = setup(); const svc = new Service(db);
    svc.createTask({ title: '手動' });
    cs.sync({ fetchPage: () => ({ items: [item()] }) });
    expect(cs.disconnect().removed).toBe(1);
    expect(svc.listTasks().map((t) => t.title)).toEqual(['手動']);
    cs.sync({ fetchPage: () => ({ items: [item()] }) });
    expect(svc.listTasks()).toHaveLength(2);
  });
  it('multi-page sync collects all pages', () => {
    const { cs } = setup();
    const r = cs.sync({ fetchPage: (t) => (t ? { items: [item({ courseworkId: 'b', title: 'B' })] } : { items: [item()], nextPageToken: 'p2' }) });
    expect(r).toEqual({ status: 'ok', processed: 2 });
  });
});
