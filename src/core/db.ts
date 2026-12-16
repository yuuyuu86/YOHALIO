import { DatabaseSync } from 'node:sqlite';
import initial from '../../schemas/001_initial.sql?raw';
import google from '../../schemas/002_google_workspace.sql?raw';

export function openDb(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  const has = db.prepare("SELECT name FROM sqlite_master WHERE name='tasks'").get();
  if (!has) {
    db.exec(initial);
    db.exec(google);
  }
  // v1.3: a task is placed on today's calendar only when the user picks 「今日やる」 (today_on = local YYYY-MM-DD).
  const cols = db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'today_on')) {
    db.exec('ALTER TABLE tasks ADD COLUMN today_on TEXT');
    // Keep what was already planned: tasks active before this change stay on today.
    db.prepare("UPDATE tasks SET today_on=? WHERE deleted_at IS NULL AND commitment IN ('accepted','not_required') AND status NOT IN ('completed','cancelled','detected','triaged')").run(localDay());
  }
  // v1.4: subtasks found by 「下調べ」 (parent_id), and the state/notes of that look-up.
  for (const [c, ty] of [['parent_id', 'TEXT'], ['prep_status', 'TEXT'], ['prep_note', 'TEXT'], ['sort_order', 'INTEGER'],
    // v1.6: dates read from the task (or set by the user): a set time on the calendar, a day to do it, and a day the user took it off 今日やる.
    ['scheduled_at', 'INTEGER'], ['scheduled_end', 'INTEGER'], ['plan_on', 'TEXT'], ['today_skip', 'TEXT'],
    // v1.7: priority judged by AI (used when the user has not set one), and why.
    ['ai_priority', 'INTEGER'], ['ai_reason', 'TEXT'], ['ai_on', 'TEXT'],
    // v1.8: what kind of task (work / errand / life), judged by AI from the title it was judged for.
    ['ai_weight', 'TEXT'], ['ai_weight_title', 'TEXT'],
    // v1.9: inbox triage. triage_auto: what the app did by itself (accepted / declined / merged / confirmed); triage_at: when it was judged.
    ['triage_auto', 'TEXT'], ['triage_by', 'TEXT'], ['triage_reason', 'TEXT'], ['triage_kind', 'TEXT'], ['triage_conf', 'REAL'], ['triage_at', 'INTEGER'], ['merged_into', 'TEXT'], ['triage_dup', 'TEXT'],
    // v1.11: project auto-sort. project_by: who put the task in its project (rule / ai / user; 'user' with no project = taken out on purpose).
    ['project_by', 'TEXT'], ['project_sorted_at', 'INTEGER'], ['ai_project_new', 'TEXT'], ['ai_project_conf', 'REAL'], ['ai_project_reason', 'TEXT'],
    // v1.13: the user set the kind themselves (the AI does not judge it again); the user said a calendar event with the same name is a different thing.
    ['weight_by', 'TEXT'], ['cal_unmatch', 'INTEGER'],
    // cal_same: Jev said the calendar event starting at this time (ms) is this task, though the names differ; cal_checked: the time it was asked for.
    ['cal_same', 'INTEGER'], ['cal_checked', 'INTEGER'],
    // triage_reply: the AI judged that the task in this mail is to reply (named 「返信: 件名」 when it becomes a task).
    ['triage_reply', 'INTEGER'],
    // triage_sub: the AI suggests this item as a subtask of the task in triage_dup.
    ['triage_sub', 'INTEGER']]) {
    if (!(db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).some((x) => x.name === c)) db.exec(`ALTER TABLE tasks ADD COLUMN ${c} ${ty}`);
  }
  // v1.10: how often the user's own decision matched the AI's verdict (one row per item, the latest decision wins).
  db.exec('CREATE TABLE IF NOT EXISTS triage_agreement (task_id TEXT PRIMARY KEY, ai_kind TEXT NOT NULL, ai_conf REAL, user_action TEXT NOT NULL, agree INTEGER, at INTEGER NOT NULL)');
  // v1.13: every AI judgement (what it said, how sure, Jev's probabilities) and the user's correction when they made one.
  // One row per task and decision; the latest judgement and the latest correction win. Stays on this Mac.
  db.exec('CREATE TABLE IF NOT EXISTS ai_judgments (task_id TEXT NOT NULL, decision TEXT NOT NULL, ai_value TEXT NOT NULL, conf REAL, engine TEXT, probs TEXT, at INTEGER NOT NULL, user_value TEXT, user_at INTEGER, PRIMARY KEY (task_id, decision))');
  db.exec("CREATE TABLE IF NOT EXISTS triage_rules (key TEXT PRIMARY KEY, label TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('accept','decline','ask')), created_at INTEGER NOT NULL)");
  return db;
}

/** Local calendar date as YYYY-MM-DD. */
export function localDay(ms = Date.now()): string { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
