/**
 * A short title for lists. The full title stays on the task (shown in the detail and on hover).
 *  - Calendar invites: 「招待: 事前チェック（4-6 425A） - 2026年 12月 16日 …」 → 「事前チェック」 (the time is shown on the right)
 *  - Classroom work: 「後期第11回「補点課題」提出場所(基礎数学I（1年生）)」 → 「補点課題」 with the tag 「基礎数学I」
 */
export function shortTitle(title: string, fromClassroom = false): { text: string; tag: string | null } {
  let t = title.trim();
  let tag: string | null = null;
  const invite = /^\s*(?:更新された招待|招待を更新しました|招待|会議出席依頼|updated invitation|invitation)\s*[:：]\s*/i;
  if (invite.test(t)) {
    t = t.replace(invite, '');
    t = t.split(/\s+[-–—@]\s+/)[0];                     // drop 「 - 2026年 12月 16日 …」 / 「 @ Wed Dec 16 …」
    t = t.replace(/[（(][^（()）]*[）)]\s*$/, '').trim();  // drop a room in brackets at the end
    return { text: t || title, tag: null };
  }
  if (fromClassroom) {
    // The course name is the last bracket, which may hold its own bracket: 「(基礎数学I（1年生）)」
    const m = /[（(]((?:[^（()）]|[（(][^（()）]*[）)])+)[）)]\s*$/.exec(t);
    if (m) { tag = m[1].replace(/[（(][^（()）]*[）)]/g, '').trim() || null; t = t.slice(0, m.index).trim(); }
    const q = /「([^」]{2,})」/.exec(t);                    // the assignment's own name in 「」
    if (q) t = q[1];
    return { text: t || title, tag };
  }
  return { text: t, tag: null };
}
