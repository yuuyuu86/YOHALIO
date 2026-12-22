// CDP e2e: launches the built Electron app with a fresh profile, drives the main flows, saves light/dark screenshots.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';

const port = 20000 + Math.floor(Math.random() * 20000); // fresh port: a previous run's Electron may still hold the old one
const userData = mkdtempSync(join(tmpdir(), 'yohalio-e2e-'));
// The test windows are usually behind other windows; without these Chromium throttles timers, animations and resize
// handling there, which made the layout and notch-animation checks flaky.
const NO_THROTTLE = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
const proc = spawn(electron, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, ...NO_THROTTLE, '.'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
mkdirSync('docs/screenshots', { recursive: true });
const shot = async (name) => writeFileSync(`docs/screenshots/${name}.png`, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
const theme = (v) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });
const click = (text, scope = 'document') => ev(`(()=>{const b=[...${scope}.querySelectorAll('button,[role=menuitem]')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(text)})&&!b.disabled);if(b){b.click();return true}return false})()`);
const clickLabel = (label) => ev(`(()=>{const b=document.querySelector('[aria-label=${JSON.stringify(label)}]');if(b){b.click();return true}return false})()`);
const type = (selector, value) => ev(`(()=>{const i=document.querySelector(${JSON.stringify(selector)});const p=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
const submit = (selector) => ev(`document.querySelector(${JSON.stringify(selector)}).closest('form').requestSubmit()`);
const text = () => ev('document.body.innerText');
const openTask = (title) => ev(`(()=>{const o=[...document.querySelectorAll('main .opener')].find(e=>e.querySelector('.t')?.textContent===${JSON.stringify(title)});if(o){o.click();return true}return false})()`);
const until = async (expr, ms = 5000) => { for (let t = 0; t < ms; t += 250) { if (await ev(expr)) return true; await sleep(250); } return false; };
const nav = async (s) => { await ev(`document.querySelector('nav.side .nav[data-screen=${JSON.stringify(s)}]').click()`); await sleep(350); };
let failed = 0; const check = (n, c) => { console.log(c ? 'PASS' : 'FAIL', n); if (!c) failed++; };

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) { await sleep(500); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('#notch')); } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await theme('light');
  await sleep(1500);

  await ev(`localStorage.setItem('yohalio.dev','1')`); await ev('location.reload()'); await sleep(1500); // developer view: demo flows are exercised below
  check('preload exposes only typed api (no require/process)', await ev(`typeof window.yohalio.tasks==='function' && typeof window.require==='undefined' && typeof window.process==='undefined'`));
  check('no generic invoke on the bridge', await ev(`!('invoke' in window.yohalio) && !('send' in window.yohalio)`));

  // Inbox: ingest -> candidate -> accept
  await nav('Inbox');
  await type('input[aria-label="依頼の本文"]', '明日までに比較資料を作ってください。');
  await submit('input[aria-label="依頼の本文"]'); await sleep(600);
  check('candidate appears in Inbox', (await text()).includes('明日までに比較資料を作ってください'));
  await type('input[aria-label="依頼の本文"]', '資料ありがとう！'); await submit('input[aria-label="依頼の本文"]'); await sleep(500);
  check('thanks message is not turned into a task', (await text()).includes('依頼ではないため無視しました'));
  await shot('02_inbox');
  check('row actions are in the row (shown on hover), no extra menu', await ev(`!!document.querySelector('.inbox-list .row .row-acts') && !document.querySelector('.inbox-list .row button[aria-label$="のメニュー"]')`));
  await click('タスクに追加'); await sleep(600);
  check('accepted candidate leaves the pending list', !(await ev(`[...document.querySelectorAll('.inbox-list .row')].some(r=>r.textContent.includes('明日までに比較資料を作ってください'))`)));
  for (const m of ['金曜までに議事録をまとめてください。', '来週までに見積もりを作ってください。']) { await type('input[aria-label="依頼の本文"]', m); await submit('input[aria-label="依頼の本文"]'); await sleep(500); }
  await ev(`document.querySelector('.inbox-list .rowcheck').click()`); await sleep(200);
  check('bulk bar appears only after picking one', (await text()).includes('1件を選択中'));
  await clickLabel('すべて選択'); await sleep(200);
  check('select all marks every candidate', (await text()).includes('2件を選択中'));
  await click('2件をタスクに追加'); await sleep(800);
  check('bulk add empties the pending tab', (await text()).includes('確認待ちの依頼はありません'));
  // inbox triage: the auto switch needs AI (off here); the keyboard handles one request
  check('auto-triage switch is shown and off without AI', await ev(`(()=>{const i=document.querySelector('.auto-toggle input');return !!i && i.disabled && !i.checked})()`));
  await type('input[aria-label="依頼の本文"]', '資料を作ってください。'); await submit('input[aria-label="依頼の本文"]'); await sleep(700);
  check('keyboard hint on the triage button', await ev(`(document.querySelector('button[title*="A 追加"]')||{}).title?.length > 0`));
  await ev(`(()=>{const r=document.querySelector('.inbox-list .row');r.focus();r.dispatchEvent(new KeyboardEvent('keydown',{key:'d',bubbles:true}));})()`); await sleep(800);
  check('D declines the focused request', (await text()).includes('確認待ちの依頼はありません'));
  // swipe triage (Slack catch-up style)
  for (const m of ['今週中に請求書を送ってください。', '明後日までにアンケートに回答してください。']) { await type('input[aria-label="依頼の本文"]', m); await submit('input[aria-label="依頼の本文"]'); await sleep(500); }
  await click('1件ずつ仕分ける'); await sleep(300);
  check('triage shows one request at a time', await ev(`document.querySelectorAll('.triage .tr-card').length===1 && document.querySelector('.tr-count').textContent==='残り 2件'`));
  await shot('02b_inbox_triage');
  await ev(`(()=>{const c=document.querySelector('.tr-card');const r=c.getBoundingClientRect();const o=(x,b)=>({bubbles:true,pointerId:3,button:0,buttons:b,clientX:x,clientY:r.top+40});const x=r.left+200;c.dispatchEvent(new PointerEvent('pointerdown',o(x,1)));c.dispatchEvent(new PointerEvent('pointermove',o(x-80,1)));c.dispatchEvent(new PointerEvent('pointermove',o(x-180,1)));c.dispatchEvent(new PointerEvent('pointerup',o(x-180,0)));})()`);
  check('swiping left leaves the request out', await until(`document.querySelector('.tr-count')?.textContent==='残り 1件'`));
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`);
  check('↓ keeps it for later and the session ends', await until(`(document.querySelector('.tr-done')?.innerText??'').includes('入れない 1件') && document.querySelector('.tr-done').innerText.includes('あとで 1件')`));
  await click('受信箱に戻る'); await sleep(300);
  check('the one kept for later is still waiting in Inbox', await ev(`[...document.querySelectorAll('.inbox-list .row')].length===1`));

  // Projects
  await nav('Projects');
  await click('新規プロジェクト', 'document.querySelector("main")'); await sleep(300);
  await type('input[aria-label="プロジェクト名"]', 'アプリ開発'); await submit('input[aria-label="プロジェクト名"]'); await sleep(500);
  await click('新規プロジェクト', 'document.querySelector("main")'); await sleep(300);
  await type('input[aria-label="プロジェクト名"]', '学校の課題'); await submit('input[aria-label="プロジェクト名"]'); await sleep(500);
  check('projects created', (await text()).includes('アプリ開発') && (await text()).includes('学校の課題'));
  await ev(`[...document.querySelectorAll('.row.clickable')].find(r=>r.textContent.includes('アプリ開発')).click()`); await sleep(300);
  for (const t of ['ログイン画面の実装', 'チームへの進捗共有']) { await type('input[aria-label="アプリ開発 にタスクを追加"]', t); await submit('input[aria-label="アプリ開発 にタスクを追加"]'); await sleep(400); }
  check('tasks added to a project', (await text()).includes('ログイン画面の実装'));
  await shot('03_projects');
  await nav('Settings'); await click('一般'); await sleep(300); await click('デモデータを同期'); await sleep(700);
  const cw = await text();
  check('classroom demo (Settings, developer view): due shown as 12/7 12:00, failed submission is unknown', cw.includes('12/7 12:00') && cw.includes('不明(取得できていません)'));
  check('Projects has no Classroom demo and no stat cards', await (async () => { await nav('Projects'); return ev(`!document.querySelector('main .stats') && !document.body.innerText.includes('デモデータを同期')`); })());

  // Today
  await nav('Today');
  await type('input[aria-label="タスクを追加"]', '手動タスク'); await submit('input[aria-label="タスクを追加"]'); await sleep(500);
  check('manual task added', (await text()).includes('手動タスク'));
  check('plan does not place work in the past', await ev(`(()=>{const n=new Date();const m=n.getHours()*60+n.getMinutes();return [...document.querySelectorAll('.timeline .tblock:not(.fixed):not(.protected) small')].every(s=>{const [h,mm]=s.textContent.split(' – ')[0].split(':').map(Number);return h*60+mm>=m-15})})()`));
  check('first row of 今日やる is highlighted (no separate UP NEXT card)', await ev(`!!document.querySelector('main .row.plain.next') && !document.body.innerText.includes('UP NEXT')`));
  await click('開始'); await sleep(500);
  check('start marks task in progress', (await text()).includes('作業中'));
  await clickLabel('手動タスク のメニュー'); await sleep(200); await click('削除'); await sleep(500);
  check('delete shows undo toast', (await text()).includes('元に戻す'));
  await click('元に戻す', 'document.querySelector(".toast")'); await sleep(600);
  check('undo restored task', (await text()).includes('手動タスク'));
  await openTask('手動タスク'); await sleep(300);
  const dueD = new Date(Date.now() + 4 * 86_400_000); // always ahead of today (a fixed date went stale)
  await type('.modal input[type=date]', dueD.toLocaleDateString('sv')); await submit('.modal input[type=date]'); await sleep(500);
  await openTask('手動タスク'); await sleep(300);
  await ev(`(()=>{const sel=[...document.querySelectorAll('.modal select')][0];const o=[...sel.options].find(o=>o.text==='学校の課題');sel.value=o.value;sel.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await submit('.modal select'); await sleep(600);
  check('task moved to another project via editor', await ev(`window.yohalio.tasks().then(ts=>ts.some(t=>t.title==='手動タスク'&&t.project_name==='学校の課題'))`));
  check('edit saves user deadline as confirmed (no 推定)', await ev(`[...document.querySelectorAll('.due')].some(e=>e.title==='期限 ${dueD.getMonth() + 1}/${dueD.getDate()}')`));
  check('relative due shown', /あと\d+日/.test(await text()));
  await shot('01_today');

  // AI Agents: delegate, review, approval-gated send, demo job pause/resume
  await nav('Tasks');
  await ev(`[...document.querySelectorAll('.row.plain')].find(r=>r.textContent.includes('チームへの進捗共有')).querySelector('.check').click()`); await sleep(150);
  check('completing row animates before removal', await ev(`!!document.querySelector('.row.completing')`));
  await sleep(1400);
  check('completed task leaves the list', !(await ev(`[...document.querySelectorAll('.row.plain')].some(r=>r.textContent.includes('チームへの進捗共有'))`)));
  await openTask('手動タスク'); await sleep(300); await click('AIに下書きを依頼', 'document.querySelector(".modal")'); await sleep(800);
  check('delegation opens artifact in AI Agents', (await text()).includes('成果物') && (await text()).includes('デモ: モック処理です'));
  const blocked = await ev(`window.yohalio.executeSend({to:'a@example.test',body:'x'})`);
  check('un-approved send is denied', blocked.ok === false && blocked.error.code === 'APPROVAL_REQUIRED');
  await click('送信の承認を依頼'); await sleep(400);
  await click('承認'); await sleep(400);
  await click('送信を実行'); await sleep(500);
  check('send recorded only after approval', (await text()).includes('実際には送信していません'));
  await click('成果物を承認'); await sleep(400);
  await click('デモ作業を開始'); await sleep(1600);
  await click('一時停止'); await sleep(700);
  const step = async () => ev(`document.querySelector('aside .section .aside')?.textContent`);
  const s1 = await step(); await sleep(2500); const s2 = await step();
  check('paused job does not advance', s1 && s1 === s2);
  await click('再開'); await sleep(7000);
  check('resumed job completes from checkpoint', (await step()) === '5 / 5');
  await shot('05_ai_agents');

  // Calendar
  await nav('Calendar');
  check('week calendar renders 7 days', await ev(`document.querySelectorAll('.week .dh').length`) === 7);
  await shot('04_calendar');

  // Memory
  await nav('Memory');
  await click('記憶を追加'); await sleep(300);
  await type('input[aria-label="記憶の内容"]', '夜は作業を入れない'); await submit('input[aria-label="記憶の内容"]'); await sleep(500);
  check('memory added and shown in detail pane', (await ev(`document.querySelector('#memory-detail')?.innerText ?? ''`)).includes('あなたが入力'));
  await click('使用を停止'); await sleep(400);
  check('memory can be disabled', (await text()).includes('無効'));
  await shot('06_memory');

  // Settings
  await nav('Settings');
  const bad = await ev(`window.yohalio.gasSetCredential({url:'https://evil.example/macros/s/A/exec',apiKey:'x'.repeat(32)})`);
  check('credential with non-Google URL is rejected', bad.ok === false);
  check('working hours: invalid range rejected', (await ev(`window.yohalio.setSchedule({dayStart:600,dayEnd:620,breakStart:610,breakEnd:615,limit:60})`)).ok === false);
  check('working hours: saved and used by the plan', (await ev(`window.yohalio.setSchedule({dayStart:480,dayEnd:1200,breakStart:720,breakEnd:780,limit:300}).then(()=>window.yohalio.planToday()).then(p=>p.schedule.dayEnd===1200 && p.schedule.limit===300)`)) === true);
  check('no demo fixed event in the plan', (await ev(`window.yohalio.planToday().then(p=>JSON.stringify(p).includes('デモ'))`)) === false);
  check('login item is disabled outside the installed app', (await ev(`window.yohalio.setLoginItem({openAtLogin:true})`)).ok === false);
  await until(`!!document.querySelector('[aria-label="Slack"][role="switch"]')`); await ev(`document.querySelector('[aria-label="Slack"][role="switch"]').click()`);
  check('Slack switch opens the token field in the メール・チャット list', await until(`!!document.querySelector('.slack-row .slack-panel input[type=password]')`));
  await shot('07b_settings_slack');
  await ev(`document.querySelector('[aria-label="Slack"][role="switch"]').click()`); await sleep(300);
  check('integrations list real services with live status', (await text()).includes('Google Calendar(GasAPI)') && (await text()).includes('AI(Codex / ChatGPTプラン)'));
  check('google toggles stay disabled until a GasAPI key is saved', await ev(`document.querySelector('input[aria-label="Google Calendar"]').disabled===true`));
  check('sync without a key is refused', (await ev(`window.yohalio.gasTest()`)).ok === false);
  await shot('07_settings');

  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'3',metaKey:true,bubbles:true}))`); await sleep(400);
  check('⌘3 switches to Inbox', await ev(`document.querySelector('main').getAttribute('aria-label')==='Inbox'`));
  await nav('Tasks');
  check('Tasks is one list in sections (今日 / …), no tabs, one line per task', await ev(`!!document.querySelector('main .tsec-today') && !document.querySelector('main [role=tablist]') && [...document.querySelectorAll('main .trow')].every(r=>!r.querySelector('.s'))`));
  check('row actions stay hidden until hover', await ev(`(()=>{const a=document.querySelector('main .trow .row-acts');return !!a && getComputedStyle(a).opacity==='0'})()`));
  check('subtasks start folded', await ev(`!!document.querySelector('main .subtasks-wrap.folded') && !document.querySelector('main .subtasks .row.sub')`));
  await ev(`document.querySelector('main .sub-toggle').click()`); await sleep(300);
  check('Tasks tab lists tasks with subtasks from 下調べ (open with the toggle)', await ev(`document.querySelectorAll('main .row.plain').length>0 && !!document.querySelector('main .subtasks .row.sub')`));
  await shot('08_tasks');
  check('today shows as cards with kind tiles', await ev(`!!document.querySelector('.tcards .tcard .ktile')`));
  await ev(`[...document.querySelectorAll('.seg button')].find(b=>b.textContent==='ボード').click()`); await sleep(300);
  check('board view shows five columns (今日 / 期限が近い / 今週 / それ以降 / 期限なし)', await ev(`document.querySelectorAll('.tboard .bcol').length===5`));
  await shot('08b_tasks_board');
  await ev(`[...document.querySelectorAll('.seg button')].find(b=>b.textContent==='リスト').click()`); await sleep(200);
  await ev(`document.querySelector('main .sub-toggle').click()`); await sleep(300);
  check('subtasks fold again with the toggle', await ev(`!document.querySelector('main .subtasks .row.sub')`));
  const tid = await ev(`(()=>{const r=[...document.querySelectorAll('main .row.plain[data-task]')].find(r=>r.querySelector('.btn.sm')?.textContent.includes('今日やる'));if(!r)return null;r.querySelector('.opener').focus();return r.getAttribute('data-task')})()`);
  await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'t',bubbles:true}))`);
  check('T key puts the focused task on 今日やる', !!tid && await until(`window.yohalio.tasks().then(ts=>ts.find(t=>t.id===${JSON.stringify(tid ?? '')})?.today_on===new Date().toLocaleDateString('sv'))`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'?',bubbles:true}))`); await sleep(300);
  check('? opens shortcut help', (await text()).includes('キーボードショートカット'));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(300);
  await nav('Today');
  await openTask('手動タスク'); await sleep(300);
  await type('.modal input[maxlength="200"]', '名前変更済み'); await submit('.modal input[maxlength="200"]'); await sleep(500);
  check('rename from the task detail works', (await text()).includes('名前変更済み'));
  // accessibility audit on every screen
  const a11y = [];
  for (const sc of ['Today', 'Inbox', 'Projects', 'Calendar', 'AI Agents', 'Memory', 'Settings']) {
    await nav(sc);
    a11y.push(...(await ev(`[...document.querySelectorAll('button,input,textarea,select')].filter(e=>!(e.getAttribute('aria-label')||e.textContent.trim()||e.labels?.length||e.placeholder||e.title)).map(e=>e.outerHTML.slice(0,80))`)).map((x) => `${sc}: ${x}`));
    if (!(await ev(`!!document.querySelector('main h1')`))) a11y.push(`${sc}: no h1`);
    if (!(await ev(`!!document.querySelector('img[alt="YOHALIO"]')`))) a11y.push(`${sc}: no logo`);
  }
  check('a11y: all controls named, h1 and logo on all 7 screens', a11y.length === 0); if (a11y.length) console.log(a11y);

  // resizable panes
  await nav('Today');
  const rw = () => ev(`Math.round(document.querySelector('#right-pane').getBoundingClientRect().width)`);
  const before = await rw();
  await ev(`(()=>{const r=document.querySelector('.resizer.right');const b=r.getBoundingClientRect();const o={bubbles:true,pointerId:1,clientX:b.left+4,clientY:300};r.dispatchEvent(new PointerEvent('pointerdown',o));r.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:b.left-76}));r.dispatchEvent(new PointerEvent('pointerup',o));})()`); await sleep(300);
  check('right pane widens by dragging', (await rw()) >= before + 70);
  check('pane width is remembered', Number(await ev(`localStorage.getItem('yohalio.rightW')`)) >= before + 70);
  await ev(`document.querySelector('.resizer.right').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); await sleep(300);
  check('double-click resets width', (await rw()) === 340);
  const sw = () => ev(`Math.round(document.querySelector('nav.side').getBoundingClientRect().width)`);
  await ev(`(()=>{const r=document.querySelector('.resizer.left');const b=r.getBoundingClientRect();const o={bubbles:true,pointerId:2,clientX:b.left+4,clientY:300};r.dispatchEvent(new PointerEvent('pointerdown',o));r.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:b.left-150}));r.dispatchEvent(new PointerEvent('pointerup',o));})()`); await sleep(300);
  check('sidebar snaps to icon-only when dragged narrow', (await sw()) === 64 && await ev(`!!document.querySelector('nav.side.collapsed')`));
  await shot('08_sidebar_collapsed');
  await ev(`document.querySelector('.resizer.left').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); await sleep(300);
  check('sidebar restores to 220', (await sw()) === 220);
  // window sizes
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 2, mobile: false }); await sleep(1200);
  check('at 1100px the right pane becomes a drawer', await until(`!!document.querySelector('.drawer-toggle') && getComputedStyle(document.querySelector('#right-pane')).visibility==='hidden'`));
  await click('今日のカレンダー'); await sleep(500);
  check('drawer opens', await ev(`getComputedStyle(document.querySelector('#right-pane')).visibility==='visible'`));
  await shot('09_narrow_drawer');
  await ev(`document.querySelector('.drawer-scrim').click()`); await sleep(400);
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 2, mobile: false }); await sleep(1200);
  check('at 900px sidebar is icon-only and nothing overflows horizontally', await until(`!!document.querySelector('nav.side.collapsed') && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1`));
  await shot('10_900px');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }); await sleep(300);
  // Side notch window: separate page target
  {
    const nt = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('#notch'));
    check('notch window exists', !!nt);
    if (nt) {
      const nws = new WebSocket(nt.webSocketDebuggerUrl); await new Promise((r) => (nws.onopen = r));
      let nid = 1000; const np = new Map(); nws.onmessage = (m) => { const d = JSON.parse(m.data); np.get(d.id)?.(d); };
      const nsend = (method, params = {}) => new Promise((res) => { const i = ++nid; np.set(i, res); nws.send(JSON.stringify({ id: i, method, params })); });
      const nev = async (e) => (await nsend('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
      const nshot = async (name) => writeFileSync(`docs/screenshots/${name}.png`, Buffer.from((await nsend('Page.captureScreenshot')).result.data, 'base64'));
      const react = (sel, fn) => nev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});const k=Object.keys(el).find(k=>k.startsWith('__reactProps'));el[k].${fn}();})()`);
      await sleep(3000);
      for (let i = 0; i < 20 && !(await nev(`!!document.querySelector('.yo.rest')`)); i++) await sleep(500); // a peek from the earlier demo job may still be open
      let thin = false; for (let i = 0; i < 10 && !thin; i++) { thin = await nev(`(()=>{const r=document.querySelector('.yo.rest .yo-blob path')?.getBoundingClientRect();return !!r && r.right>=innerWidth-1 && r.width<24})()`); if (!thin) await sleep(300); } // the water wobble settles first
      check('mark rests as a thin blob flush with the edge', thin);
      check('mark uses the brand O symbol', (await nev(`getComputedStyle(document.querySelector('.yo-o')).webkitMaskImage`)).includes('symbol-black.svg'));
      await nshot('10b_notch_rest');
      await react('.yo-stack', 'onMouseEnter'); await sleep(500);
      check('hover swells the blob out and shows one line', await nev(`(()=>{const r=document.querySelector('.yo.shown .yo-blob path').getBoundingClientRect();return r.width>28 && (document.querySelector('.yo-line')?.textContent.length??0)>3})()`));
      await nshot('12b_notch_hover');
      await react('.yo-mark', 'onClick'); await sleep(400);
      check('clicking the O opens one small card (no tabs, no chat)', await nev(`!!document.querySelector('.yo-card[aria-label="今やること"]') && !document.querySelector('.yo-tabs,.yo-input')`));
      check('the card offers 完了 for the next thing and a link to Today', await nev(`(()=>{const t=document.querySelector('.yo-card').innerText;return t.includes('完了') && t.includes('Todayを開く')})()`));
      await nshot('11_notch_tasks');
      await react('.yo-stack', 'onMouseLeave'); await sleep(600);
      check('a clicked card stays while the pointer is away', await nev(`!!document.querySelector('.yo-card')`));
      await nev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200); await react('.yo-stack', 'onMouseLeave');
      let folded = false; for (let i = 0; i < 12 && !folded; i++) { await sleep(250); folded = await nev(`!!document.querySelector('.yo.rest') && !document.querySelector('.yo-card')`); }
      check('Esc closes the card and the O folds back', folded);
      const y0 = await nev('window.screenY'); await nev(`window.yohalio.notchMoveBy({delta:-80})`); await sleep(300);
      check('notch slides along its edge', (await nev('window.screenY')) < y0);
      await nev(`window.yohalio.setNotchPrefs({recenter:true})`); await sleep(200);
      await nev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
      const dy0 = await nev('window.screenY');
      await nev(`(()=>{const m=document.querySelector('.yo-mark');const r=m.getBoundingClientRect();const o=(y)=>({bubbles:true,pointerId:7,button:0,buttons:1,clientX:r.left+10,clientY:r.top+10,screenX:screenX+r.left+10,screenY:y});const y=screenY+r.top+10;m.dispatchEvent(new PointerEvent('pointerdown',o(y)));m.dispatchEvent(new PointerEvent('pointermove',o(y+60)));m.dispatchEvent(new PointerEvent('pointermove',o(y+120)));m.dispatchEvent(new PointerEvent('pointerup',o(y+120)));m.click();})()`); await sleep(400);
      check('dragging the O (no ⌥) moves it along the edge', (await nev('window.screenY')) > dy0 + 60);
      const sy = await nev('window.screenY');
      await nev(`(()=>{const m=document.querySelector('.yo-mark');const r=m.getBoundingClientRect();const o=(y,b)=>({bubbles:true,pointerId:8,button:0,buttons:b,clientX:r.left+10,clientY:r.top+10,screenX:screenX+r.left+10,screenY:y});const y=screenY+r.top+10;m.dispatchEvent(new PointerEvent('pointerdown',o(y,1)));m.dispatchEvent(new PointerEvent('pointermove',o(y+80,0)));m.dispatchEvent(new PointerEvent('pointermove',o(y+160,0)));})()`); await sleep(300);
      check('moving the pointer without a held button never moves the O', (await nev('window.screenY')) === sy);
      check('the click that ends a drag does not open the card', !(await nev(`!!document.querySelector('.yo-card')`)));
      await nev(`window.yohalio.setNotchPrefs({recenter:true})`); await sleep(200);
      const bad = await nev(`window.yohalio.ask({q:'x'.repeat(600)})`);
      check('ask input is length-limited', bad && bad.ok === false);
      // peek: a finishing agent job opens the AI card for a few seconds
      await nev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await react('.yo-stack', 'onMouseLeave'); await sleep(700); // pointer leaves the notch
      await ev(`window.yohalio.jobStart()`);
      let peeked = false; for (let i = 0; i < 30 && !peeked; i++) { await sleep(500); peeked = await nev(`(document.querySelector('.yo-line')?.textContent ?? '').includes('AIの作業が終わりました')`); }
      check('peek shows one line when an AI job finishes', peeked);
      await nshot('13_notch_peek');
      let closed = false; for (let i = 0; i < 40 && !closed; i++) { await sleep(500); closed = await nev(`!!document.querySelector('.yo.rest')`); }
      check('peek closes itself after a few seconds', closed);
      // pop: a new inbox item while the app is not in front → the notch bounces out with one line
      const inFront = await ev(`document.hasFocus()`);
      if (!inFront) {
        await ev(`window.yohalio.ingest({externalId:'pop_${Date.now()}',text:'@自分 明日までに見積書を送ってください',recipient:'self'})`);
        let popped = false, deep = 0;
        for (let i = 0; i < 100 && !popped; i++) { await sleep(500); popped = await nev(`(document.querySelector('.yo-line')?.textContent ?? '').includes('受信箱に新しい依頼')`); if (popped) deep = await nev(`(()=>{const b=document.querySelector('.yo-blob path')?.getBBox(); return b ? Math.min(b.width,b.height) : 0})()`); }
        check('a new inbox item makes the notch bounce out with one line', popped && deep > 17);
      } else console.log('SKIP pop check: the main window has focus in this run');
      nws.close();
    }
  }
  // dark mode screenshot of Today
  await theme('dark'); await nav('Today'); await sleep(300); await shot('01_today_dark'); await theme('light');
  const errs = await ev(`document.querySelectorAll('[role=alert].err').length`);
  check('no error banner left on screen', errs === 0);
} catch (e) { console.error(e); failed++; }
proc.kill();
await sleep(800); try { rmSync(userData, { recursive: true, force: true }); } catch { /* best effort */ } // don't leave a test profile behind each run
process.exit(failed ? 1 : 0);
