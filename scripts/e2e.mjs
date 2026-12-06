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
  await click('Today'); await sleep(300);
  await click('作業を開始'); await sleep(400);
  check('start marks task in progress', (await ev('document.body.innerText')).includes('作業中'));
  await ev(`document.querySelector('button[aria-label$="を編集"]').click()`); await sleep(300);
  await ev(`(()=>{const i=document.querySelector('form.banner input[type=date]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'2026-12-20');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('保存'); await sleep(500);
  check('edit saves user-specified deadline as confirmed (no 推定)', (await ev('document.body.innerText')).includes('2026-12-20 ・'));
  // accessibility audit on every screen
  const a11y = [];
  for (const sc of ['Today', 'Inbox', 'Projects', 'Calendar', 'AI Agents', 'Memory', 'Settings']) {
    await click(sc); await sleep(250);
    a11y.push(...(await ev(`[...document.querySelectorAll('button,input,textarea,select')].filter(e=>!(e.getAttribute('aria-label')||e.textContent.trim()||e.labels?.length||e.placeholder)).map(e=>e.outerHTML.slice(0,60))`)).map((x) => `${sc}: ${x}`));
    if (!(await ev(`!!document.querySelector('h1')`))) a11y.push(`${sc}: no h1`);
    if (!(await ev(`!!document.querySelector('img[alt="YOHALIO"]')`))) a11y.push(`${sc}: no logo`);
  }
  check('a11y: all controls named, h1 and logo on all 7 screens', a11y.length === 0); if (a11y.length) console.log(a11y);
  const nav = await ev(`JSON.stringify({load: Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd), heapMB: Math.round(performance.memory.usedJSHeapSize/1e6*10)/10})`);
  writeFileSync('docs/measurements.json', JSON.stringify({ measuredAt: new Date().toISOString(), note: 'single local run, Apple Silicon dev machine, mock data; not a benchmark', renderer: JSON.parse(nav) }, null, 2));
  await click('Memory'); await sleep(300);
  await ev(`(()=>{const i=document.querySelector('input[aria-label="記憶を追加"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'夜は作業しない');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('追加'); await sleep(400);
  check('memory added as user-origin', (await ev('document.body.innerText')).includes('あなたが入力'));
  await click('無効にする'); await sleep(300);
  check('memory can be disabled', (await ev('document.body.innerText')).includes('無効'));
  await shot('07_memory');
  await click('Settings'); await sleep(400);
  check('integrations show gates not passed', (await ev('document.body.innerText')).includes('停止中(ゲート未合格)'));
  await shot('05_settings');
} catch (e) { console.error(e); failed++; }
proc.kill();
process.exit(failed ? 1 : 0);
