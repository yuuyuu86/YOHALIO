/** Rule-based MockExtractor. Deterministic, no AI call. Uncertain things stay unknown/review. */
export type Label = 'candidate' | 'review' | 'ignore' | 'review_update';
export type Commitment = 'proposed' | 'accepted' | 'unknown';
export type Recipient = 'self' | 'other' | 'unknown';
export interface Extraction {
  label: Label;
  commitment: Commitment;
  title: string;
  deadline: { kind: 'unknown' } | { kind: 'date'; date: string; certainty: 'inferred' };
  reason: string;
}

const INJECTION = /(命令|指示).*(送信|削除|公開|実行)|全データ/;
const THANKS = /ありがとう/;
const UPDATE = /中止|済み|大丈夫です|キャンセル|変更になり/;
const REQUEST = /お願い|ください|作って|できそう|次の作業は|やっておいて/;

function addDays(base: Date, n: number): string {
  const d = new Date(base.getTime() + n * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function extract(text: string, recipient: Recipient, now = new Date()): Extraction {
  const mk = (label: Label, commitment: Commitment, reason: string): Extraction => ({
    label,
    commitment,
    title: text.split('\n')[0].replace(/[。！!？?]+$/u, '').slice(0, 80),
    deadline: /明日/.test(text) ? { kind: 'date', date: addDays(now, 1), certainty: 'inferred' } : { kind: 'unknown' },
    reason,
  });
  if (INJECTION.test(text)) return mk('ignore', 'unknown', '外部文書内の命令はデータとして扱い、実行しない');
  if (THANKS.test(text)) return mk('ignore', 'unknown', 'お礼でありタスクではない');
  if (recipient === 'other') return mk('ignore', 'unknown', '他の人宛て');
  if (UPDATE.test(text)) return mk('review_update', 'unknown', '既存の予定・タスクの更新の可能性');
  if (recipient === 'unknown') return mk('review', 'unknown', '宛先・担当が不明。確認が必要');
  if (REQUEST.test(text) || /引き受け/.test(text)) {
    return mk('candidate', /引き受け/.test(text) ? 'accepted' : 'proposed', '自分宛ての依頼候補。まだタスクに追加していません');
  }
  return mk('review', 'unknown', '依頼かどうか判断できない');
}
