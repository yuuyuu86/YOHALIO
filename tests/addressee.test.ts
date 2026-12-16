import { describe, it, expect } from 'vitest';
import { toLine, readToLine, guessMe, addressee } from '../src/core/addressee';
import { openDb } from '../src/core/db';
import { Service } from '../src/core/service';
import { runTriage } from '../src/core/triage-run';

describe('who a mail is written to', () => {
  it('stores To / CC as a line and reads it back', () => {
    const l = toLine('"Yamada" <Yamada@corp.example>, me@x.example', 'Team <team@corp.example>');
    expect(l).toBe('宛先: To yamada@corp.example, me@x.example / CC team@corp.example');
    expect(readToLine(`件名\n本文\n${l}\n— 送り主`)).toEqual({ to: ['yamada@corp.example', 'me@x.example'], cc: ['team@corp.example'] });
  });
  it('learns the user\'s address as the one most often in To', () => {
    expect(guessMe({ 'me@x.example': 8, 'a@x.example': 2 }, 10)).toBe('me@x.example');
    expect(guessMe({ 'me@x.example': 2 }, 2)).toBeNull(); // too few mails yet
    expect(guessMe({ 'a@x.example': 3, 'b@x.example': 3 }, 10)).toBeNull(); // no clear one
  });
  it('someone else in To and the user only in CC: not the user\'s', () => {
    const me = 'me@x.example';
    expect(addressee('件名\n宛先: To boss@corp.example / CC me@x.example', me)).toBe('other');
    expect(addressee('件名\n宛先: To boss@corp.example, me@x.example / CC -', me)).toBe('me');
    expect(addressee('件名\n本文だけ', me)).toBeNull();
    expect(addressee('件名\n宛先: To boss@corp.example / CC me@x.example', null)).toBeNull();
  });
  it('the inbox leaves such a mail for the user without asking any AI', async () => {
    const svc = new Service(openDb(':memory:'));
    const r = svc.ingest({ externalId: 'g1', text: 'Re: 出張精算\n山本さん、精算を確認してください\n宛先: To yamamoto@corp.example / CC me@x.example\n— 部署', recipient: 'self' });
    const id = r.ok ? r.data.taskId! : '';
    let asked = 0;
    await runTriage(svc, { ai: null, auto: true, me: 'me@x.example', jev: async () => { asked++; return { answers: { kind: { choice: 'task', confidence: 0.99 } } }; } });
    expect(asked).toBe(0);
    expect(svc.getTask(id)).toMatchObject({ status: 'detected', triage_kind: 'unsure' });
  });
});
