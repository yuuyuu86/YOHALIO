/** Runs the project auto-sort over open tasks in no project. Rules always; the AI when given. */
import type { Service } from './service';
import { ruleSort, aiSortPrompt, parseAiSort, combine, autoTarget, proposals, sameProject, type SortItem, type SortVerdict } from './projsort';
import { FROM, body, who, type Ask } from './triage-run';

export interface SortRunResult { judged: number; moved: number; created: number }

export async function runProjectSort(svc: Service, opts: { ai: Ask | null }): Promise<SortRunResult> {
  const res: SortRunResult = { judged: 0, moved: 0, created: 0 };
  const queue = svc.projectQueue();
  if (!queue.length) return res;
  const courses = svc.courseNames();
  const projects = () => svc.listProjects().map((p) => ({ id: p.id, name: p.name }));
  // What the user placed themselves is the example to follow.
  const examples = svc.listTasks().filter((t) => !t.parent_id && t.project_name && t.project_by === 'user').slice(-20).map((t) => ({ title: t.title, project: t.project_name! }));
  for (let i = 0; i < queue.length; i += 20) {
    const batch = queue.slice(i, i + 20);
    const items: SortItem[] = batch.map((q) => ({ id: q.id, title: q.title, text: body(q.text), from: q.integrationId ? FROM[q.integrationId] ?? null : null, sender: who(q.text) }));
    const ps = projects();
    const rules = new Map(ruleSort(items, ps, courses).map((v) => [v.id, v]));
    const left = items.filter((it) => { const r = rules.get(it.id); return !(r?.project || r?.newName); });
    let ai: Map<string, SortVerdict> = new Map();
    if (opts.ai && left.length) { try { ai = new Map((parseAiSort(await opts.ai(aiSortPrompt(left, ps, courses, examples)), left.map((x) => x.id), ps, courses) ?? []).map((v) => [v.id, v])); } catch { /* rules only this time */ } }
    for (const it of items) {
      const v = combine(rules.get(it.id), ai.get(it.id));
      // Without the AI, a task the rules could not place waits for the AI instead of being marked as sorted.
      if (!v || (!opts.ai && !v.project && !v.newName)) { if (opts.ai) { svc.markProjectSorted(it.id, null, 0, ''); res.judged++; } continue; }
      res.judged++;
      const t = autoTarget(v);
      if (t && 'project' in t) { if (svc.autoProject(it.id, t.project, v.by, v.reason)) res.moved++; continue; }
      if (t && 'course' in t) {
        const before = projects().length;
        const p = svc.ensureProject(t.course, sameProject);
        if (p.ok && svc.autoProject(it.id, p.data.id, v.by, v.reason)) { res.moved++; if (projects().length > before) res.created++; }
        continue;
      }
      svc.markProjectSorted(it.id, v.newName, v.confidence, v.reason);
    }
  }
  return res;
}

/** "Make a project 'キャンプ' with these 4 tasks?" — from the AI's new names, not the ones the user said no to. */
export function projectProposals(svc: Service, dismissed: string[]) { return proposals(svc.projectNewRows(), dismissed); }
