/**
 * Local assistant: answers questions about the user's own tasks and plan without calling any AI.
 * Deterministic and offline. When a real AI provider passes gate G1 it can sit behind the same interface.
 */
export interface AsstTask { id: string; title: string; status: string; estimatedMinutes: number | null; dueDate: string | null; dueAt: number | null; certainty: string; projectName: string | null }
export interface AsstContext {
  now: Date;
  tasks: AsstTask[]; // active (accepted / own) tasks
  candidates: { id: string; title: string }[];
  plan: { placed: { taskId: string; title: string; start: string; end: string }[]; unplaced: { taskId: string; title: string; reason: string }[] };
  reviewRuns: { id: string; title: string | null }[];
  workLimitMinutes: number;
  dayStart?: number; dayEnd?: number;
}
export type AsstAction = { kind: 'create_task'; title: string } | { kind: 'open'; screen: 'Today' | 'Inbox' | 'Calendar' | 'AI Agents' } | { kind: 'start_task'; taskId: string };
export interface AsstAnswer { intent: string; text: string; items?: string[]; actions?: { label: string; action: AsstAction }[] }

const has = (q: string, ...words: string[]) => words.some((w) => q.includes(w));
const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);

function daysUntil(t: AsstTask, now: Date): number | null {
  let d: Date | null = null;
  if (t.dueDate) { const [y, m, dd] = t.dueDate.split('-').map(Number); d = new Date(y, m - 1, dd); }
  else if (t.dueAt) { const x = new Date(t.dueAt); d = new Date(x.getFullYear(), x.getMonth(), x.getDate()); }
  if (!d) return null;
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

/** Extracts "Xを追加" / "追加: X" / "タスク: X" as a task title. Returns null if the question is not an add request. */
export function parseAdd(q: string): string | null {
  const m = q.match(/^(?:追加|タスク|add)\s*[:：]\s*(.+)$/i) ?? q.match(/^(.+?)\s*(?:を|って)\s*(?:タスクに)?(?:追加|登録)(?:して|する|しといて)?[。!！]?$/);
  const t = m?.[1]?.trim();
  return t && t.length <= 200 ? t : null;
}

export function answer(raw: string, c: AsstContext): AsstAnswer {
  const q = raw.trim().toLowerCase();
  if (!q) return { intent: 'empty', text: '質問を入力してください。' };

  const add = parseAdd(raw.trim());
  if (add) return { intent: 'add', text: `「${add}」をタスクにしますか?`, actions: [{ label: 'タスクに追加', action: { kind: 'create_task', title: add } }] };

  const nowMin = c.now.getHours() * 60 + c.now.getMinutes();
  const upcoming = c.plan.placed.filter((p) => toMin(p.end) > nowMin);
  const work = c.plan.placed.reduce((s, p) => s + toMin(p.end) - toMin(p.start), 0);

  if (has(q, '次', 'なにから', '何から', 'next', 'まず', 'やること')) {
    const inProg = c.tasks.find((t) => t.status === 'in_progress');
    if (inProg) return { intent: 'next', text: `いまは「${inProg.title}」の作業中です。終わったら完了にしてください。` };
    const p = upcoming[0];
    if (!p) return c.tasks.length ? { intent: 'next', text: '今日の空き時間に入る作業はありません。残りは明日に回せます。' } : { intent: 'next', text: '取り組むタスクはありません。', actions: c.candidates.length ? [{ label: 'Inboxを開く', action: { kind: 'open', screen: 'Inbox' } }] : undefined };
    return { intent: 'next', text: `次は「${p.title}」です(${p.start}〜${p.end})。`, actions: [{ label: '作業を開始', action: { kind: 'start_task', taskId: p.taskId } }] };
  }
  if (has(q, '期限', '締切', 'しめきり', '〆切', '急ぎ', '急ぐ', 'due', '遅れ', '超過')) {
    const soon = c.tasks.map((t) => ({ t, d: daysUntil(t, c.now) })).filter((x) => x.d !== null && x.d <= 3).sort((a, b) => a.d! - b.d!);
    if (!soon.length) return { intent: 'due', text: '3日以内に期限が来るタスクはありません。' };
    return { intent: 'due', text: `期限が近いタスクが${soon.length}件あります。`, items: soon.map(({ t, d }) => `${t.title} — ${d! < 0 ? `${-d!}日超過` : d === 0 ? '今日まで' : d === 1 ? '明日まで' : `あと${d}日`}${t.dueDate && t.certainty !== 'confirmed' ? '(推定)' : ''}`) };
  }
  if (has(q, 'inbox', '受信', '候補', '確認待ち', '依頼')) {
    if (!c.candidates.length) return { intent: 'inbox', text: '確認待ちの依頼はありません。' };
    return { intent: 'inbox', text: `確認待ちの依頼が${c.candidates.length}件あります。タスクに追加しても、Todayで「今日やる」を選ぶまで予定には入りません。`, items: c.candidates.slice(0, 5).map((x) => x.title), actions: [{ label: 'Inboxを開く', action: { kind: 'open', screen: 'Inbox' } }] };
  }
  if (has(q, '成果物', 'エージェント', 'agent', 'ai', 'レビュー', '下書き')) {
    if (!c.reviewRuns.length) return { intent: 'agents', text: '確認待ちの成果物はありません。' };
    return { intent: 'agents', text: `確認待ちの成果物が${c.reviewRuns.length}件あります。`, items: c.reviewRuns.slice(0, 5).map((r) => r.title ?? '作業'), actions: [{ label: 'AI Agentsを開く', action: { kind: 'open', screen: 'AI Agents' } }] };
  }
  if (has(q, '空き', '自由', '余裕', '休憩', 'ひま', '暇', 'free')) {
    const end = c.dayEnd ?? 18 * 60; const remainingDay = Math.max(0, end - Math.max(nowMin, c.dayStart ?? 9 * 60));
    const remainingWork = upcoming.reduce((s, p) => s + toMin(p.end) - Math.max(toMin(p.start), nowMin), 0);
    return { intent: 'free', text: remainingDay ? `${Math.floor(end / 60)}時${end % 60 ? `${end % 60}分` : ''}までの残り${dur(remainingDay)}のうち、予定した作業は${dur(remainingWork)}です。` : `今日の作業時間(〜${Math.floor(end / 60)}:${String(end % 60).padStart(2, '0')})は終わりました。` };
  }
  if (has(q, '進捗', '残り', 'どれくらい', 'どのくらい', '何件', 'なんけん', '量', 'progress')) {
    const total = c.tasks.reduce((s, t) => s + (t.estimatedMinutes ?? 0), 0);
    return { intent: 'progress', text: `未完了のタスクは${c.tasks.length}件、見積もり合計${dur(total)}です。今日は${dur(work)}を予定(上限${dur(c.workLimitMinutes)})。${c.plan.unplaced.length ? `${c.plan.unplaced.length}件は今日に入りません。` : ''}` };
  }
  if (has(q, '今日', '予定', 'スケジュール', 'カレンダー', 'today', 'plan')) {
    if (!c.plan.placed.length) return { intent: 'today', text: '今日の予定に入っている作業はありません。' };
    return { intent: 'today', text: `今日は${c.plan.placed.length}件、合計${dur(work)}の作業を予定しています。`, items: c.plan.placed.map((p) => `${p.start}–${p.end} ${p.title}`), actions: [{ label: 'Calendarを開く', action: { kind: 'open', screen: 'Calendar' } }] };
  }
  // Fallback: search titles.
  const hit = c.tasks.filter((t) => t.title.toLowerCase().includes(q)).slice(0, 5);
  if (hit.length) return { intent: 'search', text: `「${raw.trim()}」に一致するタスクが${hit.length}件あります。`, items: hit.map((t) => t.title + (t.projectName ? `(${t.projectName})` : '')) };
  return {
    intent: 'help',
    text: 'まだAIには接続していないため、あなたのタスクと予定についてだけ答えられます。例:「次は?」「期限が近いのは?」「今日の予定」「空き時間は?」「Inboxは?」「〇〇を追加」',
  };
}
