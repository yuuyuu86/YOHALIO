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
