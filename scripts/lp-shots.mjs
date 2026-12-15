// Landing-page screenshots with sample data: a fresh profile is filled with realistic requests (mail / Slack),
// meetings and tasks, the clock is set to a weekday mid-morning, and the built app is captured into lp/img/.
// Run: npm run build && node scripts/lp-shots.mjs   (nothing is sent anywhere; the profile is deleted afterwards)
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync, mkdirSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import electron from 'electron';
import { createServer } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const FAKE_NOW = new Date(2026, 11, 15, 10, 20).getTime(); // Tue 15 Dec 2026, 10:20
const OFFSET = FAKE_NOW - Date.now();
process.env.YOHALIO_FAKE_OFFSET = String(OFFSET);
await import('./fake-clock.cjs'); // this process writes the seed with the same clock as the app will read it

const userData = mkdtempSync(join(tmpdir(), 'yohalio-lp-'));
const out = join(ROOT, 'lp/img'); mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. seed the profile with the app's own code ----
{
  const vite = await createServer({ root: ROOT, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  const { openDb } = await vite.ssrLoadModule('/src/core/db.ts');
  const { Service } = await vite.ssrLoadModule('/src/core/service.ts');
  const { CalendarMirror } = await vite.ssrLoadModule('/src/core/calendar.ts');
  const db = openDb(join(userData, 'yohalio.sqlite'));
  const svc = new Service(db, join(userData, 'runs'));
  for (const [id, provider] of [['int_gmail_gas', 'gmail'], ['int_slack', 'slack']]) db.prepare("INSERT INTO integrations(id,workspace_id,provider,account_ref,status,policy_json) VALUES(?,'ws_default',?,'self','active','{}')").run(id, provider);
  db.prepare("INSERT INTO settings(workspace_id,key,value_json) VALUES('ws_default','gas_prefs',?)").run(JSON.stringify({ calendar: true, classroom: false, gmail: true, pushPlan: false }));

  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const ev = [];
  for (const d of [14, 15, 16, 17, 18]) ev.push(['朝会', d, 9, 30, 10, 0]);
  ev.push(['企画レビュー', 14, 15, 0, 16, 0], ['クライアント定例', 15, 13, 0, 14, 0], ['1on1', 15, 16, 0, 16, 30], ['採用面接', 16, 11, 0, 12, 0],
    ['デザインレビュー', 17, 14, 0, 15, 0], ['週次ふりかえり', 18, 17, 0, 18, 0], ['クライアント定例', 22, 13, 0, 14, 0]);
  new CalendarMirror(db, 'ws_default', 'int_gcal_gas').apply(ev.map(([title, d, h1, m1, h2, m2], i) => ({ calendarId: 'primary', eventId: `e${i}`, title, startAt: at(d, h1, m1), endAt: at(d, h2, m2) })));

  const web = svc.createProject('Webリニューアル').data.id;
  const ops = svc.createProject('チーム運営').data.id;
  const cur = (id) => svc.getTask(id);
  const take = (r, { project, minutes, today, start, title } = {}) => {
    const id = r.data.taskId; if (!id) throw new Error('not a candidate');
    svc.acceptTask(id, cur(id).version);
    if (title) svc.updateTask(id, cur(id).version, { title });
    if (project) svc.setTaskProject(id, cur(id).version, project);
    if (minutes) svc.updateTask(id, cur(id).version, { estimatedMinutes: minutes });
    if (today) svc.setToday(id, cur(id).version, true);
    if (start) svc.startTask(id, cur(id).version);
    return id;
  };
  const slack = (n, text, who, title, dueDate, sentAt = FAKE_NOW - 40 * 60000) => svc.ingest({ externalId: `C01:${n}`, text: `${text}\n— ${who}`, recipient: 'self', sentAt, judged: { title, dueDate, reason: 'Slackで自分宛てに頼まれている' } }, 'int_slack');
  const mail = (n, subject, body, from) => svc.ingest({ externalId: `gmail:${n}`, text: `${subject}\n${body}\n— ${from}`, recipient: 'self' }, 'int_gmail_gas');

  // already sorted into tasks
  take(slack(1, '今日中にログイン画面のPRを見てもらえますか？', '鈴木', 'ログイン画面のPRをレビューする', '2026-12-15'), { project: web, minutes: 30, today: true, start: true });
  const design = take(slack(2, '明日の定例までに、トップページのデザイン案を2つ出してもらえますか', '佐藤', 'トップページのデザイン案を2つ作る', '2026-12-16'), { project: web, today: true });
  svc.replaceSubtasks(design, [{ title: '参考になるサイトを集める', minutes: 20, dueAt: null }, { title: 'ラフを2案つくる', minutes: 60, dueAt: null }, { title: '定例用に画像を書き出す', minutes: 15, dueAt: null }]);
  svc.setPrep(design, 'done', null);
  take(mail(1, '先月の売上レポートについて', '金曜までに先月分の売上レポートを送ってください。', '田中 美咲'), { project: ops, minutes: 45, today: true, title: '先月の売上レポートを送る' });
  const exp = svc.createTask({ title: '11月分の経費を精算する', estimatedMinutes: 15, today: true }).data.id;
  take(mail(2, 'イベント会場の下見', '来週月曜までに会場の候補を3つ挙げてください。', '広報 中村'), { project: ops, minutes: 40, title: 'イベント会場の候補を3つ挙げる' });

  // still waiting in Inbox (newest last)
  const pending = [
    slack(5, '金曜の勉強会で、今回の改善点をスライド1枚にまとめてもらえますか？', '渡辺', '勉強会用のスライドを1枚つくる', '2026-12-18', FAKE_NOW - 50 * 60000),
    slack(3, '採用ページの文言、木曜までに確認してもらえると助かります', '高橋', '採用ページの文言を確認する', '2026-12-17', FAKE_NOW - 30 * 60000),
    mail(4, 'お見積もりのご確認', '来週火曜までに、添付のお見積もりをご確認ください。', '株式会社ミナト 山本'),
    mail(3, '請求書の送付のお願い', '今月分の請求書を、12月25日までにお送りください。', '経理部 小林'),
  ];
  if (pending.some((r) => !r.data.taskId)) throw new Error('a pending sample was not judged a request');
  svc.ingest({ externalId: 'C01:9', text: '資料ありがとうございます！助かりました\n— 伊藤', recipient: 'self' }, 'int_slack');
  void exp;
  db.close(); await vite.close();
}

// ---- 2. open the app on that profile and capture ----
const appDir = mkdtempSync(join(tmpdir(), 'yohalio-lp-app-'));
cpSync(join(ROOT, 'out'), join(appDir, 'out'), { recursive: true });
cpSync(join(ROOT, 'package.json'), join(appDir, 'package.json'));
symlinkSync(join(ROOT, 'node_modules'), join(appDir, 'node_modules'));
const port = 20000 + Math.floor(Math.random() * 20000);
const NO_THROTTLE = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
const proc = spawn(electron, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, ...NO_THROTTLE, '.'], {
  cwd: appDir, stdio: 'ignore', env: { ...process.env, NODE_OPTIONS: `--require ${join(ROOT, 'scripts/fake-clock.cjs')}`, YOHALIO_FAKE_OFFSET: String(OFFSET) },
});
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name, clip) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', clip ? { clip: { ...clip, scale: 1 } } : {})).result.data, 'base64'));
const theme = (v) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });
const nav = async (s) => { await ev(`document.querySelector('nav.side .nav[data-screen=${JSON.stringify(s)}]').click()`); await sleep(700); };
const FAKE = `(()=>{const off=${OFFSET};const R=Date;class D extends R{constructor(...a){if(a.length===0)super(R.now()+off);else super(...a)}static now(){return R.now()+off}};globalThis.Date=D;})()`;

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) { await sleep(500); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('#notch')); } catch {} }
  if (!target) throw new Error('app window not found');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
  await send('Page.enable');
  console.log('inject:', JSON.stringify((await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE, runImmediately: true })).error ?? 'ok'));
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await theme('light');
  await send('Page.reload', { ignoreCache: true }); await sleep(3000);
  if (!(await ev('new Date().getHours()===10'))) { await ev(FAKE); await nav('Tasks'); } // fallback: patch the running page and remount
  console.log('clock in app:', await ev('new Date().toString()'));

  await nav('Today'); await sleep(800);
  console.log('now-line:', await ev(`[...document.querySelectorAll('.now-line')].map(e=>e.textContent).join(',')`), await ev('(()=>{const d=new Date();return d.getHours()+":"+d.getMinutes()})()'));
  await shot('01_today');
  await theme('dark'); await sleep(500); await shot('01_today_dark'); await theme('light'); await sleep(300);

  await nav('Inbox'); await sleep(500);
  await shot('02_inbox');
  await ev(`[...document.querySelectorAll('button')].find(b=>/件を仕分ける|1件ずつ仕分ける/.test(b.textContent))?.click()`); await sleep(700);
  const r = await ev(`(()=>{const e=document.querySelector('.triage');if(!e)return null;const b=e.getBoundingClientRect();return {x:b.left,y:b.top,width:b.width,height:b.height}})()`);
  console.log('triage box:', r);
  await shot('02b_inbox_triage_full');
  // LP sizes: full screens at 1600×1000; the triage card cropped around the card and its buttons
  const sips = (...a) => execFileSync('sips', a, { stdio: 'ignore' });
  sips('-c', '1240', '1400', '--cropOffset', '560', '740', join(out, '02b_inbox_triage_full.png'), '--out', join(out, '02b_inbox_triage.png'));
  sips('-Z', '1200', join(out, '02b_inbox_triage.png')); rmSync(join(out, '02b_inbox_triage_full.png'));
  for (const f of ['01_today', '01_today_dark', '02_inbox']) sips('-Z', '1600', join(out, `${f}.png`));
} finally {
  ws?.close(); proc.kill(); await sleep(800);
  rmSync(userData, { recursive: true, force: true }); rmSync(appDir, { recursive: true, force: true });
}
