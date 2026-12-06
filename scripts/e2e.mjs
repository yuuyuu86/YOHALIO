// Minimal CDP e2e: launches the built Electron app, drives the vertical slice, saves screenshots.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';

const port = 9333;
const userData = mkdtempSync(join(tmpdir(), 'yohalio-e2e-'));
const proc = spawn(electron, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '.'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => writeFileSync(`docs/screenshots/${name}.png`, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
const click = (text) => ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(text)}))?.click()`);
let failed = 0; const check = (n, c) => { console.log(c ? 'PASS' : 'FAIL', n); if (!c) failed++; };

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) { await sleep(500); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
  await sleep(1500);
  check('preload exposes only typed api (no require/process)', await ev(`typeof window.yohalio.tasks==='function' && typeof window.require==='undefined' && typeof window.process==='undefined'`));
  await shot('01_today_empty');
  await click('Inbox'); await sleep(300);
  await click('取り込む'); await sleep(500);
  check('candidate appears in Inbox', (await ev('document.body.innerText')).includes('受諾して予定に入れる'));
  await shot('02_inbox');
  await click('受諾して予定に入れる'); await sleep(500);
  await click('Today'); await sleep(400);
  check('accepted task on Today and plan placed', (await ev('document.body.innerText')).includes('AIに下書きを依頼'));
  await shot('03_today');
  await click('AIに下書きを依頼'); await sleep(600);
  check('mock run is labelled demo', (await ev('document.body.innerText')).includes('デモ'));
  const blocked = await ev(`window.yohalio.executeSend({to:'a@example.test',body:'x'})`);
  check('un-approved send is denied', blocked.ok === false && blocked.error.code === 'APPROVAL_REQUIRED');
  await click('送信の承認を依頼'); await sleep(300);
  await click('承認'); await sleep(300);
  await click('送信を実行'); await sleep(400);
  check('send recorded only after approval', (await ev('document.body.innerText')).includes('実際には送信していません'));
  await shot('04_agents');
  await click('Projects'); await sleep(300);
  await ev(`(()=>{const i=document.querySelector('input[aria-label="プロジェクト名"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'学校の課題');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('作成'); await sleep(500);
  check('project created with ratio label', (await ev('document.body.innerText')).includes('完了 0 / 0 件'));
  await click('デモデータを同期'); await sleep(600);
  const cw = await ev('document.body.innerText');
  check('classroom demo: Tokyo due shown, failed submission is unknown', cw.includes('2026/12/7 12:00') && cw.includes('不明(取得できていません)'));
  await shot('06_classroom_demo');
  await click('Today'); await sleep(300);
  await ev(`(()=>{const i=document.querySelector('input[aria-label="タスクを追加"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'手動タスク');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('追加'); await sleep(500);
  check('manual task added', (await ev('document.body.innerText')).includes('手動タスク'));
  await ev(`document.querySelector('button[aria-label="手動タスク を削除"]').click()`); await sleep(400);
  check('delete then undo restores', !(await ev('document.body.innerText')).includes('手動タスク 60') );
  await click('元に戻す'); await sleep(500);
  check('undo restored task', (await ev('document.body.innerText')).includes('手動タスク'));
  await click('Settings'); await sleep(400);
  check('integrations show gates not passed', (await ev('document.body.innerText')).includes('停止中(ゲート未合格)'));
  await shot('05_settings');
} catch (e) { console.error(e); failed++; }
proc.kill();
process.exit(failed ? 1 : 0);
