// UI load + short soak on the built app (mock data). Writes docs/measurements-ui.json.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';
const port = 9334; const proc = spawn(electron, [`--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'yoh-perf-'))}`, '.'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
let target; for (let i = 0; i < 40 && !target; i++) { await sleep(500); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
await sleep(1500);
const out = { measuredAt: new Date().toISOString(), note: 'one run, dev machine, synthetic data; not a benchmark' };
out.seed10kMs = await ev(`(async()=>{const t=performance.now();for(let i=0;i<10000;i++){await window.yohalio.createTask({title:'負荷試験タスク'+i,estimatedMinutes:30});}return Math.round(performance.now()-t)})()`);
await send('Page.reload'); const t0 = Date.now(); let rows = 0; for (let i = 0; i < 600 && rows < 51; i++) { await sleep(50); try { rows = (await ev(`document.querySelectorAll('.row').length`)) ?? 0; } catch { rows = 0; } }
out.reloadToAllRowsMs = Date.now() - t0;
out.todayRows = await ev(`document.querySelectorAll('.row').length`);
out.apiTasks10kMs = await ev(`(async()=>{const t=performance.now();const l=await window.yohalio.tasks();return Math.round(performance.now()-t)})()`);
const heap = async () => Math.round((await ev('performance.memory.usedJSHeapSize')) / 1e6);
out.heapAfterSeedMB = await heap();
const samples = []; for (let i = 0; i < 12; i++) { await ev(`(async()=>{await window.yohalio.tasks();await window.yohalio.search({q:'負荷'});await window.yohalio.planToday()})()`); await sleep(2500); samples.push(await heap()); }
out.soak30sHeapMB = samples;
writeFileSync('docs/measurements-ui.json', JSON.stringify(out, null, 2)); console.log(out); proc.kill(); process.exit(0);
