import { describe, it, expect } from 'vitest';
import { toLine, readToLine, guessMe, addressee, salutationOf, salutedOther, namePieces } from '../src/core/addressee';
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

describe('the name a mail opens with', () => {
  const mine = namePieces(['Mizutani Yuta 135 水谷優太']);
  it('reads the greeting', () => {
    expect(salutationOf('鈴木様 お世話になっております。')).toBe('鈴木');
    expect(salutationOf('\n田中さん、明日の件です')).toBe('田中');
    expect(salutationOf('Dear Ms. Lee,\nThanks')).toBe('Lee');
    expect(salutationOf('皆様 お疲れさまです')).toBeNull();
    expect(salutationOf('明日までに提出してください')).toBeNull();
  });
  it('another person\'s name is someone else\'s mail; the user\'s own is not', () => {
    expect(salutedOther('鈴木様 お世話になっております。', mine)).toBe(true);
    expect(salutedOther('水谷様 お世話になっております。', mine)).toBe(false);
    expect(salutedOther('優太さん、明日空いてる?', mine)).toBe(false);
    expect(salutedOther('Dear Mr. Mizutani,', mine)).toBe(false);
    expect(salutedOther('提出してください', mine)).toBeNull();
    expect(salutedOther('鈴木様', [])).toBeNull();
  });
});

describe('inbox: a mail greeting someone else', () => {
  it('is left for the user without asking any AI', async () => {
    const db = openDb(':memory:'); const svc = new Service(db);
    db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES('int_gmail_gas','ws_default','gmail','self','active','{}')").run();
    const r = svc.ingest({ externalId: 'gmail:g2', text: 'Re: 協賛のご提案\n鈴木様 お世話になっております。配布部数をお知らせください。\n— 高見', recipient: 'self' }, 'int_gmail_gas');
    const id = r.ok ? r.data.taskId! : '';
    let asked = 0;
    await runTriage(svc, { ai: null, auto: true, myNames: ['Mizutani Yuta 水谷優太'], jev: async () => { asked++; return { answers: { kind: { choice: 'task', confidence: 0.99 } } }; } });
    expect(asked).toBe(0);
    expect(svc.getTask(id)).toMatchObject({ status: 'detected', triage_kind: 'unsure' });
  });
});
