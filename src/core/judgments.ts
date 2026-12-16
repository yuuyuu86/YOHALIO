/**
 * The record of AI judgements and the user's corrections, for every kind of decision the app makes.
 * It measures how often the AI agrees with the user, and it is the training data for the small model
 * stacked on Jev's probabilities (src/core/stack.ts). Everything stays in the local database.
 *
 * A judgement counts only when the user acted on it (accepted, declined, moved, changed); a judgement
 * the user never touched says nothing either way.
 */
import type { DatabaseSync } from 'node:sqlite';

export type Decision = 'triage' | 'dup' | 'project' | 'calendar' | 'slack' | 'weight' | 'priority';
export const DECISIONS: Decision[] = ['triage', 'dup', 'project', 'calendar', 'slack', 'weight', 'priority'];
export const DECISION_LABEL: Record<Decision, string> = {
  triage: 'タスクに入れるか', dup: '既存のタスクと同じか', project: 'プロジェクト', calendar: 'カレンダーの予定と同じか',
  slack: 'Slackの依頼か', weight: '種類', priority: '優先度',
};
export type Engine = 'jev' | 'codex' | 'rule' | 'stack';
export interface Judgment { taskId: string; decision: Decision; aiValue: string; conf: number | null; engine: Engine; probs?: Record<string, number> | null }
export interface LabeledRow { aiValue: string; userValue: string; conf: number | null; engine: string; probs: Record<string, number> | null }

export class Judgments {
  constructor(private db: DatabaseSync) {}
  /** The AI's latest word on this task and decision. A correction the user made earlier stays. */
  record(j: Judgment, at = Date.now()): void {
    this.db.prepare(`INSERT INTO ai_judgments(task_id, decision, ai_value, conf, engine, probs, at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(task_id, decision) DO UPDATE SET ai_value=excluded.ai_value, conf=excluded.conf, engine=excluded.engine, probs=excluded.probs, at=excluded.at`)
      .run(j.taskId, j.decision, j.aiValue, j.conf, j.engine, j.probs ? JSON.stringify(j.probs) : null, at);
  }
  /** What the user decided. Only kept when the AI judged this task for this decision. */
  correct(taskId: string, decision: Decision, userValue: string, at = Date.now()): boolean {
    return this.db.prepare('UPDATE ai_judgments SET user_value=?, user_at=? WHERE task_id=? AND decision=?').run(userValue, at, taskId, decision).changes > 0;
  }
  get(taskId: string, decision: Decision): { aiValue: string; userValue: string | null; engine: string } | null {
    const r = this.db.prepare('SELECT ai_value AS aiValue, user_value AS userValue, engine FROM ai_judgments WHERE task_id=? AND decision=?').get(taskId, decision) as { aiValue: string; userValue: string | null; engine: string } | undefined;
    return r ?? null;
  }
  /** Per decision: of the last `limit` judgements the user acted on, how many the AI got right. */
  stats(limit = 50): { decision: Decision; label: string; n: number; agree: number; total: number }[] {
    return DECISIONS.map((d) => {
      // "unsure" asked the user instead of deciding: it is neither right nor wrong, so it is left out of the score.
      // 'skip': the user passed on it in practice — no answer.
      const rows = this.db.prepare("SELECT ai_value, user_value FROM ai_judgments WHERE decision=? AND user_value IS NOT NULL AND user_value <> 'skip' AND ai_value <> 'unsure' ORDER BY user_at DESC LIMIT ?").all(d, limit) as { ai_value: string; user_value: string }[];
      const total = (this.db.prepare("SELECT COUNT(*) AS n FROM ai_judgments WHERE decision=? AND user_value IS NOT NULL AND user_value <> 'skip'").get(d) as { n: number }).n;
      return { decision: d, label: DECISION_LABEL[d], n: rows.length, agree: rows.filter((r) => sameValue(d, r.ai_value, r.user_value)).length, total };
    });
  }
  /** Judgements the user acted on, oldest first, for training. Only those that carry Jev's probabilities when `withProbs`. */
  labeled(decision: Decision, withProbs = true): LabeledRow[] {
    const rows = this.db.prepare(`SELECT ai_value, user_value, conf, engine, probs FROM ai_judgments WHERE decision=? AND user_value IS NOT NULL ${withProbs ? 'AND probs IS NOT NULL' : ''} ORDER BY user_at`).all(decision) as { ai_value: string; user_value: string; conf: number | null; engine: string; probs: string | null }[];
    return rows.map((r) => ({ aiValue: r.ai_value, userValue: r.user_value, conf: r.conf, engine: r.engine, probs: r.probs ? JSON.parse(r.probs) as Record<string, number> : null }));
  }
}

export function sameValue(_d: Decision, ai: string, user: string): boolean { return ai === user; }
