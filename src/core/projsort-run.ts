/** Runs the project auto-sort over open tasks in no project. Rules always; the AI when given. */
import type { Service } from './service';
import { ruleSort, aiSortPrompt, parseAiSort, combine, autoTarget, proposals, sameProject, type SortItem, type SortVerdict } from './projsort';
import { FROM, body, who, type Ask } from './triage-run';
import { jevSortRequest, jevSortVerdict, jevProjectAnswers, pool, type JevAsk } from './jev';

export interface SortRunResult { judged: number; moved: number; created: number }

/** jev picks among existing projects and registered courses; Codex (ai) looks at what is left, for new project names. */
export async function runProjectSort(svc: Service, opts: { ai: Ask | null; jev?: JevAsk | null }): Promise<SortRunResult> {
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
    const ai: Map<string, SortVerdict> = new Map();
    if (opts.jev && left.length) {
      const ask = opts.jev;
      const got = await pool(left, 4, async (it) => {
        const pre = jevProjectAnswers.get(it.id); jevProjectAnswers.delete(it.id);
        // An answer from the inbox request counts only if the project still exists (or is a course with no project yet).
        if (pre && (!pre.project || ps.some((p) => p.id === pre.project))) return pre;
        try { const { req, options } = jevSortRequest(it, ps, courses); return jevSortVerdict(it.id, await ask(req), options); } catch { return null; }
      });
      for (const v of got) if (v) ai.set(v.id, v);
    }
    // Codex: what Jev could not place (and the names of things with no project yet, which Jev cannot write).
    const rest = left.filter((it) => { const v = ai.get(it.id); return !v || !(autoTarget(v)); });
    if (opts.ai && rest.length) { try { for (const v of parseAiSort(await opts.ai(aiSortPrompt(rest, ps, courses, examples)), rest.map((x) => x.id), ps, courses) ?? []) { const j = ai.get(v.id); if (!j || v.newName || autoTarget(v)) ai.set(v.id, v); } } catch { /* rules only this time */ } }
    for (const it of items) {
      const v = combine(rules.get(it.id), ai.get(it.id));
      // Without the AI, a task the rules could not place waits for the AI instead of being marked as sorted.
      const anyAi = !!(opts.ai || opts.jev);
      if (!v || (!anyAi && !v.project && !v.newName)) { if (anyAi) { svc.markProjectSorted(it.id, null, 0, ''); res.judged++; } continue; }
      res.judged++;
      const t = autoTarget(v);
      // The AI's verdicts are recorded (the rules' are not: they only act on names written in the task).
      const note = (value: string) => { if (v.by === 'ai') svc.judgments.record({ taskId: it.id, decision: 'project', aiValue: value, conf: v.confidence, engine: v.engine === 'jev' ? 'jev' : 'codex', probs: v.probs ?? null }); };
      if (t && 'project' in t) { if (svc.autoProject(it.id, t.project, v.by, v.reason)) { res.moved++; note(t.project); } continue; }
      if (t && 'course' in t) {
        const before = projects().length;
        const p = svc.ensureProject(t.course, sameProject);
        if (p.ok && svc.autoProject(it.id, p.data.id, v.by, v.reason)) { res.moved++; note(p.data.id); if (projects().length > before) res.created++; }
        continue;
      }
      svc.markProjectSorted(it.id, v.newName, v.confidence, v.reason);
      note('none');
    }
  }
  return res;
}

/** "Make a project 'キャンプ' with these 4 tasks?" — from the AI's new names, not the ones the user said no to. */
export function projectProposals(svc: Service, dismissed: string[]) { return proposals(svc.projectNewRows(), dismissed); }
