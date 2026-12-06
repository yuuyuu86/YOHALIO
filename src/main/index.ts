import { app, BrowserWindow, ipcMain, shell, safeStorage, session, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { validateGasUrl, validateApiKey } from '../core/credentials';
import { z } from 'zod';
import { openDb } from '../core/db';
import { Service } from '../core/service';
import { Runner, type Job } from '../core/runner';
import { startDemoJob, tick } from '../core/demoexec';
import { ClassroomSync, type CwItem } from '../core/google';
import type { IntegrationStatus, PlanView } from '../shared/api';

// One instance only: two processes would both write SQLite and both run the job ticker.
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const db = openDb(join(app.getPath('userData'), 'yohalio.sqlite'));
const svc = new Service(db, join(app.getPath('userData'), 'runs'));
const classroom = new ClassroomSync(db);
const runner = new Runner(db);
runner.recover();
let runningJob: Job | undefined;
setInterval(() => {
  try { runningJob = tick(runner, runningJob && runner.get(runningJob.id)?.status === 'running' ? runningJob : undefined); }
  catch { runningJob = undefined; }
}, 1000).unref();

let mainWindow: BrowserWindow | null = null;
/** Only our own top frame may call IPC (blocks iframes / navigated pages). */
function trustedSender(e: IpcMainInvokeEvent): boolean {
  const frame = e.senderFrame;
  if (!mainWindow || e.sender !== mainWindow.webContents || !frame || frame !== e.sender.mainFrame) return false;
  const dev = process.env['ELECTRON_RENDERER_URL'];
  return dev ? frame.url.startsWith(dev) : frame.url.startsWith('file://') && frame.url.includes('/renderer/index.html');
}

const bad = (m: string) => ({ ok: false as const, error: { code: 'VALIDATION', message: m, retryable: false } });
function handle<S extends z.ZodType>(name: string, schema: S | null, fn: (a: z.infer<S>) => unknown) {
  ipcMain.handle(`yohalio:${name}`, (e, raw) => {
    if (!trustedSender(e)) return { ok: false as const, error: { code: 'PERMISSION_DENIED', message: 'untrusted sender', retryable: false } };
    try {
      if (!schema) return fn(undefined as never);
      const p = schema.safeParse(raw);
      return p.success ? fn(p.data) : bad(p.error.issues[0]?.message ?? 'invalid');
    } catch (err) {
      console.error(`[ipc:${name}]`, err instanceof Error ? err.name : 'error'); // no payloads/secrets in logs
      return { ok: false as const, error: { code: 'INTERNAL', message: '処理に失敗しました', retryable: true } };
    }
  });
}
const text = z.string().trim().min(1).max(4000);
const idS = z.string().min(1).max(64);

handle('tasks', null, () => svc.listTasks());
handle('inbox', null, () => svc.inbox());
handle('ingest', z.object({ externalId: idS, text, recipient: z.enum(['self', 'other', 'unknown']) }), (a) => svc.ingest(a));
handle('accept', z.object({ taskId: idS, expectedVersion: z.number().int().min(1) }), (a) => svc.acceptTask(a.taskId, a.expectedVersion));
handle('complete', z.object({ taskId: idS, expectedVersion: z.number().int().min(1) }), (a) => svc.completeTask(a.taskId, a.expectedVersion));
handle('delegate', z.object({ taskId: idS, instruction: text }), (a) => svc.delegate(a.taskId, a.instruction));
handle('requestSend', z.object({ runId: idS, to: text, body: text }), (a) => svc.requestApproval(a.runId, 'send_message', { to: a.to, body: a.body }));
handle('decide', z.object({ approvalId: idS, payloadDigest: z.string().length(64), decision: z.enum(['approve', 'reject']) }), (a) => svc.decideApproval(a.approvalId, a.payloadDigest, a.decision));
handle('executeSend', z.object({ approvalId: idS.optional(), to: text, body: text }), (a) => svc.executeSideEffect(a.approvalId, 'send_message', { to: a.to, body: a.body }));
handle('audit', null, () => svc.auditLog());

handle('projects', null, () => svc.listProjects());
handle('createProject', z.object({ name: z.string().max(100) }), (a) => svc.createProject(a.name));
handle('createTask', z.object({ title: z.string().max(200), projectId: idS.optional(), estimatedMinutes: z.number().int().min(1).max(1440).optional() }), (a) => svc.createTask(a));
handle('deleteTask', z.object({ taskId: idS, expectedVersion: z.number().int().min(1) }), (a) => svc.deleteTask(a.taskId, a.expectedVersion));
handle('undo', null, () => svc.undo());
handle('search', z.object({ q: z.string().max(200) }), (a) => svc.search(a.q));
handle('backup', null, () => {
  const dir = join(app.getPath('userData'), 'backups'); mkdirSync(dir, { recursive: true });
  return svc.backup(join(dir, `yohalio-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`));
});

const DEMO_CW: CwItem[] = [
  { courseId: 'demo-math', courseName: '数学(デモ)', courseworkId: 'cw1', title: '数学の課題(デモ)', dueDate: { year: 2026, month: 12, day: 7 }, dueTime: { hours: 3, minutes: 0 }, submission: { fetch: 'ok', state: 'NEW' } },
  { courseId: 'demo-jp', courseName: '国語(デモ)', courseworkId: 'cw2', title: '読書感想文(デモ)', dueDate: { year: 2026, month: 12, day: 12 }, submission: { fetch: 'failed' } },
];
handle('classroomDemoSync', null, () => ({ ok: true as const, data: classroom.sync({ fetchPage: () => ({ items: DEMO_CW }) }) }));
handle('classroomList', null, () => classroom.list());
handle('classroomDisconnect', null, () => ({ ok: true as const, data: classroom.disconnect() }));

handle('updateTask', z.object({ taskId: idS, expectedVersion: z.number().int().min(1), title: z.string().max(200).optional(), estimatedMinutes: z.number().int().min(1).max(1440).nullable().optional(), priority: z.number().int().min(0).max(100).nullable().optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }), (a) => svc.updateTask(a.taskId, a.expectedVersion, { title: a.title, estimatedMinutes: a.estimatedMinutes, priority: a.priority, dueDate: a.dueDate }));
handle('startTask', z.object({ taskId: idS, expectedVersion: z.number().int().min(1) }), (a) => svc.startTask(a.taskId, a.expectedVersion));
handle('jobs', null, () => runner.list());
handle('jobStart', null, () => ({ ok: true as const, data: { id: startDemoJob(runner, `demo_${Date.now()}`).id } }));
handle('jobControl', z.object({ id: idS, op: z.enum(['pause', 'resume', 'cancel']) }), (a) => {
  const done = a.op === 'pause' ? runner.pause(a.id) : a.op === 'resume' ? runner.resume(a.id) : runner.cancel(a.id);
  if (done && runningJob?.id === a.id) runningJob = undefined;
  return done ? { ok: true as const, data: { ok: true as const } } : { ok: false as const, error: { code: 'CONFLICT', message: 'この状態では操作できません', retryable: false } };
});
handle('setTaskProject', z.object({ taskId: idS, expectedVersion: z.number().int().min(1), projectId: idS.nullable() }), (a) => svc.setTaskProject(a.taskId, a.expectedVersion, a.projectId));
handle('runs', null, () => svc.listRuns());
handle('artifact', z.object({ runId: idS }), (a) => svc.readArtifact(a.runId));
handle('reviewRun', z.object({ runId: idS, decision: z.enum(['accept', 'reject']) }), (a) => svc.reviewRun(a.runId, a.decision));
handle('decline', z.object({ taskId: idS, expectedVersion: z.number().int().min(1) }), (a) => svc.declineTask(a.taskId, a.expectedVersion));
// Credentials: encrypted with Electron safeStorage (macOS Keychain-backed), never returned to the renderer, never logged.
const credPath = () => join(app.getPath('userData'), 'gasapi.cred');
handle('gasStatus', null, () => ({ configured: existsSync(credPath()), encryptionAvailable: safeStorage.isEncryptionAvailable(), policy: 'unverified' as const }));
handle('gasSetCredential', z.object({ url: z.string().max(300), apiKey: z.string().max(600) }), (a) => {
  const u = validateGasUrl(a.url); if (!u.ok) return bad(u.reason);
  const k = validateApiKey(a.apiKey); if (!k.ok) return bad(k.reason ?? 'invalid');
  if (!safeStorage.isEncryptionAvailable()) return { ok: false as const, error: { code: 'UNSUPPORTED', message: 'この環境では暗号化保存を利用できないため保存しません', retryable: false } };
  writeFileSync(credPath(), safeStorage.encryptString(JSON.stringify({ url: u.url, key: a.apiKey.trim() })), { mode: 0o600 });
  return { ok: true as const, data: { configured: true as const } };
});
handle('gasClearCredential', null, () => { rmSync(credPath(), { force: true }); return { ok: true as const, data: { configured: false as const } }; });
handle('memories', null, () => svc.listMemories());
handle('addMemory', z.object({ content: z.string().max(500) }), (a) => svc.addMemory({ content: a.content, category: 'general', scope: 'personal', origin: 'user' }));
handle('setMemoryStatus', z.object({ id: idS, status: z.enum(['active', 'disabled', 'deleted']) }), (a) => svc.setMemoryStatus(a.id, a.status));

const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
handle('planToday', null, (): PlanView => {
  const tasks = svc.listTasks().filter((t) => (t.commitment === 'accepted' || t.commitment === 'not_required') && t.status !== 'completed');
  const r = svc.plan({
    // Never plan into the past: start from now (rounded up to 15 min) within 9:00-18:00.
    availableWindows: (() => { const d = new Date(); const n = Math.ceil((d.getHours() * 60 + d.getMinutes()) / 15) * 15; const st = Math.max(9 * 60, n); return st < 18 * 60 ? [{ start: st, end: 18 * 60 }] : []; })(),
    fixed: [{ start: 11 * 60, end: 12 * 60, title: '予定' }],
    protectedSpans: [{ start: 12 * 60, end: 13 * 60, title: '休憩' }],
    workLimitMinutes: 240,
    // A day has limited hours: only the top 200 candidates by priority are considered (keeps planning O(1) in backlog size).
    tasks: [...tasks].sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50)).slice(0, 200).map((t) => ({ id: t.id, duration: t.estimated_minutes ?? 30, priority: t.priority ?? 50 })),
  });
  const title = (id: string) => tasks.find((t) => t.id === id)?.title ?? id;
  return {
    placed: r.placed.map((p) => ({ taskId: p.taskId, title: title(p.taskId), start: fmt(p.start), end: fmt(p.end) })),
    unplaced: r.unplaced.map((u) => ({ ...u, title: title(u.taskId) })),
  };
});

handle('integrations', null, (): IntegrationStatus[] => [
  { id: 'mock', name: 'Mock Provider', gate: '-', state: 'mock', note: 'デモ。合成データのみ。実際の連携ではありません' },
  { id: 'chatgpt', name: 'ChatGPT 認証 / Codex app-server', gate: 'G1/G2', state: 'blocked', note: '未検証(NOT_RUN)。公式認証と利用条件の確認が必要。本人の操作待ち' },
  { id: 'gasapi', name: 'GasAPI (Gmail / Calendar)', gate: 'G9/G10', state: 'blocked', note: '未検証(NOT_RUN)。規約・本人・管理者許可の確認前は接続しません' },
  { id: 'classroom', name: 'Google Classroom', gate: 'G10', state: 'blocked', note: '未検証。自分の課題・提出状態の読み取りのみ予定' },
  { id: 'notion-calendar', name: 'Notion Calendar', gate: 'G4', state: 'not_connected', note: 'Google Calendar共通元で確認予定。未接続' },
  { id: 'slack', name: 'Slack', gate: 'G3', state: 'not_connected', note: '未接続' },
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1180, minHeight: 720, titleBarStyle: 'hiddenInset', backgroundColor: '#FFFFFF', show: false,
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, spellcheck: false },
  });
  mainWindow = win;
  win.once('ready-to-show', () => win.show());
  // External links: https only, opened in the default browser. Everything else is refused.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  // The app never navigates: block every navigation and webview attachment.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}
app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
void app.whenReady().then(() => {
  // Deny camera/mic/geolocation/notifications etc. — the app needs none of them.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('web-contents-created', (_e, wc) => { wc.on('will-navigate', (ev) => ev.preventDefault()); });
