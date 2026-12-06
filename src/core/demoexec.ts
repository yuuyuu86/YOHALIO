import type { Runner, Job } from './runner';

/** Demo executor: a multi-step job that advances one step per tick, with checkpoints, so stop/resume is real and testable. No external calls. */
export const DEMO_STEPS = ['資料の構成を整理', '論点を洗い出し', '比較表の下書き', '見直し', '成果物をまとめる'];
const OWNER = 'demo-exec';

export function startDemoJob(r: Runner, key: string): { id: string; duplicate: boolean } {
  return r.enqueue(key, 'demo_research', { steps: DEMO_STEPS.length, checkpoint: { done: 0 } });
}
/** One scheduling tick. Resumes from the checkpoint after pause/crash. */
export function tick(r: Runner, running: Job | undefined): Job | undefined {
  const job = running ?? r.claim(OWNER);
  if (!job) return undefined;
  const done = ((job.payload as { checkpoint?: { done: number } }).checkpoint?.done ?? 0) + 1;
  r.checkpoint(job.id, { done });
  if (done >= DEMO_STEPS.length) { r.complete(job.id, OWNER); return undefined; }
  r.heartbeat(job.id, OWNER);
  return r.get(job.id);
}
