/**
 * When should the edge notch bounce by itself? Only for something new, and only while the main window is not in front.
 * Kept pure (no Electron) so it can be tested: feed it readings, it answers with what to announce.
 */
export type PopReading = {
  now: number;
  /** Is the main window open and in front? Then nothing bounces: the user is already looking at the app. */
  appInFront: boolean;
  /** Inbox items waiting for a decision. */
  inbox: { id: string; title: string }[];
  /** Things with a start time: planned tasks and calendar events. */
  starts: { key: string; title: string; startAt: number }[];
};
export type Pop = { text: string };

const SOON = 5 * 60_000;
const hm = (ms: number) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

export class PopWatch {
  private inboxSeen: Set<string> | null = null;
  private startsSeen = new Set<string>();
  private lastPopAt = 0;
  constructor(private minGapMs = 20_000) {}

  /** One reading → at most one pop. The first reading only records what is already there (nothing bounces at launch). */
  check(r: PopReading): Pop | null {
    const fresh = this.inboxSeen ? r.inbox.filter((i) => !this.inboxSeen!.has(i.id)) : [];
    this.inboxSeen = new Set(r.inbox.map((i) => i.id));
    const soon = r.starts.filter((s) => s.startAt > r.now && s.startAt - r.now <= SOON && !this.startsSeen.has(s.key)).sort((a, b) => a.startAt - b.startAt);
    for (const s of soon) this.startsSeen.add(s.key); // announce each start once, even if the app was in front then
    if (r.appInFront) return null;
    if (r.now - this.lastPopAt < this.minGapMs) return null;
    let pop: Pop | null = null;
    if (soon.length) pop = { text: `まもなく ${hm(soon[0].startAt)} ・ ${soon[0].title}` };
    else if (fresh.length) pop = { text: fresh.length === 1 ? `受信箱に新しい依頼 ・ ${fresh[0].title}` : `受信箱に新しい依頼 ${fresh.length}件` };
    if (pop) this.lastPopAt = r.now;
    return pop;
  }
}
