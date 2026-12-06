import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { schedule } from '../src/core/scheduler';

describe('performance (local, in-memory, synthetic) - thresholds are loose guards, numbers go to docs/measurements-core.json', () => {
  it('10,000 tasks: bulk insert, list, search; scheduler with 500 tasks', () => {
    const db = openDb(); const s = new Service(db); const out: Record<string, number> = {};
    const t0 = performance.now();
    db.exec('BEGIN'); for (let i = 0; i < 10_000; i++) s.createTask({ title: `タスク${i} 資料作成`, estimatedMinutes: 30 }); db.exec('COMMIT');
    out.insert10kMs = Math.round(performance.now() - t0);
    let t = performance.now(); const list = s.listTasks(); out.list10kMs = Math.round(performance.now() - t); expect(list).toHaveLength(10_000);
    t = performance.now(); const hits = s.search('資料'); out.searchMs = Math.round(performance.now() - t); expect(hits.length).toBeGreaterThan(0);
    t = performance.now();
    const r = schedule({ availableWindows: [{ start: 540, end: 1080 }], fixed: [], protectedSpans: [{ start: 720, end: 780 }], workLimitMinutes: 480, tasks: Array.from({ length: 500 }, (_, i) => ({ id: `t${i}`, duration: 30, priority: i % 100 })) });
    out.schedule500Ms = Math.round(performance.now() - t); expect(r.placed.length + r.unplaced.length).toBe(500);
    out.heapMB = Math.round(process.memoryUsage().heapUsed / 1e6);
    writeFileSync('docs/measurements-core.json', JSON.stringify({ measuredAt: new Date().toISOString(), note: 'single run on dev machine; not a benchmark', ...out }, null, 2));
    expect(out.list10kMs).toBeLessThan(2000); expect(out.searchMs).toBeLessThan(1000); expect(out.schedule500Ms).toBeLessThan(1000);
  }, 30_000);
});
