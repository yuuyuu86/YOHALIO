#!/usr/bin/env node
/**
 * Put the Jev (TypeSafe AI) API key into the macOS Keychain for YOHALIO and the evals.
 *   npm run jev:key            asks for the key (hidden), checks it with one made-up request, saves it
 *   npm run jev:key -- --check checks the saved key
 *   npm run jev:key -- --remove deletes it
 * The key is never printed, written to a file, or passed on a command line.
 */
import { execFileSync, spawnSync } from 'node:child_process';
const S = 'YOHALIO-jev', A = 'api';
const sec = (args, opts = {}) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...opts });
const read = () => { try { return sec(['find-generic-password', '-s', S, '-a', A, '-w']).trim() || null; } catch { return null; } };
async function check(key) {
  const res = await fetch('https://api.typesafe.ai/v1/systemone', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'jev-latest', state: '件名: 明日までにアンケートに回答してください', questions: { kind: { type: 'choice', instructions: 'これは本人がやるべきことか', criteria: { task: 'やるべきこと', not: 'やらなくてよい' } } } }),
    signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return `応答 ${res.status}${res.status === 401 ? '(キーが正しくありません)' : ''}`;
  const j = await res.json(); const a = j.answers?.kind;
  return a?.choice ? null : '応答を読めませんでした';
}
const arg = process.argv[2];
if (process.platform !== 'darwin') { console.error('macOS のキーチェーンにだけ対応しています'); process.exit(1); }
if (arg === '--remove') { try { sec(['delete-generic-password', '-s', S, '-a', A]); console.log('削除しました'); } catch { console.log('保存されたキーはありません'); } process.exit(0); }
if (arg !== '--check') {
  console.log('Jev の API キーを入力してください(画面には表示されません)。');
  // -w last with no value: `security` asks for it itself, hidden, twice.
  const r = spawnSync('/usr/bin/security', ['add-generic-password', '-U', '-s', S, '-a', A, '-l', 'YOHALIO Jev API key', '-w'], { stdio: 'inherit' });
  if (r.status !== 0) { console.error('保存できませんでした'); process.exit(1); }
}
const key = read();
if (!key) { console.error('キーが保存されていません。npm run jev:key で入れてください'); process.exit(1); }
const err = await check(key);
if (err) { console.error(`Jev に接続できません: ${err}`); process.exit(1); }
console.log('OK: Jev に接続できました。キーはキーチェーンに保存されています(YOHALIO-jev)。');
