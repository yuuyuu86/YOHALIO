import { describe, it, expect } from 'vitest';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { CalendarMirror } from '../src/core/calendar';
const mk = () => { const db = openDb(); new Service(db); return new CalendarMirror(db); };
const H = 3_600_000;
describe('calendar mirror (mock, G4 logic)', () => {
  it('re-applying same event does not duplicate (Notion Calendar shares the Google source)', () => {
    const c = mk(); const e = { calendarId: 'p', eventId: 'e1', title: '会議', startAt: 10 * H, endAt: 11 * H };
    c.apply([e]); c.apply([{ ...e, title: '会議(更新)' }]);
    expect(c.timedBetween(0, 100 * H)).toEqual([{ eventId: 'e1', title: '会議(更新)', startAt: 10 * H, endAt: 11 * H }]);
  });
  it('recurring instances are distinct; deletion tombstones one instance', () => {
    const c = mk();
    c.apply([{ calendarId: 'p', eventId: 'r', instanceKey: 'd1', title: 'daily', startAt: 1 * H, endAt: 2 * H }, { calendarId: 'p', eventId: 'r', instanceKey: 'd2', title: 'daily', startAt: 25 * H, endAt: 26 * H }]);
    expect(c.apply([{ calendarId: 'p', eventId: 'r', instanceKey: 'd2', deleted: true }]).deleted).toBe(1);
    expect(c.timedBetween(0, 100 * H)).toHaveLength(1);
  });
  it('all-day events do not appear as timed blocks; invalid ranges roll back the batch', () => {
    const c = mk();
    c.apply([{ calendarId: 'p', eventId: 'a', startDate: '2026-12-07', endDate: '2026-12-08', title: '終日' }]);
    expect(c.timedBetween(0, 1e15)).toHaveLength(0);
    expect(() => c.apply([{ calendarId: 'p', eventId: 'ok', startAt: 1, endAt: 2 }, { calendarId: 'p', eventId: 'bad', startAt: 5, endAt: 5 }])).toThrow();
    expect(c.timedBetween(0, 1e15)).toHaveLength(0);
  });
});
