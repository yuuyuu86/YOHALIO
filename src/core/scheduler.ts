/** Deterministic scheduler. Times are minutes from midnight in the user's timezone. */
export interface Span { start: number; end: number; title?: string }
export interface SchedTask { id: string; duration: number; priority: number; deadline?: number; dependsOn?: string[] }
export interface SchedInput {
  availableWindows: Span[];
  fixed: Span[];
  protectedSpans: Span[];
  workLimitMinutes: number;
  tasks: SchedTask[];
}
export interface Placed { taskId: string; start: number; end: number }
export interface SchedResult { placed: Placed[]; unplaced: { taskId: string; reason: string }[] }

function subtract(free: Span[], cut: Span): Span[] {
  const out: Span[] = [];
  for (const f of free) {
    if (cut.end <= f.start || cut.start >= f.end) { out.push(f); continue; }
    if (cut.start > f.start) out.push({ start: f.start, end: cut.start });
    if (cut.end < f.end) out.push({ start: cut.end, end: f.end });
  }
  return out;
}

export function schedule(input: SchedInput): SchedResult {
  let free = input.availableWindows.map((w) => ({ start: w.start, end: w.end }));
  for (const c of [...input.fixed, ...input.protectedSpans]) free = subtract(free, c);
  free.sort((a, b) => a.start - b.start);

  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const placed: Placed[] = [];
  const unplaced: SchedResult['unplaced'] = [];
  const done = new Set<string>();
  const failed = new Set<string>();
  let used = 0;

  // Order: deadline-bearing and higher priority first, then repeatedly pick tasks whose dependencies are resolved.
  const queue = [...input.tasks].sort((a, b) => b.priority - a.priority || (a.deadline ?? 1e9) - (b.deadline ?? 1e9) || a.id.localeCompare(b.id));
  const pending = new Set(queue.map((t) => t.id));
  while (pending.size) {
    const next = queue.find((t) => pending.has(t.id) && (t.dependsOn ?? []).every((d) => done.has(d) || failed.has(d) || !byId.has(d)));
    if (!next) { for (const id of pending) unplaced.push({ taskId: id, reason: '依存関係が循環しています' }); break; }
    pending.delete(next.id);
    const blocker = (next.dependsOn ?? []).find((d) => failed.has(d));
    if (blocker) { failed.add(next.id); unplaced.push({ taskId: next.id, reason: `依存タスク(${blocker})が未配置のため配置しません` }); continue; }
    if (used + next.duration > input.workLimitMinutes) { failed.add(next.id); unplaced.push({ taskId: next.id, reason: '1日の作業上限を超えるため配置しません' }); continue; }
    const depEnd = Math.max(0, ...(next.dependsOn ?? []).map((d) => placed.find((p) => p.taskId === d)?.end ?? 0));
    let slot: Placed | null = null;
    for (const f of free) {
      const start = Math.max(f.start, depEnd);
      const end = start + next.duration;
      if (end <= f.end && (next.deadline === undefined || end <= next.deadline)) { slot = { taskId: next.id, start, end }; break; }
    }
    if (!slot) {
      failed.add(next.id);
      unplaced.push({ taskId: next.id, reason: next.deadline !== undefined ? '締切までに連続した空き時間がありません' : '連続した空き時間がありません' });
      continue;
    }
    placed.push(slot);
    free = subtract(free, slot);
    used += next.duration;
    done.add(next.id);
  }
  placed.sort((a, b) => a.start - b.start);
  return { placed, unplaced };
}
