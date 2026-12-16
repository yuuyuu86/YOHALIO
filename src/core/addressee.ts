/**
 * Who a mail is written to, from its To / CC headers (the user's rule: the reply is the task, and only when it is the user's).
 * A mail where the user is only in CC (or reached through a list) and someone else is in To is not the user's to do.
 * The user's own address is learned on this Mac as the address that appears most often in To; it is sent nowhere.
 */
export const addrs = (h: string | null | undefined): string[] => [...(h ?? '').matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0].toLowerCase());

/** The line stored with the mail, so the judges see it too. */
export function toLine(to: string | null, cc: string | null): string {
  const t = addrs(to), c = addrs(cc);
  return t.length || c.length ? `宛先: To ${t.join(', ') || '-'} / CC ${c.join(', ') || '-'}` : '';
}
export function readToLine(text: string): { to: string[]; cc: string[] } | null {
  const m = /^宛先: To (.*) \/ CC (.*)$/m.exec(text);
  return m ? { to: addrs(m[1]), cc: addrs(m[2]) } : null;
}

/** The most frequent To address, once it has been seen in at least 3 mails and in most of them. */
export function guessMe(counts: Record<string, number>, mails: number): string | null {
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 3 && top[1] >= mails * 0.5 ? top[0] : null;
}

/** 'me': the user is in To. 'other': someone else is in To and the user is not (only CC, or not listed: a list). null: unknown. */
export function addressee(text: string, me: string | null): 'me' | 'other' | null {
  const h = readToLine(text); if (!h || !me) return null;
  if (h.to.includes(me)) return 'me';
  return h.to.length ? 'other' : null;
}

/* ---- The name a mail opens with (「鈴木様」「田中さん、」): written to someone else when it is not the user's name ---- */
const GROUP = /^(各位|皆|みな|関係者|ご担当者|担当者|全員|学生|保護者|会員|お客様|ユーザー|参加者)/;
/** The person a mail is addressed to in its first line, if it opens with one (「鈴木様」「Dear Ms. Lee」). Groups (「皆様」) give null. */
export function salutationOf(body: string): string | null {
  const first = body.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  const m = /^(?:Dear\s+(?:Mr\.?|Ms\.?|Mrs\.?|Dr\.?|Prof\.?)?\s*([A-Za-z][A-Za-z .'-]{1,40}?)[,:]|(\S{1,20}?)\s*(?:様|さま|殿|さん|くん|君|先生)[、,\s]|(\S{1,20}?)\s*(?:様|さま|殿|先生)$)/.exec(first);
  const name = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  if (!name || GROUP.test(name)) return null;
  return name;
}
/** Pieces of the user's own name (from their Slack profile) to recognise it in a greeting: each word and each two-letter piece of a Japanese name. */
export function namePieces(names: string[]): string[] {
  const out = new Set<string>();
  for (const n of names) for (const w of n.normalize('NFKC').split(/[\s.・_]+/).filter(Boolean)) {
    if (/^[A-Za-z]+$/.test(w)) { if (w.length >= 3) out.add(w.toLowerCase()); continue; }
    const cjk = w.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, '');
    for (let i = 0; i + 2 <= cjk.length; i++) out.add(cjk.slice(i, i + 2));
  }
  return [...out];
}
/** 'other' when the greeting names someone and none of it is the user's name. Unknown (no greeting, or the user's name unknown): null. */
export function salutedOther(body: string, mine: string[]): boolean | null {
  const n = salutationOf(body); if (!n || !mine.length) return null;
  const x = n.normalize('NFKC').toLowerCase();
  return !mine.some((p) => x.includes(p));
}
