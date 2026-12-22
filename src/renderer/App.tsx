import { leaning } from '../core/leaning';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_SCHEDULE, type IntegrationStatus, type PlanView, type Recipient, type Result, type Schedule, type TaskRow, type YohalioApi } from '../shared/api';
import { createPortal } from 'react-dom';
import { useCalDrag } from './calDrag';
import { Icon } from './icons';
import { shortTitle } from '../shared/title';
import gmailIcon from '../../assets/providers/gmail.png';
import classroomIcon from '../../assets/providers/classroom.png';
import calendarIcon from '../../assets/providers/calendar.png';
import slackIcon from '../../assets/providers/slack.png';

type Screen = 'Today' | 'Tasks' | 'Inbox' | 'Projects' | 'Calendar' | 'AI Agents' | 'Memory' | 'Settings';
type R<K extends keyof YohalioApi> = Awaited<ReturnType<YohalioApi[K]>>;
type Project = R<'projects'>[number];
type Run = R<'runs'>[number];
type Job = R<'jobs'>[number];
type Mem = R<'memories'>[number];
type InboxItem = R<'inbox'>[number];

const api = () => window.yohalio;
/** What the user sees for each screen (the keys stay English inside the app). */
const JA: Record<Screen, string> = { Today: '今日', Tasks: 'タスク', Inbox: '受信箱', Projects: 'プロジェクト', Calendar: 'カレンダー', 'AI Agents': 'AI', Memory: 'メモリー', Settings: '設定' };
const NAV: { s: Screen; icon: string }[] = [
  { s: 'Today', icon: 'today' }, { s: 'Tasks', icon: 'check' }, { s: 'Inbox', icon: 'inbox' }, { s: 'Projects', icon: 'folder' },
  { s: 'Calendar', icon: 'calendar' }, { s: 'AI Agents', icon: 'sparkle' }, { s: 'Memory', icon: 'memory' },
];
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
/** Google Calendar events (via GasAPI) for a given day, in minutes from midnight. */
const eventsOn = (plan: PlanView, day: Date) => {
  const d0 = new Date(day); d0.setHours(0, 0, 0, 0); const t0 = d0.getTime();
  return (plan.events ?? []).filter((e) => e.endAt > t0 && e.startAt < t0 + 86_400_000)
    .map((e) => ({ eventId: e.eventId, title: e.title, startAt: e.startAt, endAt: e.endAt, start: Math.max(0, Math.round((e.startAt - t0) / 60000)), end: Math.min(1440, Math.round((e.endAt - t0) / 60000)) }));
};
const todayEvents = (plan: PlanView) => eventsOn(plan, new Date());
/** Working hours come with the plan (Settings › 一般). */
const hoursOf = (plan: PlanView) => {
  const sc = plan.schedule ?? DEFAULT_SCHEDULE;
  return { DAY_START: sc.dayStart, DAY_END: sc.dayEnd, WORK_LIMIT: sc.limit, PROTECTED: { start: sc.breakStart, end: sc.breakEnd, title: '休憩' }, hasBreak: sc.breakEnd > sc.breakStart };
};

const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);
const dayLabel = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}曜日`;
const when = (ms: number) => { const d = new Date(ms); const t = new Date(); const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === t.toDateString() ? `今日 ${time}` : `${d.getMonth() + 1}/${d.getDate()} ${time}`; };
/** One way to write a date everywhere: 「12/11」「12/7 12:00」, with the year only when it is not this year. */
const md = (d: Date) => `${d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}/` : ''}${d.getMonth() + 1}/${d.getDate()}`;
const fmtDate = (ms: number, withTime = true) => { const d = new Date(ms); return withTime ? `${md(d)} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : md(d); };
const fmtDay = (ymdS: string) => { const [y, m, dd] = ymdS.split('-').map(Number); return md(new Date(y, m - 1, dd)); };
const deadline = (t: TaskRow) => (t.due_date ? `${fmtDay(t.due_date)}${t.deadline_certainty === 'confirmed' ? '' : '(推定)'}` : t.due_at ? fmtDate(t.due_at) : null);
/** Relative deadline with a tone: overdue / today / soon / later. Never guesses a time that is not set. */
function dueInfo(t: TaskRow): { text: string; tone: '' | 'bad' | 'warn' } | null {
  let d: Date | null = null;
  if (t.due_date) { const [y, m, dd] = t.due_date.split('-').map(Number); d = new Date(y, m - 1, dd); }
  else if (t.due_at) { const x = new Date(t.due_at); d = new Date(x.getFullYear(), x.getMonth(), x.getDate()); }
  if (!d) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const est = t.due_date && t.deadline_certainty !== 'confirmed' ? '(推定)' : '';
  if (diff < 0) return { text: `${-diff}日超過${est}`, tone: 'bad' };
  if (diff === 0) return { text: `今日まで${est}`, tone: 'warn' };
  if (diff === 1) return { text: `明日まで${est}`, tone: 'warn' };
  if (diff < 7) return { text: `あと${diff}日${est}`, tone: '' };
  return { text: `${d.getMonth() + 1}/${d.getDate()}まで${est}`, tone: '' };
}
const isActive = (t: TaskRow) => (t.commitment === 'accepted' || t.commitment === 'not_required') && !['completed', 'cancelled', 'detected', 'triaged'].includes(t.status);
/** Developer view: demo data, mock jobs and the mock send flow. Hidden for everyday use (Settings › 一般). */
const isDev = () => localStorage.getItem('yohalio.dev') === '1';
const Demo = () => !isDev() ? null : <span className="demo" title="合成データ・モック処理です。外部サービスには接続していません">デモ</span>;

function useClickOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open, close]);
  return ref;
}

/** Number persisted in localStorage (UI preference only; no personal data). */
function useStoredNumber(key: string, initial: number): [number, (n: number) => void] {
  const [v, setV] = useState(() => { const x = Number(localStorage.getItem(key)); return Number.isFinite(x) && x > 0 ? x : initial; });
  const set = useCallback((n: number) => { const r = Math.round(n); setV(r); localStorage.setItem(key, String(r)); }, [key]);
  return [v, set];
}
function useWindowWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    // ResizeObserver as well as 'resize': the event alone can be missed (e.g. while the window is in the background).
    const on = () => setW(window.innerWidth);
    const ro = new ResizeObserver(on); ro.observe(document.documentElement);
    window.addEventListener('resize', on);
    return () => { ro.disconnect(); window.removeEventListener('resize', on); };
  }, []);
  return w;
}
/** Drag handle between panes. Pointer drag, arrow keys (±16px), double-click to reset. */
function Resizer({ side, value, min, max, onChange, onReset, label }: { side: 'left' | 'right'; value: number; min: number; max: number; onChange: (w: number) => void; onReset: () => void; label: string }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [drag, setDrag] = useState(false);
  const clamp = (w: number) => Math.min(max, Math.max(min, w));
  return (
    <div className={`resizer ${side} ${drag ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      onPointerDown={(e) => { e.preventDefault(); try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* pointer already released */ } start.current = { x: e.clientX, w: value }; setDrag(true); document.body.classList.add('resizing'); }}
      onPointerMove={(e) => { if (!start.current) return; const dx = e.clientX - start.current.x; onChange(clamp(start.current.w + (side === 'left' ? dx : -dx))); }}
      onPointerUp={() => { start.current = null; setDrag(false); document.body.classList.remove('resizing'); }}
      onPointerCancel={() => { start.current = null; setDrag(false); document.body.classList.remove('resizing'); }}
      onDoubleClick={onReset}
      onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0; if (d) { e.preventDefault(); onChange(clamp(value + (side === 'left' ? d : -d))); } }} />
  );
}

function Menu({ label, items }: { label: string; items: { label: string; icon?: string; danger?: boolean; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside(open, close);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="btn ghost icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /></button>
      {open && <div className="menu" role="menu">{items.map((i) => (
        <button key={i.label} role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => { setOpen(false); i.onClick(); }}>{i.icon && <Icon name={i.icon} size={16} />}{i.label}</button>))}</div>}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}><h2>{title}</h2>{children}</div>
    </div>
  );
}

export function App() {
  const [screen, setScreen] = useState<Screen>('Today');
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [plan, setPlan] = useState<PlanView>({ placed: [], unplaced: [] });
  const [runs, setRuns] = useState<Run[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ msg: string; undo?: boolean; onUndo?: () => void } | null>(null);
  const [boot, setBoot] = useState<'loading' | 'ready' | 'error'>('loading');
  const [selected, setSelected] = useState<{ kind: 'run' | 'job'; id: string } | null>(null);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [help, setHelp] = useState(false);
  const [evEdit, setEvEdit] = useState<EventEdit | null>(null);
  /** Drag-moved / resized event: write to Google, then offer an undo that writes the old time back. */
  const moveEvent = async (eventId: string, title: string, startAt: number, endAt: number, prevStart: number, prevEnd: number) => {
    const r = await api().calEventUpdate({ eventId, title, startAt, endAt, notify: false });
    if (!r.ok) { setError(r.error.message); return; }
    await refresh();
    setToast({ msg: `「${title}」を ${hhmm(startAt)}–${hhmm(endAt)} に変更しました`, onUndo: () => void api().calEventUpdate({ eventId, title, startAt: prevStart, endAt: prevEnd, notify: false }).then(async (b) => { if (!b.ok) setError(b.error.message); else { await refresh(); setToast({ msg: '元に戻しました' }); } }) });
  };
  const [caps, setCaps] = useState<{ create: boolean; patch: boolean; delete: boolean } | null>(null);
  useEffect(() => { const f = () => void api().gasPrefs().then((g) => setCaps(g.prefs.calendar && g.status.caps ? g.status.caps : null)); f(); return window.yohalioEvents.on((e) => { if (e.type === 'synced') f(); }); }, []);
  const [sideW, setSideW] = useStoredNumber('yohalio.sideW', 220);
  const [rightW, setRightW] = useStoredNumber('yohalio.rightW', 340);
  const winW = useWindowWidth();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { setDrawer(false); }, [screen]);

  const refresh = useCallback(async () => {
    const [t, i, p, pl, r, j] = await Promise.all([api().tasks(), api().inbox(), api().projects(), api().planToday(), api().runs(), api().jobs()]);
    setTasks(t); setInbox(i); setProjects(p); setPlan(pl); setRuns(r); setJobs(j);
  }, []);
  useEffect(() => { refresh().then(() => setBoot('ready'), () => setBoot('error')); }, [refresh]);
  useEffect(() => { const t = setInterval(() => { void api().jobs().then(setJobs); }, 1500); return () => clearInterval(t); }, []);
  // The day changed while the app stayed open: reload so Today shows the new day.
  useEffect(() => { let day = ymd(Date.now()); const t = setInterval(() => { const d = ymd(Date.now()); if (d !== day) { day = d; void refresh(); } }, 30_000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element ? e.target.closest('input,textarea,select,[contenteditable]') : null;
      if (document.querySelector('.overlay')) return;
      if (e.metaKey || e.ctrlKey) {
        const n = Number(e.key);
        if (n >= 1 && n <= NAV.length) { e.preventDefault(); go(NAV[n - 1].s); return; }
        if (e.key === ',') { e.preventDefault(); go('Settings'); return; }
        if (e.key.toLowerCase() === 'n') { e.preventDefault(); go('Today'); setTimeout(() => document.getElementById('add-task')?.focus(), 50); return; }
        if (e.key.toLowerCase() === 'z' && !e.shiftKey && !typing) { e.preventDefault(); void act(api().undo(), '元に戻しました'); return; }
      }
      if (e.key === '?' && !typing) { e.preventDefault(); setHelp(true); }
      if ((e.key === 't' || e.key === 'T') && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const el = document.activeElement instanceof Element ? document.activeElement.closest('[data-task]') : null; // only the row with keyboard focus: never the one the pointer happens to be over
        const t = el && tasks.find((x) => x.id === el.getAttribute('data-task'));
        if (t && isActive(t)) { e.preventDefault(); void taskActions.today(t, !isToday(t)); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  useEffect(() => { const f = () => void refresh(); window.addEventListener('yohalio-refresh', f); return () => window.removeEventListener('yohalio-refresh', f); }, [refresh]);
  useEffect(() => { const f = (e: Event) => { const d = (e as CustomEvent<{ id: string; on: boolean }>).detail; const t = tasks.find((x) => x.id === d.id); if (t && isActive(t) && isToday(t) !== d.on) void taskActions.today(t, d.on); }; window.addEventListener('yohalio-today', f); return () => window.removeEventListener('yohalio-today', f); });
  useEffect(() => window.yohalioEvents.on((e) => { if (e.type === 'synced') void refresh(); if (e.type === 'navigate' && (NAV.some((n) => n.s === e.screen) || e.screen === 'Settings')) { go(e.screen as Screen); void refresh(); } }), [refresh]);
  useEffect(() => { const f = () => void refresh(); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [refresh]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);

  /** Runs an action, shows errors inline, refreshes data. */
  const [rightPrefs, setRightPrefs] = useState<Partial<Record<Screen, boolean>>>(() => { try { return JSON.parse(localStorage.getItem('yohalio.rightOpen') ?? '{}'); } catch { return {}; } });
  const act = useCallback(async <T,>(p: Promise<Result<T>>, okMsg?: string, undo = false): Promise<Result<T>> => {
    const r = await p;
    if (!r.ok) setError(r.error.message); else { setError(''); if (okMsg) setToast({ msg: okMsg, undo }); }
    await refresh();
    return r;
  }, [refresh]);
  const go = (s: Screen) => { setError(''); setScreen(s); };
  const candidates = tasks.filter((t) => t.status === 'detected');
  const active = tasks.filter(isActive);
  const delegate = async (t: TaskRow) => {
    const r = await act(api().delegate({ taskId: t.id, instruction: `${t.title} の下書きを作成する` }), 'AIに下書きを依頼しました');
    if (r.ok) { setSelected({ kind: 'run', id: r.data.runId }); go('AI Agents'); }
  };
  const taskActions = { complete: (t: TaskRow) => act(api().complete({ taskId: t.id, expectedVersion: t.version }), `「${t.title}」を完了しました`, true),
    remove: (t: TaskRow) => act(api().deleteTask({ taskId: t.id, expectedVersion: t.version }), `「${t.title}」を削除しました`, true),
    edit: (t: TaskRow) => setEditing(t), delegate,
    prep: (t: TaskRow) => act(api().prepTask({ taskId: t.id }), '下調べを始めました。メール・カレンダー・関連タスクを確認してサブタスクに分けます'),
    today: (t: TaskRow, on: boolean) => act(api().setToday({ taskId: t.id, expectedVersion: t.version, on }), on ? `「${t.title}」を今日やるに入れました` : `「${t.title}」を今日から外しました`, true),
    priority: (t: TaskRow, p: number | null) => act(api().updateTask({ taskId: t.id, expectedVersion: t.version, priority: p }), p == null ? '優先度を自動に戻しました' : `優先度を${priLabel(p)}にしました`),
    nest: (t: TaskRow, parent: TaskRow | null) => act(api().setParent({ taskId: t.id, expectedVersion: t.version, parentId: parent?.id ?? null }), parent ? `「${parent.title}」の下に入れました` : '入れ子を外しました', true),
    addSub: (parent: TaskRow, title: string) => act(api().createTask({ title, parentId: parent.id }), 'サブタスクを追加しました') };

  if (boot !== 'ready') return (
    <div className="splash" role={boot === 'error' ? 'alert' : 'status'}>
      <img className="splash-sym l" src="./symbol-black.svg" alt="" /><img className="splash-sym d" src="./symbol-white.svg" alt="" />
      <img className="splash-word l" src="./wordmark-black.svg" alt="YOHALIO" /><img className="splash-word d" src="./wordmark-white.svg" alt="YOHALIO" />
      <div className="splash-tag">{boot === 'loading' ? 'Less management. More life.' : '起動に失敗しました。アプリを再起動してください。データは変更されていません。'}</div>
    </div>);

  const rightDefault = !(screen === 'Tasks' || screen === 'Inbox' || screen === 'Projects');
  const rightOpen = rightPrefs[screen] ?? rightDefault;
  const setRightOpen = (on: boolean) => { const n = { ...rightPrefs, [screen]: on }; setRightPrefs(n); localStorage.setItem('yohalio.rightOpen', JSON.stringify(n)); };
  const hasRight = screen !== 'Settings' && rightOpen;
  const canRight = screen !== 'Settings';
  const collapsed = sideW < 120 || winW < 980;
  const sideEff = collapsed ? 64 : sideW;
  const rightAsDrawer = winW < 1180;
  const rightEff = Math.min(rightW, Math.max(260, winW - sideEff - 480));
  const cols = hasRight && !rightAsDrawer ? `${sideEff}px minmax(0, 1fr) ${rightEff}px` : `${sideEff}px minmax(0, 1fr)`;
  const rightCls = `right ${rightAsDrawer ? `drawer ${drawer ? 'open' : ''}` : ''}`;
  const RIGHT_LABEL: Partial<Record<Screen, string>> = { Today: '今日のカレンダー', Tasks: '今日のカレンダー', Inbox: '今日のカレンダー', Projects: '今日のカレンダー', Calendar: 'Planning', 'AI Agents': '詳細', Memory: '記憶の詳細' };
  return (
    <div className="app" style={{ gridTemplateColumns: cols }}>
      <nav className={`side ${collapsed ? 'collapsed' : ''}`} aria-label="メイン">
        {collapsed ? <><img className="logo-symbol l" src="./symbol-black.svg" alt="YOHALIO" /><img className="logo-symbol d" src="./symbol-white.svg" alt="YOHALIO" /></> : <>
          <img className="logo l" src="./wordmark-black.svg" alt="YOHALIO" />
          <img className="logo d" src="./wordmark-white.svg" alt="YOHALIO" /></>}
        {collapsed ? <button className="nav" title="検索(⌘K)" aria-label="検索" onClick={() => { setSideW(220); setTimeout(() => document.querySelector<HTMLInputElement>('.search input')?.focus(), 60); }}><Icon name="search" /></button>
          : <Search onOpen={(kind) => go(kind === 'task' ? 'Today' : 'Inbox')} />}
        {NAV.map(({ s, icon }, i) => (
          <button key={s} data-screen={s} className="nav" title={`${JA[s]}(⌘${i + 1})`} aria-label={collapsed ? JA[s] : undefined} aria-current={screen === s ? 'page' : undefined} onClick={() => go(s)} {...(s === 'Today' ? dropToday : {})}>
            <Icon name={icon} /><span className="lbl">{JA[s]}</span>{s === 'Inbox' && candidates.length > 0 && <span className="count" aria-label={`${candidates.length}件の確認待ち`}>{candidates.length}</span>}
          </button>))}
        <div className="side-label"><span className="lbl">プロジェクト</span></div>
        {projects.slice(0, 8).map((p) => <button key={p.id} className="nav proj-nav" title={p.name} aria-label={collapsed ? p.name : undefined} onClick={() => go('Projects')}><span className="swatch" style={{ background: p.color ?? '#4B5563' }} /><span className="lbl">{p.name}</span></button>)}
        <button className="nav proj-nav muted" title="新規プロジェクト" aria-label={collapsed ? '新規プロジェクト' : undefined} onClick={() => go('Projects')}><Icon name="plus" size={14} /><span className="lbl">新規プロジェクト</span></button>
        <div className="spacer" />
        <button data-screen="Settings" className="nav" title="設定(⌘,)" aria-label={collapsed ? '設定' : undefined} aria-current={screen === 'Settings' ? 'page' : undefined} onClick={() => go('Settings')}><Icon name="gear" /><span className="lbl">設定</span></button>
        <Resizer side="left" value={sideEff} min={64} max={340} onChange={(w) => setSideW(w < 140 ? 64 : Math.max(180, w))} onReset={() => setSideW(220)} label="サイドバーの幅" />
      </nav>

      <main className="main" aria-label={screen}>
        {canRight && !rightOpen && <button className="pane-open-tab" onClick={() => setRightOpen(true)} title="カレンダーを開く" aria-label="カレンダーを開く"><Icon name="calendar" size={16} /></button>}
        {hasRight && rightAsDrawer && <button className="btn drawer-toggle" aria-expanded={drawer} aria-controls="right-pane" onClick={() => setDrawer(!drawer)}><Icon name={drawer ? 'close' : 'calendar'} size={16} />{drawer ? '閉じる' : RIGHT_LABEL[screen]}</button>}
        <div className="screen" key={screen} style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
        {error && <div role="alert" className="err">{error}</div>}
        {screen === 'Today' && <Today inboxCount={candidates.length} go={go} tasks={active} plan={plan} runs={runs} jobs={jobs} a={taskActions} act={act} openRun={(k, id) => { setSelected({ kind: k, id }); go('AI Agents'); }} />}
        {screen === 'Tasks' && <TasksScreen tasks={tasks} projects={projects} a={taskActions} act={act} />}
        {screen === 'Inbox' && <Inbox inbox={inbox} candidates={candidates} tasks={tasks} act={act} />}
        {screen === 'Projects' && <Projects projects={projects} tasks={tasks} act={act} a={taskActions} refresh={refresh} />}
        {screen === 'Calendar' && <CalendarScreen plan={plan} caps={caps} onEdit={setEvEdit} onMove={moveEvent} />}
        {screen === 'AI Agents' && <Agents runs={runs} jobs={jobs} tasks={active} selected={selected} setSelected={setSelected} act={act} refresh={refresh} />}
        {screen === 'Memory' && <MemoryScreen setError={setError} />}
        {screen === 'Settings' && <Settings />}
        </div>
      </main>

      {hasRight && <aside id="right-pane" className={rightCls} aria-label={RIGHT_LABEL[screen]} style={rightAsDrawer ? { width: Math.min(rightW, winW - 80) } : undefined}>
        {!rightAsDrawer && !rightDefault && <button className="btn ghost sm pane-close" aria-label="右のパネルを閉じる" title="閉じる" onClick={() => setRightOpen(false)}><Icon name="close" size={14} /></button>}
        {!rightAsDrawer && <Resizer side="right" value={rightEff} min={260} max={Math.max(260, Math.min(560, winW - sideEff - 480))} onChange={setRightW} onReset={() => setRightW(340)} label="右パネルの幅" />}
        {(screen === 'Today' || screen === 'Tasks' || screen === 'Inbox' || screen === 'Projects') && <DayPane plan={plan} projects={screen === 'Projects' ? projects : undefined} caps={caps} onEdit={setEvEdit} onMove={moveEvent} />}
        {screen === 'Calendar' && <PlanningPane plan={plan} />}
        {screen === 'AI Agents' && <AgentDetail sel={selected} runs={runs} jobs={jobs} act={act} />}
        {screen === 'Memory' && <div id="memory-detail" />}
      </aside>}
      {rightAsDrawer && drawer && hasRight && <div className="drawer-scrim" onClick={() => setDrawer(false)} />}

      {evEdit && <EventEditor edit={evEdit} caps={caps} onClose={() => setEvEdit(null)} onDone={(msg, undo) => { setEvEdit(null); setToast({ msg, onUndo: undo ? () => void undo().then(async (r) => { const x = r as Result<unknown>; if (!x.ok) setError(x.error.message); else { await refresh(); setToast({ msg: '予定を元に戻しました' }); } }) : undefined }); void refresh(); }} />}
      {editing && <TaskEditor task={tasks.find((x) => x.id === editing.id) ?? editing} projects={projects} onClose={() => setEditing(null)} act={act} a={taskActions} />}
      {help && <Modal title="キーボードショートカット" onClose={() => setHelp(false)}>
        <dl className="kv" style={{ gridTemplateColumns: '120px 1fr' }}>
          {[['⌘1 〜 ⌘7', '画面を切り替え'], ['⌘,', '設定'], ['⌘N', 'タスクを追加'], ['⌘K', '検索'], ['⌘Z', '元に戻す'], ['ダブルクリック', 'タスク名を変更'], ['Esc', '閉じる'], ['T', '選択中のタスクを今日やる/外す'], ['ドラッグ', 'タスクを「今日」へ'], ['?', 'この一覧']].flatMap(([k, v]) => [<dt key={`k${k}`}><kbd className="kbd">{k}</kbd></dt>, <dd key={`v${k}`}>{v}</dd>])}
        </dl>
        <div className="actions"><button className="btn primary" onClick={() => setHelp(false)}>閉じる</button></div>
      </Modal>}
      {toast && <div className="toast" role="status">{toast.msg}{toast.onUndo && <button onClick={() => { const f = toast.onUndo!; setToast(null); f(); }}>元に戻す</button>}{toast.undo && <button onClick={async () => { setToast(null); await act(api().undo(), '元に戻しました'); }}>元に戻す</button>}</div>}
    </div>
  );
}

type Act = <T>(p: Promise<Result<T>>, okMsg?: string, undo?: boolean) => Promise<Result<T>>;
type TaskActs = { complete: (t: TaskRow) => unknown; remove: (t: TaskRow) => unknown; edit: (t: TaskRow) => void; delegate: (t: TaskRow) => unknown; today: (t: TaskRow, on: boolean) => unknown; prep: (t: TaskRow) => unknown; priority: (t: TaskRow, p: number | null) => unknown; nest: (t: TaskRow, parent: TaskRow | null) => unknown; addSub: (parent: TaskRow, title: string) => unknown };
/** Priority in three steps (stored 0–100; unset counts as 中). */
const PRI = [{ v: 80, l: '高' }, { v: 50, l: '中' }, { v: 20, l: '低' }] as const;
const priOf = (t: TaskRow) => t.priority ?? t.ai_priority ?? t.auto_priority ?? 50;
const priLabel = (p: number) => (p >= 70 ? '高' : p <= 30 ? '低' : '中');
/** 高/低 mark; hover tells whether it was set by hand or why it was decided automatically. */
function PriMark({ t }: { t: TaskRow }) {
  const l = priLabel(priOf(t)); if (l === '中') return null;
  const why = t.priority != null ? '自分で設定' : t.ai_priority != null ? `AI: ${t.ai_reason ?? ''}` : `自動: ${(t.priority_reasons ?? []).join('、')}`;
  return <span className={`pri ${l === '高' ? 'hi' : 'lo'} ${t.priority == null ? 'auto' : ''}`} title={`優先度 ${l}(${why})`}>{l}</span>;
}
const priItems = (t: TaskRow, a: TaskActs) => [...PRI.map((x) => ({ label: `優先度 ${x.l}${t.priority != null && priLabel(t.priority) === x.l ? '(今)' : ''}`, icon: 'flag', onClick: () => a.priority(t, x.v) })),
  { label: `優先度 自動${t.priority == null ? `(今: ${priLabel(priOf(t))})` : ''}`, icon: 'sparkle', onClick: () => a.priority(t, null) }];
const todayKey = () => ymd(Date.now());
/** "12/10 14:00–15:00" for a set time, "12/12にやる" for a day. */
const whenLabel = (t: TaskRow) => {
  if (t.scheduled_at) { const s = new Date(t.scheduled_at); const same = s.toDateString() === new Date().toDateString(); const hm2 = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${same ? '今日' : `${s.getMonth() + 1}/${s.getDate()}`} ${hm2(s)}${t.scheduled_end ? `–${hm2(new Date(t.scheduled_end))}` : ''}`; }
  if (t.plan_on && t.plan_on > todayKey()) { const [, m, d] = t.plan_on.split('-').map(Number); return `${m}/${d}にやる`; }
  return null;
};
/** Rows can be dragged onto 「今日やる」 (the Today list or the Today item in the sidebar), or put there with the T key. */
const DRAG = 'text/yohalio-task';
const dragProps = (t: TaskRow) => ({ 'data-task': t.id, draggable: t.status !== 'completed', onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG, t.id); e.dataTransfer.effectAllowed = 'move'; } });
const dropToday = { onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.currentTarget.classList.add('drop-over'); } }, onDragLeave: (e: React.DragEvent) => e.currentTarget.classList.remove('drop-over'),
  onDrop: (e: React.DragEvent) => { e.currentTarget.classList.remove('drop-over'); const id = e.dataTransfer.getData(DRAG); if (id) { e.preventDefault(); window.dispatchEvent(new CustomEvent('yohalio-today', { detail: { id, on: true } })); } } };
const isToday = (t: TaskRow) => t.today_on === todayKey() || t.status === 'in_progress';

function Search({ onOpen }: { onOpen: (kind: 'task' | 'source') => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<R<'search'>>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setHits([]), []);
  const ref = useClickOutside(hits.length > 0, close);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  useEffect(() => { const v = q.trim(); if (!v) { setHits([]); return; } const t = setTimeout(() => { void api().search({ q: v }).then(setHits); }, 150); return () => clearTimeout(t); }, [q]);
  return (
    <div className="search" ref={ref}>
      <span className="ico"><Icon name="search" size={16} /></span>
      <input ref={inputRef} aria-label="検索" placeholder="検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <kbd aria-hidden="true">⌘K</kbd>
      {hits.length > 0 && <div className="search-results" role="listbox" aria-label="検索結果">{hits.map((h) => (
        <button key={h.kind + h.id} role="option" aria-selected="false" onClick={() => { setQ(''); setHits([]); onOpen(h.kind); }}><span className="meta">{h.kind === 'task' ? 'タスク' : '取り込み'}</span> {h.text.slice(0, 40)}</button>))}</div>}
    </div>
  );
}

type EditCaps = { create: boolean; patch: boolean; delete: boolean } | null;
type EventEdit = { mode: 'edit'; eventId: string } | { mode: 'new'; startAt: number; endAt?: number };
type MoveFn = (eventId: string, title: string, startAt: number, endAt: number, prevStart: number, prevEnd: number) => Promise<void>;
/** Next half hour from now, for a new event. */
const nextSlot = () => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); return d.getTime(); };
const ymd = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hhmm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const at = (date: string, time: string) => { const [y, m, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h, mi).getTime(); };

/** Edit / add / delete a Google Calendar event. Writes go straight to Google via the user's GasAPI. */
function EventEditor({ edit, caps, onClose, onDone }: { edit: EventEdit; caps: EditCaps; onClose: () => void; onDone: (msg: string, undo?: () => Promise<unknown>) => void }) {
  const [f, setF] = useState<{ title: string; date: string; start: string; end: string } | null>(edit.mode === 'new' ? { title: '', date: ymd(edit.startAt), start: hhmm(edit.startAt), end: hhmm(edit.endAt ?? edit.startAt + 3_600_000) } : null);
  const [info, setInfo] = useState<{ attendees: number; recurring: boolean } | null>(null);
  const [notify, setNotify] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  useEffect(() => {
    if (edit.mode !== 'edit') return;
    void api().calEventGet({ eventId: edit.eventId }).then((r) => {
      if (!r.ok) { setErr(r.error.message); return; }
      if (r.data.startAt === null || r.data.endAt === null) { setErr('終日の予定はここでは編集できません。Googleカレンダーで変更してください'); return; }
      setF({ title: r.data.title, date: ymd(r.data.startAt), start: hhmm(r.data.startAt), end: hhmm(r.data.endAt) });
      setInfo({ attendees: r.data.attendees, recurring: r.data.recurring });
    });
  }, [edit]);
  const save = async () => {
    if (!f) return; setErr('');
    const startAt = at(f.date, f.start); let endAt = at(f.date, f.end);
    if (endAt <= startAt) { setErr('終了は開始より後にしてください'); return; }
    setBusy(true);
    const r = edit.mode === 'new' ? await api().calEventCreate({ title: f.title, startAt, endAt })
      : await api().calEventUpdate({ eventId: edit.eventId, title: f.title, startAt, endAt, notify: !!info?.attendees && notify });
    setBusy(false);
    if (r.ok) onDone(edit.mode === 'new' ? 'Googleカレンダーに予定を追加しました' : 'Googleカレンダーの予定を変更しました'); else setErr(r.error.message);
  };
  const remove = async () => {
    if (edit.mode !== 'edit') return;
    setBusy(true); const r = await api().calEventDelete({ eventId: edit.eventId, notify: !!info?.attendees && notify }); setBusy(false);
    if (!r.ok) { setErr(r.error.message); return; }
    // Undo puts the event back as a new event (same title and time; Google gives it a new id). Only offered when nobody else was invited.
    const back = f && !info?.attendees ? { title: f.title, startAt: at(f.date, f.start), endAt: at(f.date, f.end) } : null;
    onDone('Googleカレンダーから予定を削除しました', back ? () => api().calEventCreate(back) : undefined);
  };
  return (
    <Modal title={edit.mode === 'new' ? '予定を追加' : '予定を編集'} onClose={onClose}>
      {!f ? <div className="meta">{err || '読み込み中…'}</div> : (
        <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label className="field">タイトル<input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={300} /></label>
          <label className="field">日付<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
          <div style={{ display: 'flex', gap: 12 }}>
            <label className="field" style={{ flex: 1 }}>開始<input type="time" step={300} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required /></label>
            <label className="field" style={{ flex: 1 }}>終了<input type="time" step={300} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} required /></label>
          </div>
          {info?.recurring && <div className="meta">繰り返し予定です。変更・削除はこの回だけに反映されます。</div>}
          {!!info?.attendees && <label className="row plain" style={{ minHeight: 0, gap: 8, borderBottom: 0 }}><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /><span className="meta">参加者({info.attendees}人)に変更を知らせる</span></label>}
          <div className="meta">保存すると、すぐにGoogleカレンダーへ反映されます(Notion Calendarにも表示されます)。</div>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <div>{edit.mode === 'edit' && caps?.delete && (!info?.attendees ? <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}><Icon name="trash" size={14} />削除</button> : confirmDel
              ? <><button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>本当に削除</button> <button type="button" className="btn" onClick={() => setConfirmDel(false)}>やめる</button></>
              : <button type="button" className="btn danger" onClick={() => setConfirmDel(true)}><Icon name="trash" size={14} />削除</button>)}</div>
            <div style={{ display: 'flex', gap: 8 }}><button type="button" className="btn" onClick={onClose}>キャンセル</button><button type="submit" className="btn primary" disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>
          </div>
        </form>)}
    </Modal>
  );
}

function TaskEditor({ task, projects, onClose, act, a }: { task: TaskRow; projects: Project[]; onClose: () => void; act: Act; a: TaskActs }) {
  // Is it left off the calendar because the same event is already there? (The user can say it is another thing.)
  const [cal, setCal] = useState<{ eventTitle: string; byJev: boolean } | null>(null);
  useEffect(() => { void api().planToday().then((p) => setCal(p.onCalendar?.find((x) => x.taskId === task.id) ?? null)); }, [task.id, task.version]);
  const [kind, setKind] = useState<string>(task.weight ?? '');
  const [f, setF] = useState({ title: task.title, min: String(task.estimated_minutes ?? ''), due: task.due_date ?? '', project: task.project_id ?? '', sd: task.scheduled_at ? ymd(task.scheduled_at) : '', st: task.scheduled_at ? hhmm(task.scheduled_at) : '', se: task.scheduled_end ? hhmm(task.scheduled_end) : '' });
  return (
    <Modal title="タスクの詳細" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        let version = task.version;
        if ((f.project || null) !== task.project_id) {
          const m = await act(api().setTaskProject({ taskId: task.id, expectedVersion: version, projectId: f.project || null }));
          if (!m.ok) return; version = m.data.version;
        }
        if (kind && kind !== (task.weight ?? '')) { const k = await act(api().setTaskWeight({ taskId: task.id, weight: kind as 'work' | 'errand' | 'life' })); if (!k.ok) return; version = k.data.version; }
        const r = await act(api().updateTask({ taskId: task.id, expectedVersion: version, title: f.title, estimatedMinutes: f.min ? Number(f.min) : null, dueDate: f.due || null }), '保存しました');
        if (!r.ok) return;
        const sAt = f.sd && f.st ? at(f.sd, f.st) : null; const eAt = sAt && f.se ? at(f.sd, f.se) : null;
        if (sAt !== task.scheduled_at || eAt !== task.scheduled_end) { const x = await act(api().setTaskSchedule({ taskId: task.id, expectedVersion: r.data.version, startAt: sAt, endAt: eAt && eAt > (sAt ?? 0) ? eAt : null }), sAt ? 'カレンダーの時間を設定しました' : 'カレンダーの時間を外しました'); if (!x.ok) return; }
        if (r.ok) onClose();
      }}>
        <label className="field">タイトル<input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={200} /></label>
        <label className="field">プロジェクト<select value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })}><option value="">なし</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="field">種類<select value={kind} onChange={(e) => setKind(e.target.value)}>
          {!task.weight && <option value="">未判定</option>}
          <option value="work">課題・仕事</option><option value="errand">軽い用事(私用)</option><option value="life">生活の大事な用事</option>
        </select>{task.weight && task.weight_by !== 'user' && <span className="meta">AIが判定しました。違っていたら直してください(次からの判定の参考になります)</span>}</label>
        <label className="field">所要時間(分)<input type="number" min={1} max={1440} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></label>
        <label className="field">期限<input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /><span className="meta">あなたが指定した期限は「確定」として扱います。期限の日になると自動で「今日やる」に入ります</span></label>
        <div className="field">カレンダーの時間(決まっているとき)
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="date" aria-label="予定の日付" value={f.sd} onChange={(e) => setF({ ...f, sd: e.target.value })} style={{ flex: 1.4 }} />
            <input type="time" aria-label="開始" step={300} value={f.st} onChange={(e) => setF({ ...f, st: e.target.value })} style={{ flex: 1 }} />
            <span className="meta">–</span>
            <input type="time" aria-label="終了" step={300} value={f.se} onChange={(e) => setF({ ...f, se: e.target.value })} style={{ flex: 1 }} />
            {(f.sd || f.st) && <button type="button" className="btn sm" onClick={() => setF({ ...f, sd: '', st: '', se: '' })}>外す</button>}
          </div>
          <span className="meta">時間を決めると、その日のカレンダーのその時間に入ります(ほかの作業は空き時間に入ります)</span>
          {cal && <div className="cal-same"><span className="meta">カレンダーの「{cal.eventTitle}」と同じ予定{cal.byJev ? '(AIの判定)' : ''}なので、カレンダーには重ねていません。</span>
            <button type="button" className="btn sm" onClick={() => void act(api().setCalUnmatch({ taskId: task.id, different: true }), 'カレンダーにも入れるようにしました').then((r) => { if (r.ok) setCal(null); })}>別の予定です</button></div>}
          {!cal && task.cal_unmatch ? <div className="cal-same"><span className="meta">カレンダーの似た予定とは別のものとして、カレンダーに入れています。</span>
            <button type="button" className="btn sm" onClick={() => void act(api().setCalUnmatch({ taskId: task.id, different: false }), '同じ予定として扱います')}>同じ予定だった</button></div> : null}
        </div>
        {task.source_text && !task.source_text.startsWith(task.title) && <div className="meta source-quote">{task.source_text.slice(0, 2000)}</div>}
        {task.source_url && <div><button type="button" className="btn sm" onClick={() => void act(api().openSource({ taskId: task.id }))}><Icon name="link" size={13} />元のメッセージを開く</button></div>}
        {task.status !== 'completed' && <div className="detail-acts">
          {isActive(task) && (isToday(task)
            ? <button type="button" className="btn sm" onClick={() => a.today(task, false)}><Icon name="undo" size={13} />今日から外す</button>
            : <button type="button" className="btn sm" onClick={() => a.today(task, true)}><Icon name="plus" size={13} />今日やる</button>)}
          {!task.parent_id && <button type="button" className="btn sm" onClick={() => { a.prep(task); onClose(); }}><Icon name="sparkle" size={13} />下調べしてサブタスクに分ける</button>}
          <button type="button" className="btn sm" onClick={() => { a.delegate(task); onClose(); }}><Icon name="sparkle" size={13} />AIに下書きを依頼</button>
        </div>}
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn danger" onClick={() => { a.remove(task); onClose(); }}><Icon name="trash" size={14} />削除</button>
          <div style={{ display: 'flex', gap: 8 }}><button type="button" className="btn" onClick={onClose}>閉じる</button><button type="submit" className="btn primary">保存</button></div>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- Today ---------------- */
const dueShort = (ms: number) => { const d = new Date(ms); const t = new Date(); const hm2 = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === t.toDateString() ? `今日 ${hm2}まで` : `${d.getMonth() + 1}/${d.getDate()} ${hm2}まで`; };
/** Subtasks found by 下調べ, under their task, plus the look-up's state. */
/** Which tasks have their subtasks folded (kept across restarts). */
/** Subtasks start folded; the tasks the user opened are remembered. */
const OPEN_KEY = 'yohalio.unfolded';
const readOpen = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')); } catch { return new Set<string>(); } };
function useFolded(id: string): [boolean, () => void] {
  const [f, setF] = useState(() => !readOpen().has(id));
  return [f, () => { const s = readOpen(); if (s.has(id)) s.delete(id); else s.add(id); localStorage.setItem(OPEN_KEY, JSON.stringify([...s].slice(-500))); setF(!s.has(id)); }];
}
/** One line; if it does not fit, 「本文を見る」 shows the whole text. */
function OneLine({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false); const [open, setOpen] = useState(false);
  useEffect(() => { const el = ref.current; if (!el) return; const check = () => setOver(el.scrollWidth > el.clientWidth + 1); check(); const ro = new ResizeObserver(check); ro.observe(el); return () => ro.disconnect(); }, [text]);
  return (<>
    <div ref={ref} className={`t oneline ${open ? 'open' : ''}`}>{text}</div>
    {(over || open) && <button className="link more" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onKeyDown={(e) => e.stopPropagation()}>{open ? '閉じる' : '本文を見る'}</button>}
  </>);
}

function Subtasks({ parent, kids, parentToday, a, completing, complete, nextId, start, slot }: { parent: TaskRow; kids: TaskRow[]; parentToday: boolean; a: TaskActs; completing: Set<string>; complete: (t: TaskRow) => void; nextId?: string; start?: (t: TaskRow) => void; slot?: (id: string) => string | null }) {
  const [folded, toggle] = useFolded(parent.id);
  if (!kids.length && !parent.prep_status) return null;
  const done = kids.filter((k) => k.status === 'completed').length;
  return (<div className={`subtasks ${folded ? 'folded' : ''}`}>
    {kids.length > 0 && <button className="sub-toggle" aria-expanded={!folded} onClick={toggle}>
      <Icon name={folded ? 'chevronRight' : 'chevronDown'} size={14} />サブタスク {kids.length}件{done ? `(完了 ${done})` : ''}{folded && kids.some((k) => k.id === nextId) ? '・次にやるものがあります' : ''}
    </button>}
    {!folded && <>
    {parent.prep_status === 'running' && <div className="prep"><span className="spin" />下調べ中… メール・カレンダー・関連タスクを確認しています</div>}
    {parent.prep_status === 'failed' && <div className="prep bad">下調べできませんでした{parent.prep_note ? `(${parent.prep_note})` : ''} <button className="link" onClick={() => a.prep(parent)}>もう一度</button></div>}
    {[...kids].sort((x, y) => priOf(y) - priOf(x)).map((k) => (
      <div className={`row plain sub ${completing.has(k.id) ? 'completing' : ''}`} key={k.id} {...dragProps(k)}>
        <button className="check" aria-label={`${k.title} を完了`} onClick={() => complete(k)}><Icon name="check" size={12} /></button>
        <div className="grow opener" role="button" tabIndex={0} onClick={() => a.edit(k)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(k); }}><div className="pri-line"><PriMark t={k} /><OneLine text={k.title} /></div>
          {(k.due_at || k.status === 'in_progress') && <div className="s">{k.status === 'in_progress' && <span className="chip info" style={{ marginRight: 6 }}><span className="bullet" />作業中</span>}{k.due_at && <span className={`due ${k.due_at < Date.now() ? 'bad' : k.due_at - Date.now() < 86_400_000 ? 'warn' : ''}`}>{dueShort(k.due_at)}</span>}</div>}</div>
        <span className="meta">{slot?.(k.id) ? <span className="slot-chip">{slot(k.id)}</span> : k.estimated_minutes ? `${k.estimated_minutes}分` : ''}</span>
        {start && nextId === k.id && k.status !== 'in_progress' && <button className="btn primary sm" onClick={() => start(k)}><Icon name="play" size={13} />開始</button>}
        {!parentToday && (isToday(k) ? <button className="btn ghost sm" onClick={() => a.today(k, false)} title="今日から外す">今日</button> : <button className="btn sm" onClick={() => a.today(k, true)}>今日やる</button>)}
        <Menu label={`${k.title} のメニュー`} items={[...priItems(k, a), { label: '入れ子を外す', icon: 'arrowLeft', onClick: () => a.nest(k, null) }, { label: '削除', icon: 'trash', danger: true, onClick: () => a.remove(k) }]} />
      </div>))}
    {parent.prep_status === 'done' && parent.prep_note && <div className="prep meta"><Icon name="sparkle" size={13} /><span className="oneline-plain" title={parent.prep_note}>{parent.prep_note}</span></div>}
    </>}
  </div>);
}

function Today({ go, tasks: all, plan, runs, jobs, a, act, openRun, inboxCount }: { inboxCount: number; go: (s: Screen) => void; tasks: TaskRow[]; plan: PlanView; runs: Run[]; jobs: Job[]; a: TaskActs; act: Act; openRun: (k: 'run' | 'job', id: string) => void }) {
  const kidsOf = (id: string) => all.filter((x) => x.parent_id === id).sort((x, y) => (x.due_at ?? 9e15) - (y.due_at ?? 9e15));
  const top = all.filter((t) => !t.parent_id || !all.some((p) => p.id === t.parent_id));
  const inToday = (t: TaskRow) => isToday(t) || kidsOf(t.id).some(isToday);
  const tasks = top.filter(inToday);
  const later = top.filter((t) => !inToday(t));
  /** What can actually be worked on today: a broken-down task's subtasks, otherwise the task itself. */
  const doable = tasks.flatMap((t) => { const k = kidsOf(t.id); return k.length ? (isToday(t) ? k : k.filter(isToday)) : [t]; });
  const [text, setText] = useState('');
  const [completing, setCompleting] = useState<Set<string>>(new Set());
  const completeAnimated = (t: TaskRow) => {
    if (completing.has(t.id)) return;
    setCompleting((c) => new Set(c).add(t.id));
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500;
    setTimeout(async () => { await a.complete(t); setCompleting((c) => { const n = new Set(c); n.delete(t.id); return n; }); }, delay);
  };
  const order = [...doable].sort((x, y) => Number(y.status === 'in_progress') - Number(x.status === 'in_progress') || priOf(y) - priOf(x));
  const next = order[0];
  /** Where each task sits on today's calendar. */
  const placedBy = new Map(plan.placed.map((p) => [p.taskId, p]));
  const outIds = new Set(plan.unplaced.map((u) => u.taskId));
  const slotOf = (id: string) => { const p = placedBy.get(id); return p ? `${p.start}–${p.end}` : null; };
  const rowTime = (t: TaskRow, kids: TaskRow[]): { label: string; state: 'at' | 'out' | 'none' } => {
    const ps = [t, ...kids].map((x) => placedBy.get(x.id)).filter((x): x is NonNullable<typeof x> => !!x).sort((x, y) => x.start.localeCompare(y.start));
    if (ps.length) return { label: ps[0].start, state: 'at' };
    if ([t, ...kids].some((x) => outIds.has(x.id))) return { label: '入らず', state: 'out' };
    return { label: '—', state: 'none' };
  };
  const total = doable.reduce((s, t) => s + (t.estimated_minutes ?? 0), 0);
  const aiItems = [...jobs.filter((j) => ['running', 'queued', 'paused'].includes(j.status)).map((j) => ({ k: 'job' as const, j })), ...runs.filter((r) => r.status === 'review').map((r) => ({ k: 'run' as const, r }))];
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const start = (t: TaskRow) => act(api().startTask({ taskId: t.id, expectedVersion: t.version }), '作業を開始しました');
  // 1) The one thing to do now: what is in progress, else the next block on the calendar, else the top task.
  const running = doable.find((t) => t.status === 'in_progress');
  const upcoming = plan.placed.filter((p) => toMin(p.end) > nowMin).sort((x, y) => x.start.localeCompare(y.start));
  const focus = running ?? (upcoming.length ? all.find((t) => t.id === upcoming[0].taskId) : undefined) ?? next;
  const focusParent = focus?.parent_id ? all.find((t) => t.id === focus.parent_id) : undefined;
  // 3) Everything that needs a look, folded into one line.
  const out = plan.unplaced;
  const soon = later.filter((t) => dueInfo(t)).sort((x, y) => (x.due_at ?? Date.parse(x.due_date ?? '9999')) - (y.due_at ?? Date.parse(y.due_date ?? '9999'))).slice(0, 5);
  const urgent = soon.filter((t) => dueInfo(t)?.tone === 'bad').length;
  const [notesOpen, setNotesOpen] = useState(false);
  const [openKids, setOpenKids] = useState<Set<string>>(() => readOpen());
  const toggleKids = (id: string) => { const s2 = readOpen(); if (s2.has(id)) s2.delete(id); else s2.add(id); localStorage.setItem(OPEN_KEY, JSON.stringify([...s2].slice(-500))); setOpenKids(new Set(s2)); };
  // 2) Today's flow: Google events and today's tasks in one list, by time.
  const flow = [
    ...eventsOn(plan, now).map((e) => ({ kind: 'event' as const, key: `e${e.eventId}`, at: e.start, e })),
    ...tasks.map((t) => { const p = [t, ...kidsOf(t.id)].map((x) => placedBy.get(x.id)).filter((x): x is NonNullable<typeof x> => !!x).sort((x, y) => x.start.localeCompare(y.start))[0]; return { kind: 'task' as const, key: t.id, at: p ? toMin(p.start) : 24 * 60 + 1, t }; }),
  ].sort((x, y) => x.at - y.at);
  return (<>
    <div className="head"><div><h1 className="title">{JA['Today']}</h1><div className="subtitle">{dayLabel(now)}{tasks.length ? ` ・ ${tasks.length}件${total ? ` ${dur(total)}` : ''}` : ''}</div></div></div>

    {focus ? (
      <div className={`now-card ${focus.status === 'in_progress' ? 'running' : ''}`} aria-label="今やること">
        <div className="nc-label">{focus.status === 'in_progress' ? '作業中' : '次にやること'}{slotOf(focus.id) && <span> ・ {slotOf(focus.id)}</span>}</div>
        <div className="nc-title pri-line"><PriMark t={focus} />{focus.title}</div>
        <div className="nc-meta">{providerOf(focusParent ?? focus) !== 'manual' && <ProviderTile p={providerOf(focusParent ?? focus)} />}{focusParent ? `「${focusParent.title}」のサブタスク` : sourceLabel(focus)}{dueInfo(focus) && <> ・ <span className={`due ${dueInfo(focus)!.tone}`}>{dueInfo(focus)!.text}</span></>}</div>
        <div className="nc-actions">
          {focus.status !== 'in_progress' && <button className="btn primary" onClick={() => start(focus)}><Icon name="play" size={14} />開始</button>}
          <button className={`btn ${focus.status === 'in_progress' ? 'primary' : ''}`} onClick={() => completeAnimated(focus)}><Icon name="check" size={14} />完了</button>
          <button className="btn" onClick={() => a.edit(focus)}>詳細</button>
        </div>
      </div>
    ) : (
      <div className="now-card empty-card">
        <div className="nc-title">{inboxCount > 0 ? `受信箱に ${inboxCount}件 届いています` : later.length ? '今日やるタスクはまだありません' : 'やることはありません'}</div>
        <div className="nc-actions">
          {inboxCount > 0 ? <button className="btn primary" onClick={() => go('Inbox')}><Icon name="inbox" size={14} />振り分ける</button>
            : later.length > 0 ? <button className="btn primary" onClick={() => go('Tasks')}><Icon name="check" size={14} />Tasks から選ぶ</button> : null}
          <button className="btn" onClick={() => document.getElementById('add-task')?.focus()}><Icon name="plus" size={14} />タスクを追加</button>
        </div>
      </div>)}

    {(out.length > 0 || soon.length > 0) && (
      <div className={`notice ${out.length || urgent ? 'bad' : ''}`}>
        <button className="notice-head" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
          <Icon name={notesOpen ? 'chevronDown' : 'chevronRight'} size={14} />
          {[out.length ? `今日入らなかった ${out.length}件` : '', soon.length ? `期限が近い ${soon.length}件` : ''].filter(Boolean).join(' ・ ')}
        </button>
        {notesOpen && <div className="notice-body">
          {out.length > 0 && <><div className="nb-label">カレンダーに入らなかった({out[0].reason})</div>
            {out.map((u) => { const t = all.find((x) => x.id === u.taskId); return (<div className="row plain sub later-row" key={u.taskId}><ProviderTile p={t ? providerOf(t) : 'manual'} /><div className="grow"><div className="t">{u.title}</div></div>{t && <button className="btn sm ghost" onClick={() => a.today(t, false)}>今日から外す</button>}</div>); })}
            <div className="meta nb-note">作業時間の上限は 設定 › 一般 で変えられます。</div></>}
          {soon.length > 0 && <><div className="nb-label">期限が近いもの</div>
            {soon.map((t) => (<div className="row plain sub later-row" key={t.id} {...dragProps(t)}>
              <ProviderTile p={providerOf(t)} />
              <div className="grow opener" role="button" tabIndex={0} onClick={() => a.edit(t)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(t); }}><div className="t">{t.title}</div><div className="s"><span className={`due ${dueBrief(t)!.tone}`}>{dueBrief(t)!.text}</span></div></div>
              <button className="btn sm ghost" onClick={() => a.today(t, true)}><Icon name="plus" size={13} />今日やる</button>
            </div>))}
            <button className="link nb-more" onClick={() => go('Tasks')}>あとでやる {later.length}件をタスクで見る ›</button></>}
        </div>}
      </div>)}

    <div className="today-drop" {...dropToday}>
    <div className="section">今日の流れ<span className="aside">予定とタスクを時間順に</span></div>
    {flow.length === 0 ? <div className="empty">今日の予定もタスクもありません。</div> : (
      <div className="flow tl">
        {(() => {
          // Each item's span on the day (minutes). Tasks not on the calendar have none and go at the end.
          const span = (x: typeof flow[number]) => x.kind === 'event' ? { s: x.e.start, e: x.e.end } : (() => { const p = [x.t, ...kidsOf(x.t.id)].map((k) => placedBy.get(k.id)).filter((k): k is NonNullable<typeof k> => !!k).sort((m, n) => m.start.localeCompare(n.start)); return p.length ? { s: toMin(p[0].start), e: toMin(p[p.length - 1].end) } : null; })();
          const out: React.ReactNode[] = [];
          let prevEnd: number | null = null; let nowShown = false;
          const nowLine = () => <div className="tl-now" key="now"><span className="tl-now-time">{hm(nowMin)}</span><span className="tl-now-line" /></div>;
          for (const x of flow) {
            const sp = span(x);
            if (sp && !nowShown && sp.s > nowMin) { if (prevEnd !== null && prevEnd <= nowMin || prevEnd === null) { out.push(nowLine()); nowShown = true; } }
            if (sp && prevEnd !== null && sp.s - prevEnd >= 30) { const g = sp.s - prevEnd; out.push(<div className="tl-gap" key={`gap${x.key}`}><span className="tl-gap-txt">空き {g >= 60 ? `${Math.floor(g / 60)}時間${g % 60 ? `${g % 60}分` : ''}` : `${g}分`}</span></div>); }
            if (sp && !nowShown && sp.s <= nowMin && sp.e > nowMin) { /* in progress now: the now line goes inside this block's time */ }
            out.push(item(x, sp));
            if (sp) prevEnd = Math.max(prevEnd ?? 0, sp.e);
            if (sp && !nowShown && sp.s <= nowMin && sp.e > nowMin) { out.push(nowLine()); nowShown = true; }
          }
          if (!nowShown && prevEnd !== null && prevEnd <= nowMin) out.push(nowLine());
          return out;
          function item(x: typeof flow[number], sp: { s: number; e: number } | null) {
            const past = !!sp && sp.e <= nowMin;
            const timeCol = <div className="tl-time">{sp ? <><b>{hm(sp.s)}</b><span>{hm(sp.e)}</span></> : <span className="tl-none">時間未定</span>}</div>;
            if (x.kind === 'event') return (
              <div className={`tl-row tl-event ${past ? 'past' : ''}`} key={x.key}>
                {timeCol}<div className="tl-rail"><span className="tl-dot ev" /></div>
                <div className="tl-block ev"><img src={calendarIcon} alt="" width={16} height={16} /><div className="grow"><div className="t" title={x.e.title}>{shortTitle(x.e.title).text}</div><div className="s">予定 ・ {x.e.end - x.e.start}分</div></div></div>
              </div>);
            const t = x.t; const kids = kidsOf(t.id); const tm = rowTime(t, kids); const first = focus && (focus.id === t.id || focus.parent_id === t.id); const nxt = first ? focus : next && (next.id === t.id || next.parent_id === t.id) ? next : undefined;
          const ko = kids.filter((k) => k.status !== 'completed'); const n = kids.length; const unfolded = openKids.has(t.id); const d = dueBrief(t);
          const running = t.status === 'in_progress' || ko.some((k) => k.status === 'in_progress');
          return (<Fragment key={x.key}>
          <div className={`tl-row tl-task ${past ? 'past' : ''} ${first ? 'next' : ''}`} key={x.key}>
          {sp ? timeCol : <div className="tl-time"><span className={`tl-none ${tm.state}`} title={tm.state === 'out' ? '今日のカレンダーに入りきりませんでした' : ''}>{tm.state === 'out' ? '入らず' : '時間未定'}</span></div>}
          <div className="tl-rail"><span className={`tl-dot ${t.status === 'in_progress' ? 'run' : ''}`} /></div>
          <div className="tl-body">
          <div className={`row plain trow today-row tl-block ${first ? 'next' : ''} ${completing.has(t.id) ? 'completing' : ''}`} {...dragProps(t)}>
            <button className="check" aria-label={`${t.title} を完了`} onClick={() => completeAnimated(t)}><Icon name="check" size={13} /></button>
            <div className="grow opener" role="button" tabIndex={0} title={first ? '上の「今やること」に出ています' : sourceLabel(t)} onClick={() => a.edit(t)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(t); }}>
              <div className="t pri-line"><KindTile t={t} /><PriMark t={t} /><span className="oneline-plain" title={t.title}>{shortTitle(t.title, providerOf(t) === 'classroom').text}</span>{shortTitle(t.title, providerOf(t) === 'classroom').tag && <span className="ttag">{shortTitle(t.title, providerOf(t) === 'classroom').tag}</span>}{running && <span className="run-dot" title="作業中" />}</div>
            </div>
            {n > 0 && <button className={`sub-toggle chip-btn ${unfolded ? 'open' : ''}`} aria-expanded={unfolded} aria-label={`サブタスク ${n}件(完了 ${n - ko.length})`} onClick={() => toggleKids(t.id)}>{n - ko.length}/{n}<Icon name={unfolded ? 'chevronDown' : 'chevronRight'} size={12} /></button>}
            {d && <span className={`due ${d.tone}`} title={`期限 ${deadline(t)}`}>{d.text}</span>}
            <span className="row-acts">
              {nxt && nxt.status !== 'in_progress' && <button className="btn primary sm" title={nxt.id === t.id ? '' : `次のサブタスク「${nxt.title}」を開始`} onClick={() => start(nxt)}><Icon name="play" size={13} />開始</button>}
              <Menu label={`${t.title} のメニュー`} items={[...priItems(t, a), { label: '今日から外す', icon: 'undo', onClick: () => a.today(t, false) }, { label: '削除', icon: 'trash', danger: true, onClick: () => a.remove(t) }]} />
            </span>
          </div>
          {n > 0 && unfolded && <SubList parent={t} kids={ko} a={a} completing={completing} complete={completeAnimated} />}
          </div></div>
          </Fragment>);
          }
        })()}
      </div>)}
    </div>

    {aiItems.length > 0 && <div className="section"><Icon name="sparkle" size={16} />AIが担当している作業 <Demo /></div>}
    {aiItems.length === 0 ? null : (
      <div className="list">{aiItems.map((x) => x.k === 'job' ? (
        <div className="row clickable" key={x.j.id} onClick={() => openRun('job', x.j.id)}>
          {x.j.status === 'paused' ? <span className="dot" /> : <span className="spin" />}
          <div className="grow"><div className="t">デモ調査</div><div className="s">Mock Executor・{x.j.done}/{x.j.steps} 工程</div></div>
          <span className={`chip ${x.j.status === 'paused' ? '' : 'info'}`}><span className="bullet" />{x.j.status === 'paused' ? '一時停止' : '実行中'}</span>
        </div>) : (
        <div className="row" key={x.r.id}>
          <span className="check done" aria-hidden="true"><Icon name="check" size={13} /></span>
          <div className="grow"><div className="t">{x.r.task_title ?? '作業'}</div><div className="s">Mock Executor・成果物ができました</div></div>
          <button className="btn" onClick={() => openRun('run', x.r.id)}>成果物を確認<Icon name="arrowRight" size={14} /></button>
        </div>))}</div>)}

    <div className="composer">
      <form onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; const r = await act(api().createTask({ title: text.trim(), today: true }), '今日やるに追加しました', true); if (r.ok) setText(''); }}>
        <Icon name="plus" size={18} />
        <input id="add-task" aria-label="タスクを追加" placeholder="タスクを追加(⌘N)" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} />
        <button className="btn primary icon" type="submit" aria-label="追加"><Icon name="arrowUp" size={16} /></button>
      </form>
    </div>
  </>);
}

/* ---------------- Right pane: day timeline ---------------- */
/**
 * Time-axis zoom: pinch on the trackpad (Chromium sends it as ctrl+wheel) or ⌘+wheel; kept per view.
 * `fill`: at 100% the hours stretch to fill the space below (never smaller than `minHour`).
 */
function useTimeZoom(key: string, hoursCount: number, base: number, fill: boolean, minHour = 36) {
  // A callback ref: the pinch listener is attached whenever the element appears, even if it mounts later.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const ref = useMemo(() => Object.assign((n: HTMLDivElement | null) => { ref.current = n; setEl(n); }, { current: null as HTMLDivElement | null }), []);
  const [z, setZ] = useState(() => { const v = Number(localStorage.getItem(key)); return v > 0 ? v : 1; });
  const [avail, setAvail] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail(el.clientHeight)); ro.observe(el); setAvail(el.clientHeight);
    const on = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect(); const yIn = e.clientY - r.top; const y = yIn + el.scrollTop;
      setZ((z0) => {
        const z1 = Math.min(4, Math.max(0.5, z0 * Math.exp(-e.deltaY * 0.01)));
        localStorage.setItem(key, String(z1));
        requestAnimationFrame(() => { el.scrollTop = Math.max(0, y * (z1 / z0) - yIn); }); // keep the time under the fingers in place
        return z1;
      });
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', on); };
  }, [key, el]);
  const fit = fill && avail ? Math.max(minHour, (avail - 44) / Math.max(1, hoursCount)) : base;
  const hourPx = Math.round(fit * z * 10) / 10;
  return { ref, hourPx, zoom: z, reset: () => { setZ(1); localStorage.setItem(key, '1'); } };
}

/** Short blocks get a minimum height, so back-to-back ones would draw on top of each other: those are shown as one 「A ほかN件」 block. */
const MIN_BLOCK = 15;
function packBlocks<B extends { start: number; end: number; title: string; key: string; kind: string }>(bs: B[], px: (m: number) => number): (B & { all: B[] })[] {
  const out: (B & { all: B[] })[] = [];
  for (const b of [...bs].sort((x, y) => x.start - y.start)) {
    const last = out[out.length - 1];
    if (last && last.kind === b.kind && px(b.start) < px(last.start) + Math.max(px(last.end) - px(last.start), MIN_BLOCK) - 1) { last.all.push(b); last.end = Math.max(last.end, b.end); continue; }
    out.push({ ...b, all: [b] });
  }
  return out;
}
function DayPane({ plan, projects, caps, onEdit, onMove }: { plan: PlanView; projects?: Project[]; caps: EditCaps; onEdit: (e: EventEdit) => void; onMove: MoveFn }) {
  const { DAY_START: WORK_START, DAY_END: WORK_END, WORK_LIMIT, PROTECTED, hasBreak } = hoursOf(plan);
  // The view always shows the whole day; working hours (Settings › 一般) are left unshaded.
  const DAY_START = 0, DAY_END = 24 * 60;
  // ‹ › moves the day shown; 0 = today. Google events are kept from last week to the end of next week.
  const [off, setOff] = useState(0);
  const isTodayView = off === 0;
  const now = (() => { const d = new Date(); d.setDate(d.getDate() + off); return d; })();
  const d0 = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const hours = Array.from({ length: (DAY_END - DAY_START) / 60 + 1 }, (_, i) => DAY_START / 60 + i);
  const tz = useTimeZoom('yohalio.zoom.day', hours.length - 1, 48, true);
  const H = tz.hourPx;
  const px = (m: number) => ((m - DAY_START) / 60) * H;
  const blocks = [
    ...(hasBreak ? [{ ...PROTECTED, kind: 'protected', key: 'protected' }] : []),
    ...(isTodayView ? plan.placed.map((p) => ({ start: toMin(p.start), end: toMin(p.end), title: p.title, kind: p.fixed ? 'work timed' : 'work', key: p.taskId }))
      : (plan.scheduled ?? []).filter((x) => x.startAt >= d0 && x.startAt < d0 + 86_400_000).map((x) => ({ start: Math.round((x.startAt - d0) / 60000), end: Math.round((x.endAt - d0) / 60000), title: x.title, kind: 'work timed', key: x.taskId }))),
  ].filter((b) => b.end > DAY_START && b.start < DAY_END).map((b) => ({ ...b, start: Math.max(b.start, DAY_START), end: Math.min(b.end, DAY_END) }));
  const [nowMin, setNowMin] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  useEffect(() => { const t = setInterval(() => { const d = new Date(); setNowMin(d.getHours() * 60 + d.getMinutes()); }, 20_000); return () => clearInterval(t); }, []);
  const packed = packBlocks(blocks, px);
  const days = [now];
  const cal = useCalDrag({ days, dayStart: DAY_START, dayEnd: DAY_END, pxPerHour: H, canCreate: !!caps?.create, canPatch: !!caps?.patch,
    onCreate: (s, e) => onEdit({ mode: 'new', startAt: s, endAt: e }), onOpen: (id) => onEdit({ mode: 'edit', eventId: id }), onChange: onMove });
  const evs = eventsOn(plan, now).filter((e) => e.end > DAY_START && e.start < DAY_END && !cal.hidden(e.eventId));
  const work = plan.placed.reduce((s, p) => s + toMin(p.end) - toMin(p.start), 0);
  // Free time = working hours minus break, planned work and Google Calendar events (overlaps counted once).
  const busy = (() => { const sp = [...(hasBreak ? [PROTECTED] : []), ...plan.placed.map((p) => ({ start: toMin(p.start), end: toMin(p.end) })), ...todayEvents(plan)].map((x) => [Math.max(x.start, WORK_START), Math.min(x.end, WORK_END)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    let t = 0, cur = -1; for (const [a, b] of sp) { if (b <= cur) continue; t += b - Math.max(a, cur); cur = b; } return t; })();
  const free = WORK_END - WORK_START - busy;
  // From now on: what is already over is not free any more.
  const freeLeft = (() => { let n = 0; const sp = [...(hasBreak ? [PROTECTED] : []), ...plan.placed.map((p) => ({ start: toMin(p.start), end: toMin(p.end) })), ...todayEvents(plan)]; for (let m = Math.max(WORK_START, nowMin); m < WORK_END; m++) if (!sp.some((b) => m >= b.start && m < b.end)) n++; return n; })();
  // When zoomed in, open at the current time.
  useEffect(() => { const el = tz.ref.current; if (el && el.scrollHeight > el.clientHeight + 4) el.scrollTop = Math.max(0, px(isTodayView && nowMin >= WORK_START - 60 ? nowMin : WORK_START) - el.clientHeight / 3); }, [tz.hourPx > 0, off]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<div className="daypane">
    <div className="rp-head"><h2 className="title" style={{ fontSize: 24 }}>カレンダー</h2>{Math.abs(tz.zoom - 1) > 0.01 && <button className="btn sm ghost" title="ピンチで拡大・縮小できます" onClick={tz.reset}>{Math.round(tz.zoom * 100)}% ・ 元に戻す</button>}</div>
    <div className="day-nav">
      <button className="btn sm ghost" aria-label="前の日" title="前の日" disabled={off <= -7} onClick={() => setOff((o) => o - 1)}>‹</button>
      <span className="subtitle" aria-live="polite">{dayLabel(now)}{!isTodayView && <em> ・ {off < 0 ? `${-off}日前` : `${off}日後`}</em>}</span>
      <button className="btn sm ghost" aria-label="次の日" title="次の日" disabled={off >= 13} onClick={() => setOff((o) => o + 1)}>›</button>
      {!isTodayView && <button className="btn sm ghost" onClick={() => setOff(0)}>今日</button>}
    </div>
    <div className="tl-scroll" ref={tz.ref} title="ピンチで時間軸を拡大・縮小">
    <div className={`timeline ${caps?.create ? 'creatable' : ''} ${H < 40 ? 'tight' : ''}`} style={{ height: (hours.length - 1) * H }} {...cal.colProps(0)}>
      {hours.map((h) => <div className="hour" key={h} style={{ height: h === hours[hours.length - 1] ? 0 : H }}>{!(isTodayView && Math.abs(h * 60 - nowMin) * (H / 60) < 16) && <span>{h}:00</span>}</div>)}
      <div className="offhours" style={{ top: 0, height: px(WORK_START) }} aria-hidden="true" /><div className="offhours" style={{ top: px(WORK_END), height: px(DAY_END) - px(WORK_END) }} aria-hidden="true" />
      {packed.map((b) => (
        <div key={b.key} className={`tblock ${b.kind} ${b.end - b.start < 45 ? 'short' : ''} ${px(b.end) - px(b.start) < 24 ? 'tiny' : ''}`} style={{ top: px(b.start) + 1, height: Math.max(px(b.end) - px(b.start) - 2, 15) }} title={b.all.map((x) => `${x.title} ${hm(x.start)} – ${hm(x.end)}`).join('\n')}>
          <b>{b.all.length > 1 ? `${b.title} ほか${b.all.length - 1}件` : b.title}</b><small>{hm(b.start)} – {hm(b.end)}</small>
        </div>))}
      {evs.map((e) => { const s = Math.max(e.start, DAY_START), en = Math.min(e.end, DAY_END); return (
        <div key={e.eventId} className={`tblock fixed ${en - s < 45 ? 'short' : ''} ${px(en) - px(s) < 24 ? 'tiny' : ''} ${caps?.patch ? 'editable' : ''}`} style={{ top: px(s) + 1, height: Math.max(px(en) - px(s) - 2, 15) }} title={`${e.title} ${hm(s)} – ${hm(en)}`} {...cal.eventProps(e, 0)}>
          <b>{e.title}</b><small>{hm(s)} – {hm(en)}</small>{caps?.patch && <i {...cal.resizeProps(e, 0)} />}
        </div>); })}
      <Ghost cal={cal} day={0} px={px} gap={1} />
      {isTodayView && <div className="past" style={{ top: 0, height: px(nowMin) }} aria-hidden="true" />}
      {isTodayView && nowMin >= DAY_START && nowMin <= DAY_END && <div className="now-line" style={{ top: px(nowMin) }} aria-label={`現在 ${hm(nowMin)}`}><span>{hm(nowMin)}</span></div>}
    </div>
    </div>
    {projects ? (
      <div className="card pad">
        <div style={{ fontWeight: 600, marginBottom: 12 }}>プロジェクトの残り作業</div>
        {projects.length === 0 && <div className="meta">プロジェクトはまだありません。</div>}
        {projects.map((p) => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '4px 0' }}>
            <span className="swatch" style={{ background: p.color ?? '#4B5563' }} /><span style={{ flex: 1 }}>{p.name}</span><span className="meta">{dur(p.remainingMinutes)}</span>
          </div>))}
      </div>
    ) : !isTodayView ? null : (
      <div className="card pad">
        <div style={{ fontWeight: 600 }}>今日の作業量</div>
        <div className="bar" style={{ margin: '12px 0 8px' }}><i style={{ width: `${Math.min(100, (work / WORK_LIMIT) * 100)}%` }} /></div>
        <div className="meta">{dur(work)} / 上限 {dur(WORK_LIMIT)}</div>
        <div className="banner" style={{ marginTop: 12, padding: '10px 12px' }}><Icon name="clock" size={16} /><span style={{ fontSize: 13, fontWeight: 500 }}>{nowMin >= WORK_END ? '今日の作業時間は終わりました' : `このあと空いている時間 ${dur(Math.min(Math.max(0, free), freeLeft))}`}</span></div>
      </div>)}
  </div>);
}

/** The block under the pointer while creating / moving / resizing, and while the change is being saved. */
function Ghost({ cal, day, px, gap }: { cal: ReturnType<typeof useCalDrag>; day: number; px: (m: number) => number; gap: number }) {
  const g = cal.drag && cal.drag.moved && cal.drag.kind === 'create' ? cal.drag : cal.floating;
  if (!g || g.day !== day) return null;
  return (<div className={`tblock fixed ghost ${g.kind === 'create' ? 'new' : ''} ${cal.drag ? '' : 'saving'}`} style={{ top: px(g.start) + gap, height: Math.max(px(g.end) - px(g.start) - gap * 2, 18) }}>
    <b>{g.title || '(新しい予定)'}</b><small>{hm(g.start)} – {hm(g.end)}</small></div>);
}

/* ---------------- Tasks (all tasks) ---------------- */
/** Due text for a list: no "(推定)" (that stays in the tooltip). */
const dueBrief = (t: TaskRow) => { const d = dueInfo(t); return d ? { ...d, text: d.text.replace('(推定)', '') } : null; };
/** A slim subtask list for Tasks: check, title, due. Everything else is in the detail. */
function SubList({ parent, kids, a, completing, complete }: { parent: TaskRow; kids: TaskRow[]; a: TaskActs; completing: Set<string>; complete: (t: TaskRow) => void }) {
  return (<div className="subtasks slim">
    {[...kids].sort((x, y) => priOf(y) - priOf(x)).map((k) => { const pd = dueBrief(parent); const d0 = dueBrief(k); const d = d0 && pd && d0.text === pd.text ? null : d0; return (
      <div className={`row plain sub ${completing.has(k.id) ? 'completing' : ''}`} key={k.id} {...dragProps(k)}>
        <button className={`check ${k.status === 'completed' ? 'done' : ''}`} aria-label={`${k.title} を完了`} disabled={k.status === 'completed'} onClick={() => complete(k)}><Icon name="check" size={12} /></button>
        <div className="grow opener" role="button" tabIndex={0} onClick={() => a.edit(k)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(k); }}><div className="t pri-line"><PriMark t={k} /><span className="oneline-plain">{k.title}</span>{k.status === 'in_progress' && <span className="run-dot" title="作業中" />}</div></div>
        {d && <span className={`due ${d.tone}`} title={`期限 ${deadline(k)}`}>{d.text}</span>}
        <span className="row-acts"><Menu label={`${k.title} のメニュー`} items={[...priItems(k, a), { label: '入れ子を外す', icon: 'arrowLeft', onClick: () => a.nest(k, null) }, { label: '削除', icon: 'trash', danger: true, onClick: () => a.remove(k) }]} /></span>
      </div>); })}
    {!kids.length && <div className="sub-empty">サブタスクはありません</div>}
    {parent.prep_status === 'running' && <div className="prep"><span className="spin" />下調べ中…</div>}
  </div>);
}

/**
 * Tasks: one list in sections (今日 / 期限が近い / 今週 / それ以降 / 期限なし, 完了 folded at the bottom).
 * Each row shows only the title and the due date; actions appear on hover; drag a row between sections to put it on 今日 or take it off.
 */
/** What kind of task it is (AI-judged), shown as a small tile in the project's color. */
const KIND: Record<string, { icon: string; l: string }> = { work: { icon: 'doc', l: '課題・仕事' }, errand: { icon: 'check', l: '用事' }, life: { icon: 'user', l: '生活' } };
function KindTile({ t }: { t: TaskRow }) {
  const k = KIND[t.weight ?? ''] ?? { icon: 'doc', l: '種類未判定' };
  const c = t.project_color;
  const pv = PROVIDERS[providerOf(t)];
  // Tasks from an app show that app's icon; one's own tasks show their kind in the project's color.
  if (pv?.img) return <span className="ktile ktile-app" title={`${pv.name}${t.project_name ? `・${t.project_name}` : ''}`}><img src={pv.img} alt={pv.name} width={20} height={20} draggable={false} /></span>;
  return <span className="ktile" style={c ? { color: c, background: `color-mix(in srgb, ${c} 14%, transparent)` } : undefined} title={`${k.l}${t.project_name ? `・${t.project_name}` : ''}`}><Icon name={k.icon} size={14} /></span>;
}
/** How urgent the due date is: drives the colored strip on the left of a row or card. */
const urgency = (t: TaskRow) => { const d = dueInfo(t); if (!d) return ''; if (d.tone === 'bad') return 'u-bad'; if (/^今日/.test(d.text)) return 'u-today'; if (d.tone === 'warn' || /^あと[1-3]日/.test(d.text)) return 'u-soon'; return ''; };
const priClass = (t: TaskRow) => { const l = priLabel(priOf(t)); return l === '高' ? 'p-hi' : l === '低' ? 'p-lo' : ''; };
/** Subtask progress as a small ring. */
function Ring({ done, n }: { done: number; n: number }) {
  const r = 9, c = 2 * Math.PI * r, f = n ? done / n : 0;
  return <svg className="ring" width="24" height="24" viewBox="0 0 24 24" aria-label={`サブタスク ${done}/${n}`}><circle cx="12" cy="12" r={r} className="ring-bg" />{f > 0 && <circle cx="12" cy="12" r={r} className="ring-fg" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 12 12)" />}</svg>;
}

function TasksScreen({ tasks, projects, a, act }: { tasks: TaskRow[]; projects: Project[]; a: TaskActs; act: Act }) {
  const [judging, setJudging] = useState(false);
  const aiJudge = async () => { setJudging(true); const r = await act(api().aiPrioritize()); setJudging(false); if (r.ok) void act(Promise.resolve(r), r.data.judged ? `AIが${r.data.judged}件の優先度を判定しました${r.data.skipped ? `(${r.data.skipped}件は判定できず、ルールのままです)` : ''}` : '判定するタスクがありません(自分で優先度を決めたものは判定しません)'); };
  const [finding, setFinding] = useState(false);
  const [proj, setProj] = useState('');
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [restAll, setRestAll] = useState(false);
  const [board, setBoard] = useState(() => localStorage.getItem('tasks.view') === 'board');
  const setView = (b: boolean) => { setBoard(b); localStorage.setItem('tasks.view', b ? 'board' : 'list'); };
  const [shut, setShut] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('tasks.closed') ?? '[]')); } catch { return new Set(); } });
  const flip = (k: string) => setShut((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); localStorage.setItem('tasks.closed', JSON.stringify([...n])); return n; });
  const [completing, setCompleting] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<string | null>(null); // the task getting a new subtask
  const [subText, setSubText] = useState('');
  const [openKids, setOpenKids] = useState<Set<string>>(() => readOpen());
  const toggleKids = (id: string) => { const s = readOpen(); if (s.has(id)) s.delete(id); else s.add(id); localStorage.setItem(OPEN_KEY, JSON.stringify([...s].slice(-500))); setOpenKids(new Set(s)); };
  const complete = (t: TaskRow) => { setCompleting((c) => new Set(c).add(t.id)); setTimeout(async () => { await a.complete(t); setCompleting((c) => { const n = new Set(c); n.delete(t.id); return n; }); }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400); };
  const live = tasks.filter((t) => t.status !== 'cancelled' && t.status !== 'detected' && t.status !== 'triaged');
  const kidsOf = (id: string, done: boolean) => live.filter((x) => x.parent_id === id && (x.status === 'completed') === done).sort((x, y) => (x.due_at ?? 9e15) - (y.due_at ?? 9e15));
  const top = live.filter((t) => !t.parent_id || !live.some((p) => p.id === t.parent_id));
  const todayish = (t: TaskRow) => isToday(t) || kidsOf(t.id, false).some(isToday);
  const dueAt = (t: TaskRow) => t.due_at ?? (t.due_date ? Date.parse(t.due_date) : 9e15);
  const soonish = (t: TaskRow) => { const d = dueInfo(t); return !!d && (d.tone === 'bad' || d.tone === 'warn' || /^あと[1-3]日/.test(d.text)); };
  const ql = q.trim().toLowerCase();
  const match = (t: TaskRow) => (!proj || (proj === '-' ? !t.project_id : t.project_id === proj)) && (!ql || t.title.toLowerCase().includes(ql) || kidsOf(t.id, false).some((k) => k.title.toLowerCase().includes(ql)));
  const order = (x: TaskRow, y: TaskRow) => priOf(y) - priOf(x) || dueAt(x) - dueAt(y);
  const open = top.filter((t) => t.status !== 'completed' && match(t));
  const done = top.filter((t) => t.status === 'completed' && match(t));
  // When is it? A due date, else a set time, else a day picked to do it.
  const whenOf = (t: TaskRow) => t.due_at ?? (t.due_date ? Date.parse(`${t.due_date}T23:59:00`) : null) ?? t.scheduled_at ?? (t.plan_on ? Date.parse(`${t.plan_on}T00:00:00`) : null);
  const weekEnd = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 8); return d.getTime(); })();
  const thisWeek = (t: TaskRow) => { const w = whenOf(t); return w !== null && w < weekEnd; };
  const byWhen = (x: TaskRow, y: TaskRow) => (whenOf(x) ?? 9e15) - (whenOf(y) ?? 9e15) || priOf(y) - priOf(x);
  const rest0 = open.filter((t) => !todayish(t) && !soonish(t));
  const sections: { key: 'today' | 'soon' | 'week' | 'later' | 'nodue'; label: string; hint: string; items: TaskRow[] }[] = [
    { key: 'today', label: '今日', hint: 'ここに入れたものが今日のカレンダーに入ります', items: open.filter(todayish).sort(order) },
    { key: 'soon', label: '期限が近い', hint: '3日以内', items: open.filter((t) => !todayish(t) && soonish(t)).sort(order) },
    { key: 'week', label: '今週', hint: '1週間以内', items: rest0.filter(thisWeek).sort(byWhen) },
    { key: 'later', label: 'それ以降', hint: '', items: rest0.filter((t) => !thisWeek(t) && whenOf(t) !== null).sort(byWhen) },
    { key: 'nodue', label: '期限なし', hint: '期限も日時も決まっていないもの', items: rest0.filter((t) => whenOf(t) === null).sort(order) },
  ];
  const all = [...sections.flatMap((x) => x.items)];
  const byId = (id: string) => live.find((t) => t.id === id);
  /** Drop a row on a section: 今日 puts it on today, the others take it off. */
  const drop = (key: 'today' | 'soon' | 'week' | 'later' | 'nodue') => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.currentTarget.classList.add('drop-over'); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.classList.remove('drop-over'); },
    onDrop: (e: React.DragEvent) => { e.currentTarget.classList.remove('drop-over'); const t = byId(e.dataTransfer.getData(DRAG)); if (!t) return; e.preventDefault(); const on = key === 'today'; if (isToday(t) !== on) void a.today(t, on); },
  });
  const row = (t: TaskRow) => {
    const ko = kidsOf(t.id, false), kd = kidsOf(t.id, true); const n = ko.length + kd.length; const unfolded = openKids.has(t.id);
    const i = all.indexOf(t); const above = i > 0 ? all[i - 1] : undefined; // 「上のタスクの下に入れる」 like Tab in an outliner
    const d = dueBrief(t);
    return (<Fragment key={t.id}>
      <div className={`row plain trow ${urgency(t)} ${priClass(t)} ${completing.has(t.id) ? 'completing' : ''}`} {...dragProps(t)}>
        <button className={`check ${t.status === 'completed' ? 'done' : ''}`} aria-label={`${t.title} を完了`} disabled={t.status === 'completed'} onClick={() => complete(t)}><Icon name="check" size={13} /></button>
        <div className="grow opener" role="button" tabIndex={0} title="クリックで詳細" onClick={() => a.edit(t)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(t); }}>
          <div className="t pri-line" title={t.title}><KindTile t={t} /><PriMark t={t} /><span className="oneline-plain">{shortTitle(t.title, providerOf(t) === 'classroom').text}</span>{shortTitle(t.title, providerOf(t) === 'classroom').tag && <span className="ttag">{shortTitle(t.title, providerOf(t) === 'classroom').tag}</span>}{(t.status === 'in_progress' || ko.some((k) => k.status === 'in_progress')) && <span className="run-dot" title="作業中" />}</div>
        </div>
        <span className="tcol-sub">{n > 0 && <button className={`sub-toggle chip-btn ${unfolded ? 'open' : ''}`} aria-expanded={unfolded} aria-label={`サブタスク ${n}件(完了 ${kd.length})`} onClick={() => toggleKids(t.id)}>{kd.length}/{n}<Icon name={unfolded ? 'chevronDown' : 'chevronRight'} size={12} /></button>}</span>
        <span className="tcol-due">{d ? <span className={`due ${d.tone}`} title={`期限 ${deadline(t)}`}>{d.text}</span> : whenLabel(t) ? <span className="due when" title="予定の日時">{whenLabel(t)}</span> : null}</span>
        <span className="row-acts">
          {t.status !== 'completed' && (isToday(t) ? <button className="btn ghost sm" onClick={() => a.today(t, false)} title="今日から外す">今日から外す</button> : <button className="btn sm" onClick={() => a.today(t, true)}>今日やる</button>)}
          <Menu label={`${t.title} のメニュー`} items={[...priItems(t, a),
            ...(t.status !== 'completed' ? [{ label: 'サブタスクを追加', icon: 'plus', onClick: () => { setAdding(t.id); setSubText(''); if (!openKids.has(t.id)) toggleKids(t.id); } }] : []),
            ...(above && !n ? [{ label: `「${above.title.slice(0, 16)}」の下に入れる`, icon: 'arrowRight', onClick: () => a.nest(t, above) }] : []),
            { label: '削除', icon: 'trash', danger: true, onClick: () => a.remove(t) }]} />
        </span>
      </div>
      {n > 0 && <div className={`subtasks-wrap ${unfolded ? '' : 'folded'}`}>{unfolded && <SubList parent={t} kids={t.status === 'completed' ? kd : ko} a={a} completing={completing} complete={complete} />}</div>}
      {adding === t.id && <form className="sub-add" onSubmit={(e) => { e.preventDefault(); const v = subText.trim(); if (v) { void a.addSub(t, v); setSubText(''); } }}>
        <input className="text" autoFocus aria-label={`${t.title} のサブタスク`} placeholder="サブタスク名を入れて Enter(続けて追加できます)" value={subText} maxLength={200} onChange={(e) => setSubText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAdding(null); }} onBlur={() => { if (!subText.trim()) setAdding(null); }} />
      </form>}
    </Fragment>);
  };
  const card = (t: TaskRow) => {
    const ko = kidsOf(t.id, false), kd = kidsOf(t.id, true); const n = ko.length + kd.length; const d = dueBrief(t); const w = whenLabel(t);
    return (
      <div key={t.id} className={`tcard ${urgency(t)} ${priClass(t)} ${completing.has(t.id) ? 'completing' : ''}`} {...dragProps(t)}>
        <div className="tcard-top"><KindTile t={t} /><PriMark t={t} />{(t.status === 'in_progress' || ko.some((k) => k.status === 'in_progress')) && <span className="run-dot" title="作業中" />}
          <span className="grow" />{n > 0 && <span className="tcard-ring" title={`サブタスク ${kd.length}/${n}`}><Ring done={kd.length} n={n} />{kd.length}/{n}</span>}</div>
        <div className="tcard-title opener" role="button" tabIndex={0} title="クリックで詳細" onClick={() => a.edit(t)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(t); }}><span className="t" title={t.title}>{shortTitle(t.title, providerOf(t) === 'classroom').text}</span></div>
        <div className="tcard-foot">
          {w && <span className="tcard-when"><Icon name="clock" size={12} />{w}</span>}
          {t.estimated_minutes ? <span>{t.estimated_minutes}分</span> : null}
          {d && <span className={`due ${d.tone}`} title={`期限 ${deadline(t)}`}>{d.text}</span>}
          <span className="grow" />
          <button className={`check ${t.status === 'completed' ? 'done' : ''}`} aria-label={`${t.title} を完了`} disabled={t.status === 'completed'} onClick={() => complete(t)}><Icon name="check" size={13} /></button>
        </div>
        <span className="tcard-acts">{isToday(t) ? <button className="btn ghost sm" onClick={() => a.today(t, false)}>今日から外す</button> : <button className="btn sm" onClick={() => a.today(t, true)}>今日やる</button>}</span>
      </div>);
  };
  return (<>
    <div className="head"><div><h1 className="title">{JA['Tasks']}</h1></div>
      <div className="head-acts">
        <div className="seg" role="group" aria-label="表示"><button className={board ? '' : 'on'} aria-pressed={!board} onClick={() => setView(false)}>リスト</button><button className={board ? 'on' : ''} aria-pressed={board} onClick={() => setView(true)}>ボード</button></div>
        <button className={`btn ghost icon-btn ${finding || q || proj ? 'on' : ''}`} aria-label="絞り込み・検索" aria-expanded={finding} onClick={() => setFinding(!finding)}><Icon name="search" size={16} /></button>
        <button className="btn ghost" disabled={judging} onClick={() => void aiJudge()} title="期限・本文の内容から、AI(Codex)が高・中・低を決めます。自分で決めた優先度は変えません">{judging ? <><span className="spin" />判定中…</> : <><Icon name="sparkle" size={14} />AIで優先度</>}</button>
      </div></div>
    {finding && <div className="tasks-find">
      <input className="text" autoFocus aria-label="タスクを検索" placeholder="タスクを検索" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); setFinding(false); } }} />
      <select className="text" aria-label="プロジェクトで絞り込む" value={proj} onChange={(e) => setProj(e.target.value)}><option value="">全プロジェクト</option><option value="-">プロジェクトなし</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </div>}
    {!open.length && !done.length ? <div className="empty">{q || proj ? '条件に合うタスクはありません。' : 'タスクはありません。Inboxで「タスクに追加」するか、Todayから追加できます。'}</div> : (<>
      {board ? <div className="tboard">{sections.map((sec) => (
        <section key={sec.key} className={`bcol bcol-${sec.key}`} aria-label={sec.label} {...drop(sec.key)}>
          <h2 className="tsec-h" title={sec.hint || undefined}>{sec.label}<span className="n">{sec.items.length}</span></h2>
          <div className="bcol-body">{sec.items.length ? sec.items.slice(0, 200).map(card) : <div className="tsec-empty">{sec.key === 'today' ? 'ここにドラッグすると今日やるに入ります' : 'なし'}</div>}</div>
        </section>))}</div> : sections.map((sec) => (sec.items.length || sec.key === 'today') ? (
        <section key={sec.key} className={`tsec tsec-${sec.key}`} aria-label={sec.label} {...drop(sec.key)}>
          <h2 className="tsec-h"><button className="as-btn sec-toggle" aria-expanded={!shut.has(sec.key)} title={sec.hint || undefined} onClick={() => flip(sec.key)}><Icon name={shut.has(sec.key) ? 'chevronRight' : 'chevronDown'} size={14} />{sec.label}<span className="n">{sec.items.length}</span></button></h2>
          {shut.has(sec.key) ? null : sec.key === 'today' && sec.items.length ? <div className="tcards">{sec.items.map(card)}</div> : sec.items.length ? sec.items.slice(0, (sec.key === 'later' || sec.key === 'nodue') && !restAll ? REST_SHOWN : 300).map(row) : <div className="tsec-empty">ここにタスクをドラッグすると今日やるに入ります</div>}
          {(sec.key === 'later' || sec.key === 'nodue') && !restAll && !shut.has(sec.key) && sec.items.length > REST_SHOWN && <button className="tsec-h as-btn hist-toggle" onClick={() => setRestAll(true)}><Icon name="chevronRight" size={14} />ほか {sec.items.length - REST_SHOWN}件</button>}
        </section>) : null)}
      {done.length > 0 && <section className="tsec tsec-done" aria-label="完了">
        <button className="tsec-h as-btn" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><Icon name={showDone ? 'chevronDown' : 'chevronRight'} size={14} />完了<span className="n">{done.length}</span></button>
        {showDone && done.slice(0, 200).map(row)}
      </section>}
    </>)}
  </>);
}

const REST_SHOWN = 8;

/* ---------------- Inbox ---------------- */
/** Where an item came from: official Google product icons, unaltered (see assets/providers/SOURCES.md). */
const PROVIDERS: Record<string, { name: string; icon: string; fg: string; bg: string; img?: string }> = {
  gmail: { name: 'Gmail', icon: 'mail', fg: '#C5221F', bg: '#FCE8E6', img: gmailIcon },
  classroom: { name: 'Google Classroom', icon: 'school', fg: '#137333', bg: '#E6F4EA', img: classroomIcon },
  slack: { name: 'Slack', icon: 'message', fg: '#111111', bg: 'var(--hover)', img: slackIcon },
  manual: { name: '手入力', icon: 'edit', fg: 'var(--secondary)', bg: 'var(--hover)' },
};
const providerOf = (x: { created_by?: string; provider?: string | null; integrationId?: string }) =>
  x.created_by === 'classroom_sync' ? 'classroom' : (x.provider ?? x.integrationId) === 'int_gmail_gas' ? 'gmail' : (x.provider ?? x.integrationId) === 'int_slack' ? 'slack' : 'manual';
/** Where a task came from, in words: 「Google Classroom の課題」 etc. */
const sourceLabel = (t: TaskRow) => { const p = providerOf(t); const kind = p === 'classroom' ? 'Google Classroom の課題' : p === 'gmail' ? 'Gmail の依頼' : p === 'slack' ? 'Slack の依頼' : null; return [t.project_name, kind].filter(Boolean).join('・') || '自分のタスク'; };
function ProviderTile({ p }: { p: string }) {
  const v = PROVIDERS[p] ?? PROVIDERS.manual;
  if (v.img) return <div className="tile provider img" title={v.name}><img src={v.img} alt={v.name} width={36} height={36} draggable={false} /></div>;
  return <div className="tile provider" style={{ color: v.fg, background: v.bg }} title={v.name} aria-label={v.name}><Icon name={v.icon} /></div>;
}
/**
 * Swipe triage, like catching up in Slack: one request at a time; drag right / → to add it as a task,
 * left / ← to leave it out, ↓ / Space to decide later. ⌘Z undoes the last one.
 */
function SwipeTriage({ candidates, act, onClose }: { candidates: TaskRow[]; act: Act; onClose: () => void }) {
  const [queue] = useState(() => candidates.map((c) => c.id)); // fixed order for this session
  const [i, setI] = useState(0);
  const [dx, setDx] = useState(0);
  const [fly, setFly] = useState<'in' | 'out' | null>(null);
  const [tally, setTally] = useState({ add: 0, skip: 0, later: 0 });
  const [hist, setHist] = useState<('add' | 'skip' | 'later')[]>([]);
  const start = useRef<number | null>(null);
  const dxRef = useRef(0); // the release reads the distance from here, not from a render that may not have happened yet
  const busy = useRef(false);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  // Skip any that were handled elsewhere meanwhile.
  let k = i; while (k < queue.length && !byId.has(queue[k]) && !hist[k]) k++;
  const t = k < queue.length ? byId.get(queue[k]) : undefined;
  const left = queue.slice(k).filter((id) => byId.has(id)).length;
  const decide = async (d: 'add' | 'skip' | 'later') => {
    if (!t || busy.current) return; busy.current = true;
    setFly(d === 'add' ? 'in' : d === 'skip' ? 'out' : null); setDx(d === 'add' ? 600 : d === 'skip' ? -600 : 0);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    await new Promise((r) => setTimeout(r, reduce ? 0 : 180));
    if (d === 'add') await act(api().accept({ taskId: t.id, expectedVersion: t.version }));
    if (d === 'skip') await act(api().decline({ taskId: t.id, expectedVersion: t.version }));
    setTally((x) => ({ ...x, [d]: x[d] + 1 })); setHist((h) => { const n = [...h]; n[k] = d; return n; });
    setI(k + 1); setDx(0); setFly(null); busy.current = false;
  };
  const undo = async () => {
    const j = hist.length - 1; const d = hist[j]; if (d === undefined || busy.current) return;
    if (d !== 'later') await act(api().undo(), '元に戻しました');
    setTally((x) => ({ ...x, [d]: x[d] - 1 })); setHist((h) => h.slice(0, j)); setI(j);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); void decide('add'); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); void decide('skip'); }
      else if (e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); void decide('later'); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); void undo(); }
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
  });
  const TH = 110;
  const hint = dx > 30 ? 'add' : dx < -30 ? 'skip' : null;
  return (<div className="triage" role="dialog" aria-label="依頼を仕分ける">
    <div className="tr-head">
      <button className="btn ghost sm" onClick={onClose}><Icon name="close" size={14} />終わる</button>
      <div className="tr-count">{t ? `残り ${left}件` : '仕分けが終わりました'}</div>
      <button className="btn ghost sm" disabled={!hist.length} onClick={() => void undo()} title="⌘Z"><Icon name="undo" size={14} />戻す</button>
    </div>
    <div className="tr-bar"><i style={{ width: `${queue.length ? (Math.min(k, queue.length) / queue.length) * 100 : 100}%` }} /></div>
    {t ? (<div className="tr-stage">
      <div className={`tr-card ${fly ? 'fly' : ''} ${start.current === null ? 'settle' : ''}`} key={t.id}
        style={{ transform: `translateX(${dx}px) rotate(${dx / 30}deg)`, opacity: fly ? 0 : 1 }}
        onPointerDown={(e) => { if ((e.target as Element).closest('button,a')) return; e.preventDefault(); window.getSelection()?.removeAllRanges(); start.current = e.clientX; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (start.current !== null && (e.buttons & 1)) { dxRef.current = e.clientX - start.current; setDx(dxRef.current); } }}
        onPointerUp={() => { const d = dxRef.current; dxRef.current = 0; start.current = null; if (d > TH) void decide('add'); else if (d < -TH) void decide('skip'); else setDx(0); }}
        onPointerCancel={() => { start.current = null; dxRef.current = 0; setDx(0); }}>
        <div className={`tr-stamp add ${hint === 'add' ? 'on' : ''}`} style={{ opacity: Math.min(1, Math.max(0, dx / TH)) }}>タスクに追加</div>
        <div className={`tr-stamp skip ${hint === 'skip' ? 'on' : ''}`} style={{ opacity: Math.min(1, Math.max(0, -dx / TH)) }}>入れない</div>
        <div className="tr-src">{providerOf(t) !== 'manual' && <ProviderTile p={providerOf(t)} />}<span>{providerOf(t) === 'manual' ? '手入力の依頼' : sourceLabel(t)}</span>{t.source_url && <button className="link" onClick={() => void act(api().openSource({ taskId: t.id }))}>{PROVIDERS[providerOf(t)].name}で開く</button>}</div>
        <div className="tr-title">{t.title}</div>
        <div className="tr-meta">{whenLabel(t) ? `${whenLabel(t)} ・ ` : ''}期限 {deadline(t) ?? '未定'}</div>
        {t.source_text && <div className="tr-body">{t.source_text}</div>}
      </div>
    </div>) : (<div className="tr-done">
      <Icon name="check" size={28} />
      <div className="tr-title">すべて仕分けました</div>
      <div className="tr-meta">タスクに追加 {tally.add}件 ・ 入れない {tally.skip}件{tally.later ? ` ・ あとで ${tally.later}件` : ''}</div>
      <div className="meta">追加したものは、「今日」で「今日やる」を選ぶまで予定には入りません。</div>
      <button className="btn primary" style={{ marginTop: 16 }} onClick={onClose}>受信箱に戻る</button>
    </div>)}
    {t && <div className="tr-acts">
      <button className="tr-btn skip" onClick={() => void decide('skip')} aria-label="入れない(←)"><Icon name="close" size={20} /><span>入れない</span><kbd>←</kbd></button>
      <button className="tr-btn later" onClick={() => void decide('later')} aria-label="あとで(↓)"><Icon name="clock" size={18} /><span>あとで</span><kbd>↓</kbd></button>
      <button className="tr-btn add" onClick={() => void decide('add')} aria-label="タスクに追加(→)"><Icon name="check" size={20} /><span>タスクに追加</span><kbd>→</kbd></button>
    </div>}
  </div>);
}

function Inbox({ inbox, candidates: all, tasks, act }: { inbox: InboxItem[]; candidates: TaskRow[]; tasks: TaskRow[]; act: Act }) {
  const [hist, setHist] = useState(false);
  // What the AI left is split: what needs a decision, and (folded) what is probably not needed.
  const [notOpen, setNotOpen] = useState(false);
  const lean = new Map(all.map((t) => [t.id, leaning(t)]));
  const decideList = all.filter((t) => lean.get(t.id)!.group === 'decide');
  const maybeNot = all.filter((t) => lean.get(t.id)!.group === 'maybe_not');
  const candidates = notOpen ? [...decideList, ...maybeNot] : decideList;
  const [triage, setTriage] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [recipient, setRecipient] = useState<Recipient>('self');
  const [last, setLast] = useState<string>('');
  const composer = useRef<HTMLInputElement>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  type TS = Awaited<ReturnType<YohalioApi['triageState']>>;
  const [ts, setTs] = useState<TS | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const loadTs = useCallback(() => void api().triageState().then(setTs), []);
  useEffect(() => { loadTs(); return window.yohalioEvents.on((e) => { if (e.type === 'synced') loadTs(); }); }, [loadTs, all.length]);
  const tact = async <T,>(p: Promise<Result<T>>, msg?: string) => { const r = await act(p, msg); loadTs(); return r; };
  const sugg = new Map((ts?.suggested ?? []).map((t) => [t.id, t]));
  // Duplicates and subtask suggestions point at existing tasks as well as other inbox items.
  const byId = new Map(tasks.map((c) => [c.id, c]));
  const dupTitle = (t: TaskRow) => (t.triage_dup && (byId.get(t.triage_dup)?.title)) || 'ほかのタスク';
  const suggestLabel = (t: TaskRow) => t.triage_dup ? `まとめる(「${dupTitle(t).slice(0, 14)}」と同じ)` : t.triage_kind === 'task' ? 'タスクに追加' : '見送る';
  const counts = { add: (ts?.suggested ?? []).filter((t) => !t.triage_dup && t.triage_kind === 'task').length, drop: (ts?.suggested ?? []).filter((t) => !t.triage_dup && t.triage_kind === 'not').length, merge: (ts?.suggested ?? []).filter((t) => !!t.triage_dup).length };
  const unconfirmed = (ts?.auto ?? []).filter((t) => t.triage_auto === 'accepted');
  const acceptOne = (t: TaskRow) => tact(api().accept({ taskId: t.id, expectedVersion: t.version }), 'タスクに追加しました。今日やるものは 「今日」で選べます');
  const declineOne = (t: TaskRow) => tact(api().decline({ taskId: t.id, expectedVersion: t.version }), '見送りました');
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = candidates[Math.min(focus, candidates.length - 1)]; if (!t) return;
    const k = e.key.toLowerCase();
    if (k === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setFocus((f) => Math.min(candidates.length - 1, f + 1)); }
    else if (k === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setFocus((f) => Math.max(0, f - 1)); }
    else if (k === 'a') { e.preventDefault(); void acceptOne(t); }
    else if (k === 'd') { e.preventDefault(); void declineOne(t); }
  };
  useEffect(() => { document.querySelector<HTMLElement>(`.inbox-list .row[data-i="${focus}"]`)?.focus({ preventScroll: false }); }, [focus]);
  useEffect(() => { setSel((cur) => { const ids = new Set(candidates.map((c) => c.id)); const n = new Set([...cur].filter((x) => ids.has(x))); return n.size === cur.size ? cur : n; }); }, [candidates]);
  const picked = candidates.filter((c) => sel.has(c.id));
  const toggle = (id: string) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  /** Apply one action to every selected candidate; reports the first failure, if any. */
  const bulk = async (kind: 'accept' | 'decline') => {
    const rs = [];
    for (const t of picked) rs.push(await (kind === 'accept' ? api().accept({ taskId: t.id, expectedVersion: t.version }) : api().decline({ taskId: t.id, expectedVersion: t.version })));
    const bad = rs.filter((r) => !r.ok).length;
    setSel(new Set());
    await act(Promise.resolve(rs.find((r) => !r.ok) ?? rs[0]), `${rs.length - bad}件を${kind === 'accept' ? 'タスクに追加しました' : '見送りました'}${bad ? `(${bad}件は失敗)` : ''}`);
  };
  const done = inbox.filter((i) => !(i.taskStatus === 'detected'));
  const RES: Record<string, string> = { ignored: '無視(依頼ではありません)', processed: '要確認(タスク化していません)' };
  const resultOf = (i: InboxItem) => i.taskId ? (i.taskStatus === 'cancelled' ? '見送り' : i.taskStatus === 'detected' ? '確認待ち' : 'タスク化済み') : RES[i.status] ?? i.status;
  const LABEL: Record<string, string> = { candidate: 'タスク候補にしました', review: '要確認として残しました(宛先・担当が不明)', ignore: '依頼ではないため無視しました', review_update: '既存の予定・タスクの更新の可能性があります' };
  const row = (t: TaskRow, i: number) => (
        <div className={`row ${sel.has(t.id) ? 'selected' : ''} ${i === focus ? 'kb' : ''}`} key={t.id} data-i={i} tabIndex={i === focus ? 0 : -1} onFocus={() => setFocus(i)}>
          <span className="pick"><input type="checkbox" className="rowcheck" aria-label={`${t.title} を選択`} checked={sel.has(t.id)} onChange={() => toggle(t.id)} /><ProviderTile p={providerOf(t)} /></span>
          <div className="grow">
            <div className="t">{t.title}{t.triage_sub && t.triage_dup && byId.get(t.triage_dup) ? <span className="chip ai-sugg info" title={t.triage_reason ?? ''}>AI: 「{dupTitle(t).slice(0, 16)}」のサブタスク</span> : sugg.has(t.id) ? <span className={`chip ai-sugg ${t.triage_kind === 'not' && !t.triage_dup ? '' : 'info'}`} title={t.triage_reason ?? ''}>AI: {suggestLabel(t)}</span>
             : null}</div>
            {t.source_text && t.source_text.replace(/\s+/g, '').replace(/[。.!！]$/, '') !== t.title.replace(/\s+/g, '') && <button className={`src-snippet ${expanded === t.id ? 'open' : ''}`} aria-expanded={expanded === t.id} title={expanded === t.id ? '閉じる' : '原文を全部見る'} onClick={() => setExpanded(expanded === t.id ? null : t.id)}>{expanded === t.id ? t.source_text : t.source_text.replace(/\s+/g, ' ').slice(0, 140)}</button>}
            <div className="s"><span className="lean" title={t.triage_reason ?? ''}>{lean.get(t.id)!.why}</span>・{PROVIDERS[providerOf(t)].name}{whenLabel(t) ? `・${whenLabel(t)}` : ''}{dueBrief(t) ? <>・<span title={`期限 ${deadline(t)}`}>{dueBrief(t)!.text}</span></> : null}{t.source_url && <> ・ <button className="link" onClick={() => void act(api().openSource({ taskId: t.id }))}>{PROVIDERS[providerOf(t)].name}で開く</button></>}</div>
          </div>
          <div className="row-acts">
            <button className="btn sm" title="見送る" onClick={() => act(api().decline({ taskId: t.id, expectedVersion: t.version }), '見送りました', true)}><Icon name="close" size={13} />見送る</button>
            {t.triage_sub && t.triage_dup && byId.get(t.triage_dup) && <button className="btn sm" title={`「${dupTitle(t)}」のサブタスクとして追加`} onClick={() => act(api().acceptAsSubtask({ taskId: t.id, expectedVersion: t.version, parentId: t.triage_dup! }), `「${dupTitle(t).slice(0, 20)}」のサブタスクにしました`)}><Icon name="plus" size={13} />サブタスクにする</button>}
            <button className="btn primary sm" onClick={() => act(api().accept({ taskId: t.id, expectedVersion: t.version }), 'タスクに追加しました。今日やるものは 「今日」で選べます')}><Icon name="check" size={13} />タスクに追加</button>
          </div>
        </div>);
  return (<>
    <div className="head">
      <div><h1 className="title">{JA['Inbox']}</h1><div className="subtitle" title="タスクに追加しても、「今日」に入れるまで予定には入りません">{all.length ? `決めてほしい ${decideList.length}件${maybeNot.length ? ` ・ たぶん不要 ${maybeNot.length}件` : ''}` : '確認待ちはありません'}</div></div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {ts && <label className="auto-toggle" title={ts.ai ? 'はっきりしたタスクはAIが自動で追加し、同じ用件はまとめます。見送りは自動ではせず、提案として出します。あとから元に戻せます' : '設定 › AI で Jev か Codex をオンにすると使えます'}>
          <span>自動で仕分け</span>
          <span className="switch"><input type="checkbox" role="switch" aria-label="自動で仕分け" disabled={!ts.ai} checked={ts.prefs.auto && ts.ai} onChange={async (e) => { await api().setTriagePrefs({ auto: e.target.checked }); loadTs(); }} /><span /></span>
        </label>}
        {ts?.ai && ts.agreement.n > 0 && <span className={`chip ${ts.agreement.missed ? 'warn' : ''}`} data-testid="agreement" title={`AIとの一致: 直近${ts.agreement.n}件中${ts.agreement.agree}件${ts.agreement.declineSure.n ? `\n見送り提案: ${ts.agreement.declineSure.n}件中${ts.agreement.declineSure.agree}件が正解` : ''}${ts.agreement.missed ? `\nAIが「不要」としたタスク: ${ts.agreement.missed}件` : ''}\n(自分で追加・見送りを押すたびに記録)`}>AI一致 {Math.round(ts.agreement.agree / ts.agreement.n * 100)}%</span>}
        {all.length > 0 && <button className="btn" title="キーボードでも仕分けられます: A 追加・D 見送る・↑↓ 移動" onClick={() => setTriage(true)}><Icon name="inbox" size={14} />1件ずつ仕分ける</button>}
      </div>
    </div>
    {ts?.suggestions.map((g) => (
      <div className="banner triage-learn" key={g.key} role="status">
        <div className="b-title" title="「自動で仕分けた」からいつでも元に戻せます">{g.label} は{g.count}回続けて{g.action === 'decline' ? '見送り' : '追加'}。次からも自動で?</div>
        <div className="b-act" style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => void tact(api().setTriageRule({ key: g.key, label: g.label, action: 'ask' }))}>今はしない</button>
          <button className="btn primary" onClick={() => void tact(api().setTriageRule({ key: g.key, label: g.label, action: g.action }), g.action === 'decline' ? '次からは自動で見送ります' : '次からは自動で追加します')}>{g.action === 'decline' ? 'いつも見送る' : 'いつも追加する'}</button>
        </div>
      </div>))}
    {ts && counts.add + counts.merge > 0 && (
      <div className="banner triage-suggest" role="status">
        <Icon name="sparkle" size={18} />
        <div className="b-title" title="はっきりしたものだけです。各行の提案を見てから反映できます">AIの提案: {[counts.add && `追加 ${counts.add}`, counts.merge && `まとめる ${counts.merge}`].filter(Boolean).join('・')}</div>
        <button className="btn primary b-act" onClick={() => void tact(api().triageApply({ taskIds: ts.suggested.filter((t) => t.triage_dup || t.triage_kind === 'task').map((t) => t.id) }), `${counts.add + counts.merge}件を提案どおりに仕分けました`)}>提案どおりに仕分ける</button>
      </div>)}
    {triage && <SwipeTriage candidates={[...decideList, ...maybeNot]} act={act} onClose={() => setTriage(false)} />}
    {all.length === 0 ? <div className="empty">確認待ちの依頼はありません。</div> : (
      <>
      {picked.length > 0 && <div className="bulkbar">
        <label className="selall"><input type="checkbox" aria-label="すべて選択" checked={picked.length === candidates.length} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < candidates.length; }} onChange={(e) => setSel(e.target.checked ? new Set(candidates.map((c) => c.id)) : new Set())} /><span>{picked.length}件を選択中</span></label>
        <div className="bulk-actions">
          <button className="btn" onClick={() => void bulk('decline')}><Icon name="close" size={14} />見送る</button>
          <button className="btn primary" onClick={() => void bulk('accept')}><Icon name="check" size={14} />{picked.length}件をタスクに追加</button>
        </div>
      </div>}
      {decideList.length === 0 && <div className="empty small">決めてほしいものはありません。</div>}
      <div className={`inbox-list ${picked.length ? 'selecting' : ''}`} onKeyDown={onKey} aria-label="確認待ちの依頼(A 追加・D 見送る・↑↓ 移動)">
        {decideList.length > 0 && <div className="list">{decideList.map((t, i) => row(t, i))}</div>}
        {maybeNot.length > 0 && <div className="maybe-not">
          <div className="mn-head">
            <button className="tsec-h as-btn" aria-expanded={notOpen} onClick={() => setNotOpen(!notOpen)}><Icon name={notOpen ? 'chevronDown' : 'chevronRight'} size={14} />たぶん不要<span className="n">{maybeNot.length}</span></button>
            {notOpen && <button className="btn sm" onClick={() => void tact(act(api().declineMany({ taskIds: maybeNot.map((t) => t.id) }), `${maybeNot.length}件を見送りました`, true))}><Icon name="close" size={13} />{maybeNot.length}件をまとめて見送る</button>}
          </div>
          {notOpen && <div className="list">{maybeNot.map((t, i) => row(t, decideList.length + i))}</div>}
        </div>}
      </div></>)}
    {ts && ts.auto.length > 0 && <>
      <button className="tsec-h as-btn hist-toggle" aria-expanded={autoOpen} onClick={() => setAutoOpen(!autoOpen)}><Icon name={autoOpen ? 'chevronDown' : 'chevronRight'} size={14} />自動で仕分けた<span className="n">{ts.auto.length}</span>{unconfirmed.length > 0 && <span className="chip info" style={{ marginLeft: 8 }}>未確認の追加 {unconfirmed.length}</span>}</button>
      {autoOpen && <div className="list auto-list" style={{ marginTop: 8 }}>
        {ts.auto.map((t) => (
          <div className="row" key={t.id}>
            <ProviderTile p={providerOf(t)} />
            <div className="grow" title={t.triage_reason ?? ''}><div className="t">{t.title}</div>
              <div className="s">{t.triage_by === 'sender' ? '送り主の決まり' : 'AI'}{t.triage_at ? `・${when(t.triage_at)}` : ''}</div></div>
            <span className={`chip ${t.triage_auto === 'accepted' ? 'ok' : ''}`}>{t.triage_auto === 'accepted' ? '追加した' : t.triage_auto === 'merged' ? 'まとめた' : '見送った'}</span>
            <button className="btn sm" onClick={() => void tact(api().triageUndo({ taskId: t.id }), '受信箱に戻しました')}>元に戻す</button>
            {t.triage_auto === 'accepted' && <button className="btn sm ghost" title="確認済みにすると、AIに作業を任せられるようになります" onClick={() => void tact(api().triageConfirm({ taskIds: [t.id] }))}>確認した</button>}
          </div>))}
        {unconfirmed.length > 1 && <div className="row"><div className="grow" /><button className="btn sm" onClick={() => void tact(api().triageConfirm({ taskIds: unconfirmed.map((t) => t.id) }), `${unconfirmed.length}件を確認済みにしました`)}>追加したものをすべて確認済みにする</button></div>}
      </div>}
    </>}
    {ts && ts.rules.length > 0 && (autoOpen || ts.auto.length === 0) && <div className="meta triage-rules">決まり: {ts.rules.map((r) => <span key={r.key} className="chip">{r.label} → {r.action === 'decline' ? 'いつも見送る' : 'いつも追加'}<button className="link" aria-label={`${r.label} の決まりを解除`} onClick={() => void tact(api().setTriageRule({ key: r.key, label: r.label, action: null }), '決まりを解除しました')}>×</button></span>)}</div>}
    {done.length > 0 && <button className="tsec-h as-btn hist-toggle" aria-expanded={hist} onClick={() => setHist(!hist)}><Icon name={hist ? 'chevronDown' : 'chevronRight'} size={14} />処理済み<span className="n">{done.length}</span></button>}
    {hist && (
      <div className="list" style={{ marginTop: 8 }}>{done.map((i) => (
        <div className="row" key={i.sourceId}>
          <ProviderTile p={providerOf(i)} />
          <div className="grow"><div className="t">{i.content.split('\n')[0]}</div><div className="s">{PROVIDERS[providerOf(i)].name}・{when(i.syncedAt)}</div></div>
          <span className={`chip ${resultOf(i) === 'タスク化済み' ? 'ok' : ''}`}>{resultOf(i)}</span>
        </div>))}</div>)}

    <div className="composer">
      <form onSubmit={async (e) => {
        e.preventDefault(); if (!text.trim()) return;
        const r = await act(api().ingest({ externalId: `syn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, text: text.trim(), recipient }));
        if (r.ok) { setText(''); setLast(LABEL[r.data.extraction.label] ?? ''); if (r.data.extraction.label !== 'candidate') setHist(true); }
      }}>
        <Icon name="sparkle" size={18} />
        <input ref={composer} aria-label="依頼の本文" placeholder="依頼の文章を貼り付けて取り込む" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
        <select className="text" style={{ width: 110 }} aria-label="宛先" value={recipient} onChange={(e) => setRecipient(e.target.value as Recipient)}><option value="self">自分宛て</option><option value="other">他の人宛て</option><option value="unknown">宛先不明</option></select>
        <button className="btn primary" type="submit">取り込む</button>
      </form>
      {last && <div className="hint" role="status">{last}</div>}
    </div>
  </>);
}

/* ---------------- Projects ---------------- */
function Projects({ projects, tasks, act, a, refresh }: { projects: Project[]; tasks: TaskRow[]; act: Act; a: TaskActs; refresh: () => Promise<void> }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [newTask, setNewTask] = useState('');
  const remaining = projects.reduce((s, p) => s + p.remainingMinutes, 0);
  // The auto-sort's "make a project for these?" — the app never creates one (other than a registered course) by itself.
  const [props, setProps] = useState<Awaited<ReturnType<YohalioApi['projectProposals']>>>([]);
  const n = tasks.length + projects.length;
  useEffect(() => { void api().projectProposals().then(setProps); }, [n]);
  const answer = async (p: { name: string; tasks: { id: string }[] }, accept: boolean) => {
    const r = await act(api().projectProposalAnswer({ name: p.name, taskIds: p.tasks.map((t) => t.id), accept }), accept ? `「${p.name}」を作って${p.tasks.length}件を入れました` : undefined);
    if (r.ok) { setProps((xs) => xs.filter((x) => x.name !== p.name)); await refresh(); }
  };
  return (<>
    <div className="head">
      <div><h1 className="title">{JA['Projects']}</h1><div className="subtitle">{[projects.length ? `${projects.length}件` : '', remaining ? `残り ${dur(remaining)}` : '', projects.reduce((x, p) => x + p.candidates, 0) ? `確認待ち ${projects.reduce((x, p) => x + p.candidates, 0)}件` : ''].filter(Boolean).join(' ・ ') || 'プロジェクトはまだありません'}</div></div>
      <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" size={14} />新規プロジェクト</button>
    </div>
    {props.map((p) => (
      <div className="banner proj-propose" key={p.name} role="status">
        <div className="grow"><div className="b-title">「{p.name}」のプロジェクトを作って、{p.tasks.length}件を入れますか?</div>
          <div className="b-text" title={p.tasks.map((t) => t.title).join('\n')}>{p.tasks.slice(0, 3).map((t) => shortTitle(t.title, false).text).join('、')}{p.tasks.length > 3 ? ` ほか${p.tasks.length - 3}件` : ''}</div></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => void answer(p, false)}>いらない</button>
          <button className="btn primary" onClick={() => void answer(p, true)}>作る</button>
        </div>
      </div>))}
    {projects.length === 0 ? (props.length ? null : <div className="empty">プロジェクトはまだありません。授業の課題や、名前の入った行事の連絡は、自動でプロジェクトに入ります。</div>) : (
      <div className="plist">{projects.map((p) => {
        const pct = p.total ? Math.round((p.completed / p.total) * 100) : 0;
        const ptasks = tasks.filter((t) => t.project_id === p.id && t.status !== 'cancelled' && t.status !== 'detected' && t.status !== 'triaged' && !t.parent_id)
          .sort((x, y) => Number(x.status === 'completed') - Number(y.status === 'completed') || priOf(y) - priOf(x));
        return (<div key={p.id} className="pblock">
          <div className="row clickable prow" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
            <Icon name={open === p.id ? 'chevronDown' : 'chevronRight'} size={14} />
            <span className="proj-dot" style={{ background: p.color ?? '#4B5563' }} />
            <div className="grow"><div className="t">{p.name}</div></div>
            <div className="pbar"><div className="bar" aria-label={`進捗 ${pct}%(${p.completed}/${p.total}件)`} title={`完了 ${p.completed}/${p.total}件`}><i style={{ width: `${pct}%` }} /></div></div>
            <div className="meta pleft">{p.total === 0 ? 'タスクなし' : p.completed === p.total ? '完了' : `残り ${dur(p.remainingMinutes)}`}</div>
          </div>
          {open === p.id && <div className="pkids">
            {ptasks.map((t) => { const d = dueBrief(t); return (
              <div className={`row plain trow ${t.status === 'completed' ? 'done' : ''}`} key={t.id} {...dragProps(t)} title={t.project_by && t.project_by !== 'user' ? `自動で入れました: ${t.ai_project_reason ?? ''}(タスクを開いて移せます)` : undefined}>
                <button className={`check ${t.status === 'completed' ? 'done' : ''}`} aria-label={`${t.title} を完了`} disabled={t.status === 'completed'} onClick={() => a.complete(t)}><Icon name="check" size={13} /></button>
                <div className="grow opener" role="button" tabIndex={0} onClick={() => a.edit(t)} onKeyDown={(e) => { if (e.key === 'Enter') a.edit(t); }}><div className="t pri-line"><PriMark t={t} /><span className="oneline-plain">{t.title}</span>{isToday(t) && t.status !== 'completed' && <span className="today-tag">今日</span>}</div></div>
                {d && t.status !== 'completed' && <span className={`due ${d.tone}`} title={`期限 ${deadline(t)}`}>{d.text}</span>}
                <span className="row-acts">{isActive(t) && (isToday(t) ? <button className="btn ghost sm" onClick={() => a.today(t, false)}>今日から外す</button> : <button className="btn sm" onClick={() => a.today(t, true)}>今日やる</button>)}</span>
              </div>); })}
            <form className="padd" onSubmit={async (e) => { e.preventDefault(); if (!newTask.trim()) return; const r = await act(api().createTask({ title: newTask.trim(), projectId: p.id, estimatedMinutes: 30 }), 'タスクを追加しました', true); if (r.ok) setNewTask(''); }}>
              <Icon name="plus" size={14} /><input aria-label={`${p.name} にタスクを追加`} placeholder="タスクを追加" value={newTask} onChange={(e) => setNewTask(e.target.value)} />
            </form>
          </div>}
        </div>);
      })}</div>)}
    {creating && <Modal title="新規プロジェクト" onClose={() => setCreating(false)}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await act(api().createProject({ name }), 'プロジェクトを作成しました'); if (r.ok) { setName(''); setCreating(false); } }}>
        <label className="field">プロジェクト名<input aria-label="プロジェクト名" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus /></label>
        <div className="actions"><button type="button" className="btn" onClick={() => setCreating(false)}>キャンセル</button><button type="submit" className="btn primary">作成</button></div>
      </form>
    </Modal>}
  </>);
}

function ClassroomDemo({ refresh }: { refresh: () => Promise<void> }) {
  const [items, setItems] = useState<R<'classroomList'>>([]);
  const load = useCallback(async () => setItems(await api().classroomList()), []);
  useEffect(() => { void load(); }, [load]);
  const [real, setReal] = useState(false);
  useEffect(() => { void api().gasPrefs().then((g) => setReal(g.configured && g.prefs.classroom)); }, []);
  if (real) return null; // real Classroom assignments arrive in Inbox via GasAPI
  const SUB: Record<string, [string, string]> = { unknown: ['提出状態: 不明', ''], NEW: ['未提出(Classroom)', 'warn'], CREATED: ['作成済み', ''], TURNED_IN: ['提出済み(Classroom)', 'ok'], RETURNED: ['返却済み(Classroom)', 'info'], RECLAIMED_BY_STUDENT: ['取り消し済み', ''] };
  return (<>
    <div className="section"><Icon name="school" size={16} />学校の課題 <Demo /><span className="aside">
      <button className="btn" onClick={async () => { await api().classroomDemoSync(); await load(); await refresh(); }}>デモデータを同期</button>{' '}
      <button className="btn" onClick={async () => { await api().classroomDisconnect(); await load(); await refresh(); }}>接続解除</button></span></div>
    <div className="meta" style={{ marginBottom: 8 }}>Google Classroom は未接続です。表示は合成データで、提出・取消・採点の操作はできません(読み取りのみの設計)。</div>
    {items.length === 0 ? <div className="empty">課題はありません。</div> : <div className="list">{items.map((i) => (
      <div className="row" key={i.courseworkId}>
        <div className="tile"><Icon name="doc" /></div>
        <div className="grow"><div className="t">{i.title}</div><div className="s">{i.dueAt ? `${fmtDate(i.dueAt)} まで` : i.dueDate ? `${fmtDay(i.dueDate)} まで(時刻は要確認)` : '期限なし'}</div></div>
        <span className={`chip ${SUB[i.submissionState]?.[1] ?? ''}`}>{i.submissionState === 'unknown' ? '提出状態: 不明(取得できていません)' : SUB[i.submissionState]?.[0]}</span>
      </div>))}</div>}
  </>);
}

/* ---------------- Calendar ---------------- */
function CalendarScreen({ plan, caps, onEdit, onMove }: { plan: PlanView; caps: EditCaps; onEdit: (e: EventEdit) => void; onMove: MoveFn }) {
  const { DAY_START: WORK_START, DAY_END: WORK_END, PROTECTED, hasBreak } = hoursOf(plan);
  const DAY_START = 0, DAY_END = 24 * 60; // whole day; outside working hours is shaded
  const [today, setToday] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setToday(new Date()), 20000); return () => clearInterval(t); }, []);
  // ‹ › moves by a week: last week to two weeks ahead (the span YOHALIO keeps from Google Calendar).
  const [wk, setWk] = useState(0);
  const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) + wk * 7);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
  const hours = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => DAY_START / 60 + i);
  const tz = useTimeZoom('yohalio.zoom.week', hours.length, 52, false);
  const H = tz.hourPx;
  const px = (m: number) => ((m - DAY_START) / 60) * H;
  const cal = useCalDrag({ days, dayStart: DAY_START, dayEnd: DAY_END, pxPerHour: H, canCreate: !!caps?.create, canPatch: !!caps?.patch,
    onCreate: (s, e) => onEdit({ mode: 'new', startAt: s, endAt: e }), onOpen: (id) => onEdit({ mode: 'edit', eventId: id }), onChange: onMove });
  const nowM = today.getHours() * 60 + today.getMinutes();
  useEffect(() => { const el = tz.ref.current; if (el && el.scrollHeight > el.clientHeight + 4) el.scrollTop = Math.max(0, px(WORK_START) - 30); }, [tz.hourPx > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<>
    <div className="head"><div><h1 className="title">{JA['Calendar']}</h1><div className="day-nav">
      <button className="btn sm ghost" aria-label="前の週" title="前の週" disabled={wk <= -1} onClick={() => setWk((w) => w - 1)}>‹</button>
      <span className="subtitle" aria-live="polite">{days[0].getMonth() + 1}月{days[0].getDate()}日 – {days[6].getMonth() + 1}月{days[6].getDate()}日{wk !== 0 && <em> ・ {wk < 0 ? '先週' : wk === 1 ? '来週' : '再来週'}</em>}</span>
      <button className="btn sm ghost" aria-label="次の週" title="次の週" disabled={wk >= 2} onClick={() => setWk((w) => w + 1)}>›</button>
      {wk !== 0 && <button className="btn sm ghost" onClick={() => setWk(0)}>今週</button>}
    </div></div><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{caps?.create && <button className="btn primary" onClick={() => onEdit({ mode: 'new', startAt: nextSlot() })}><Icon name="plus" size={14} />予定を追加</button>}{Math.abs(tz.zoom - 1) > 0.01 && <button className="btn sm ghost" onClick={tz.reset}>{Math.round(tz.zoom * 100)}% ・ 元に戻す</button>}<span className="chip">週</span></div></div>
    <div className="week" role="grid" aria-label="1週間の予定" ref={tz.ref} title="ピンチで時間軸を拡大・縮小" style={{ ['--hour' as string]: `${H}px` }}>
      <div />
      {days.map((d) => <div key={d.toDateString()} className={`dh ${d.toDateString() === today.toDateString() ? 'today' : ''}`}>{WEEK[d.getDay()]}<b>{d.getDate()}</b></div>)}
      <div className="hours">{hours.map((h) => <div key={h}>{h}:00</div>)}{wk === 0 && <span className="now-pill" style={{ top: px(nowM) }} aria-label={`現在 ${hm(nowM)}`}>{hm(nowM)}</span>}</div>
      {days.map((d) => {
        const isToday = d.toDateString() === today.toDateString();
        const di = days.indexOf(d);
        return (<div className={`col ${caps?.create ? 'creatable' : ''}`} key={d.toDateString()} {...cal.colProps(di)}>
          {hours.map((h) => <div className="slot" key={h} />)}
          <div className="offhours" style={{ top: 0, height: px(WORK_START) }} aria-hidden="true" /><div className="offhours" style={{ top: px(WORK_END), height: px(DAY_END) - px(WORK_END) }} aria-hidden="true" />
          {hasBreak && <div className="tblock protected" style={{ top: px(PROTECTED.start) + 2, height: px(PROTECTED.end) - px(PROTECTED.start) - 4 }}><b>{PROTECTED.title}</b></div>}
          
          {eventsOn(plan, d).filter((e) => e.end > DAY_START && e.start < DAY_END && !cal.hidden(e.eventId)).map((e) => { const s = Math.max(e.start, DAY_START), en = Math.min(e.end, DAY_END); return (
            <div key={e.eventId} className={`tblock fixed ${en - s < 45 ? 'short' : ''} ${caps?.patch ? 'editable' : ''}`} {...cal.eventProps(e, di)} style={{ top: px(s) + 2, height: Math.max(px(en) - px(s) - 4, 18) }}>
              <b>{e.title}</b>{en - s >= 45 && <small>{hm(s)}–{hm(en)}</small>}{caps?.patch && <i {...cal.resizeProps(e, di)} />}</div>); })}
          <Ghost cal={cal} day={di} px={px} gap={2} />
          {(isToday || d < today) && <div className="past" style={{ top: 0, height: isToday ? px(nowM) : px(DAY_END) }} aria-hidden="true" />}
          {wk === 0 && <div className={`now-line ${isToday ? '' : 'faint'}`} style={{ top: px(nowM) }} aria-hidden="true" />}
          {!isToday && (plan.scheduled ?? []).filter((x) => new Date(x.startAt).toDateString() === d.toDateString()).map((x) => { const d0 = new Date(d); d0.setHours(0, 0, 0, 0); const s0 = Math.round((x.startAt - d0.getTime()) / 60000), e0 = Math.round((x.endAt - d0.getTime()) / 60000); if (e0 <= DAY_START || s0 >= DAY_END) return null; const s1 = Math.max(s0, DAY_START), e1 = Math.min(e0, DAY_END);
            return <div key={`s${x.taskId}`} className="tblock timed" style={{ top: px(s1) + 2, height: Math.max(px(e1) - px(s1) - 4, 18) }} title={`${x.title} ${hm(s0)}–${hm(e0)}`}><b>{x.title}</b>{e1 - s1 >= 45 && <small>{hm(s0)}–{hm(e0)}</small>}</div>; })}
          {isToday && plan.placed.map((p) => <div key={p.taskId} className={`tblock ${p.fixed ? 'timed' : ''}`} style={{ top: px(toMin(p.start)) + 2, height: Math.max(px(toMin(p.end)) - px(toMin(p.start)) - 4, 20) }}><b>{p.title}</b><small>{p.start}–{p.end}</small></div>)}
        </div>);
      })}
    </div>
    <div className="legend"><span><i style={{ background: 'var(--fixed-bg)', border: '1px solid var(--info)' }} /><img src={calendarIcon} alt="" width={16} height={16} style={{ verticalAlign: '-3px' }} />Googleカレンダーの予定</span><span><i style={{ background: 'var(--work-bg)', border: '1px solid var(--text)' }} />作業</span><span><i style={{ background: 'var(--work-bg)', border: '1px solid var(--text)', borderLeftWidth: 3 }} />時間が決まった作業(◷)</span><span><i style={{ background: 'var(--protected-bg)', border: '1px solid var(--success)' }} />保護時間</span></div>
    <p className="meta" style={{ margin: '12px 0 24px' }}>Googleカレンダーの予定は Settings › 連携 でオンにすると表示され、その時間には作業を入れません。書き込みを許可したキーなら、Googleカレンダーと同じように、空き時間をドラッグして追加、予定をドラッグで移動、下端をドラッグで長さを変更、クリックで編集できます(Escで取り消し)。タスクの文面に日時があれば自動で読み取り、時間が決まったものはその時間に、期限やその日にやるものはその日の「今日やる」に入って空き時間に配置されます。勤務時間と休憩は Settings › 一般 で変えられます。</p>
  </>);
}

function PlanningPane({ plan }: { plan: PlanView }) {
  const { WORK_LIMIT } = hoursOf(plan);
  const work = plan.placed.reduce((s, p) => s + toMin(p.end) - toMin(p.start), 0);
  return (<>
    <h2 className="title" style={{ fontSize: 20 }}>Planning</h2>
    <div className="banner" style={{ margin: '16px 0' }}><Icon name="sparkle" size={18} /><div className="b-text" style={{ margin: 0 }}>固定予定と保護時間は動かさずに、空き時間へ作業を配置しています。</div></div>
    <div style={{ fontWeight: 600 }}>今日の作業量</div>
    <div className="bar" style={{ margin: '10px 0 6px' }}><i style={{ width: `${Math.min(100, (work / WORK_LIMIT) * 100)}%` }} /></div>
    <div className="meta">{dur(work)} / 上限 {dur(WORK_LIMIT)}</div>
    <div className="section">未配置のタスク<span className="pill">{plan.unplaced.length}</span></div>
    {plan.unplaced.length === 0 ? <div className="meta">ありません。</div> : plan.unplaced.slice(0, 20).map((u) => <div key={u.taskId} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}><div style={{ fontWeight: 500, fontSize: 13 }}>{u.title}</div><div className="meta">{u.reason}</div></div>)}
    <div className="section">連携カレンダー</div>
    {[['Google Calendar', 'G4 未検証'], ['Notion Calendar', 'Google Calendar と共通の予定を表示予定']].map(([n, s]) => (
      <div key={n} className="row plain" style={{ minHeight: 48 }}><div className="tile" style={{ width: 32, height: 32 }}><Icon name="calendar" size={16} /></div><div className="grow"><div className="t" style={{ fontSize: 13 }}>{n}</div><div className="s">{s}</div></div><span className="chip">未接続</span></div>))}
  </>);
}

/* ---------------- AI Agents ---------------- */
const STEPS = ['資料の構成を整理', '論点を洗い出し', '比較表の下書き', '見直し', '成果物をまとめる'];
const JOB_ST: Record<string, [string, string]> = { queued: ['待機中', 'info'], running: ['実行中', 'info'], paused: ['一時停止', ''], completed: ['完了', 'ok'], cancelled: ['停止済み', ''], failed: ['失敗', 'bad'], unknown_external_result: ['結果不明', 'warn'] };
const RUN_ST: Record<string, [string, string]> = { review: ['確認待ち', 'ok'], completed: ['完了', ''], cancelled: ['差し戻し', ''] };

function Agents({ runs, jobs, tasks, selected, setSelected, act, refresh }: { runs: Run[]; jobs: Job[]; tasks: TaskRow[]; selected: { kind: 'run' | 'job'; id: string } | null; setSelected: (s: { kind: 'run' | 'job'; id: string }) => void; act: Act; refresh: () => Promise<void> }) {
  const [tab, setTab] = useState<'all' | 'running' | 'review' | 'done'>('all');
  const [asking, setAsking] = useState(false);
  const running = jobs.filter((j) => ['running', 'queued', 'paused'].includes(j.status));
  const review = runs.filter((r) => r.status === 'review');
  const doneJobs = jobs.filter((j) => j.status === 'completed');
  const doneRuns = runs.filter((r) => r.status !== 'review');
  const show = (k: typeof tab) => tab === 'all' || tab === k;
  return (<>
    <div className="head">
      <div><h1 className="title">{JA['AI Agents']}</h1><div className="subtitle">AIに任せた作業の進み具合と成果物を確認します。 <Demo /></div></div>
      <button className="btn primary" onClick={() => setAsking(true)}><Icon name="plus" size={14} />AIに依頼</button>
    </div>
    <div className="stats">
      <div className="stat"><span className="spin" /><div><div className="k">実行中</div><div className="v">{running.length}</div></div></div>
      <div className="stat"><span className="check done"><Icon name="check" size={13} /></span><div><div className="k">確認待ち</div><div className="v">{review.length}</div></div></div>
      <div className="stat"><span className="check" style={{ background: 'var(--muted)', borderColor: 'var(--muted)', color: '#fff' }}><Icon name="check" size={13} /></span><div><div className="k">完了済み</div><div className="v">{doneJobs.length + doneRuns.filter((r) => r.status === 'completed').length}</div></div></div>
      <div className="stat"><Icon name="chart" size={22} /><div><div className="k">合計</div><div className="v">{jobs.length + runs.length}<small>件</small></div></div></div>
    </div>
    <div className="tabs" role="tablist">
      {([['all', `すべて (${jobs.length + runs.length})`], ['running', `実行中 (${running.length})`], ['review', `確認待ち (${review.length})`], ['done', `完了済み (${doneJobs.length + doneRuns.length})`]] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
    </div>
    {show('running') && <><div className="section">実行中<span className="pill">{running.length}</span>{isDev() && <span className="aside"><button className="btn" onClick={async () => { const r = await act(api().jobStart()); if (r.ok) setSelected({ kind: 'job', id: r.data.id }); }}>デモ作業を開始</button></span>}</div>
      {running.length === 0 ? <div className="empty">実行中の作業はありません。</div> : <div className="list">{running.map((j) => (
        <div key={j.id} className={`row clickable ${selected?.id === j.id ? 'selected' : ''}`} onClick={() => setSelected({ kind: 'job', id: j.id })}>
          <div className="tile"><Icon name="search" /></div>
          <div className="grow"><div className="t">デモ調査</div><div className="s">Mock Executor・{STEPS[Math.min(j.done, STEPS.length - 1)]}・{j.done}/{j.steps} 工程</div></div>
          <span className={`chip ${JOB_ST[j.status]?.[1]}`}><span className="bullet" />{JOB_ST[j.status]?.[0]}</span><Icon name="chevronRight" size={16} />
        </div>))}</div>}</>}
    {show('review') && <><div className="section">確認待ち<span className="pill">{review.length}</span></div>
      {review.length === 0 ? <div className="empty">確認待ちの成果物はありません。</div> : <div className="list">{review.map((r) => (
        <div key={r.id} className={`row clickable ${selected?.id === r.id ? 'selected' : ''}`} onClick={() => setSelected({ kind: 'run', id: r.id })}>
          <div className="tile"><Icon name="doc" /></div>
          <div className="grow"><div className="t">{r.task_title ?? '作業'}</div><div className="s">Mock Executor・下書きができました。内容を確認してください。</div></div>
          <span className="chip ok"><span className="bullet" />確認待ち</span><button className="btn primary" onClick={(e) => { e.stopPropagation(); setSelected({ kind: 'run', id: r.id }); }}>成果物を確認<Icon name="arrowRight" size={14} /></button>
        </div>))}</div>}</>}
    {show('done') && <><div className="section">完了済み<span className="pill">{doneJobs.length + doneRuns.length}</span></div>
      {doneJobs.length + doneRuns.length === 0 ? <div className="empty">まだありません。</div> : <div className="list">
        {doneRuns.map((r) => <div key={r.id} className="row clickable" onClick={() => setSelected({ kind: 'run', id: r.id })}><span className={`check ${r.status === 'completed' ? 'done' : ''}`} aria-hidden="true"><Icon name="check" size={13} /></span><div className="grow"><div className="t">{r.task_title ?? '作業'}</div><div className="s">{RUN_ST[r.status]?.[0] ?? r.status}</div></div><span className="meta">{when(r.finished_at ?? r.created_at)}</span></div>)}
        {doneJobs.map((j) => <div key={j.id} className="row clickable" onClick={() => setSelected({ kind: 'job', id: j.id })}><span className="check done" aria-hidden="true"><Icon name="check" size={13} /></span><div className="grow"><div className="t">デモ調査</div><div className="s">Mock Executor</div></div></div>)}
      </div>}</>}
    <div style={{ height: 24 }} />
    {asking && <DelegateDialog tasks={tasks} onClose={() => setAsking(false)} act={act} onDone={(id) => { setSelected({ kind: 'run', id }); void refresh(); }} />}
  </>);
}

function DelegateDialog({ tasks, onClose, act, onDone }: { tasks: TaskRow[]; onClose: () => void; act: Act; onDone: (runId: string) => void }) {
  const [taskId, setTaskId] = useState(tasks[0]?.id ?? '');
  const [ins, setIns] = useState('下書きを作成する');
  return (
    <Modal title="AIに依頼" onClose={onClose}>
      {tasks.length === 0 ? <><p className="meta">依頼できるタスクがありません。タスクに追加したもの・自分で作ったタスクだけをAIに任せられます。</p><div className="actions"><button className="btn" onClick={onClose}>閉じる</button></div></> : (
        <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await act(api().delegate({ taskId, instruction: ins }), 'AIに依頼しました'); if (r.ok) { onDone(r.data.runId); onClose(); } }}>
          <label className="field">タスク<select value={taskId} onChange={(e) => setTaskId(e.target.value)}>{tasks.slice(0, 100).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
          <label className="field">指示<textarea rows={3} value={ins} onChange={(e) => setIns(e.target.value)} required maxLength={4000} /></label>
          <p className="meta">Settings › AI で Codex をオンにすると Codex が下書きを作ります(オフのときはテスト用の簡易実行)。外部への送信・公開・削除は、あなたの承認なしには行いません。</p>
          <div className="actions"><button type="button" className="btn" onClick={onClose}>キャンセル</button><button type="submit" className="btn primary">依頼する</button></div>
        </form>)}
    </Modal>
  );
}

function AgentDetail({ sel, runs, jobs, act }: { sel: { kind: 'run' | 'job'; id: string } | null; runs: Run[]; jobs: Job[]; act: Act }) {
  const [content, setContent] = useState<string | null>(null);
  const [appr, setAppr] = useState<{ approvalId: string; payloadDigest: string; status: 'pending' | 'granted' | 'rejected' | 'sent' } | null>(null);
  useEffect(() => { setAppr(null); setContent(null); if (sel?.kind === 'run') void api().artifact({ runId: sel.id }).then(setContent); }, [sel?.kind, sel?.id]);
  if (!sel) return <div className="empty" style={{ marginTop: 40 }}>左の一覧から作業を選ぶと、詳細が表示されます。</div>;
  if (sel.kind === 'job') {
    const j = jobs.find((x) => x.id === sel.id);
    if (!j) return <div className="empty">この作業は見つかりません。</div>;
    const st = JOB_ST[j.status] ?? [j.status, ''];
    return (<>
      <div className="meta">AI Agents › デモ調査</div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '12px 0 16px' }}><div className="tile lg"><Icon name="search" size={24} /></div><div><div style={{ fontSize: 20, fontWeight: 700 }}>デモ調査</div><div className="meta">Mock Executor・<span className={`chip ${st[1]}`}>{st[0]}</span></div></div></div>
      <div className="card pad"><div style={{ fontWeight: 600, marginBottom: 4 }}>目的</div><div className="meta">段階的に進む合成ジョブで、停止・再開・チェックポイントの動作を確かめます。外部呼び出しはありません。</div></div>
      <div className="section">実行計画<span className="aside">{j.done} / {j.steps}</span></div>
      <div className="list steps">{STEPS.map((s, i) => {
        const state = i < j.done ? 'done' : i === j.done && j.status === 'running' ? 'run' : 'todo';
        return <div key={s} className={`row ${state === 'run' ? 'selected' : ''}`}>{state === 'done' ? <span className="check done"><Icon name="check" size={13} /></span> : state === 'run' ? <span className="spin" /> : <span className="dot" />}<div className="grow"><div className="t" style={{ fontWeight: 500 }}>{i + 1}. {s}</div></div></div>;
      })}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
        {isDev() && (j.status === 'running' || j.status === 'queued') && <button className="btn" onClick={() => act(api().jobControl({ id: j.id, op: 'pause' }), '一時停止しました')}><Icon name="pause" size={14} />一時停止</button>}
        {isDev() && j.status === 'paused' && <button className="btn" onClick={() => act(api().jobControl({ id: j.id, op: 'resume' }), '再開しました')}><Icon name="play" size={14} />再開</button>}
        {['running', 'queued', 'paused'].includes(j.status) && <button className="btn danger" onClick={() => act(api().jobControl({ id: j.id, op: 'cancel' }), '停止しました')}><Icon name="stop" size={14} />実行を停止</button>}
      </div>
    </>);
  }
  const r = runs.find((x) => x.id === sel.id);
  if (!r) return <div className="empty">この作業は見つかりません。</div>;
  const to = 'team@example.test';
  const body = content ?? '';
  return (<>
    <div className="meta">AI Agents › {r.task_title}</div>
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '12px 0 16px' }}><div className="tile lg"><Icon name="doc" size={24} /></div><div><div style={{ fontSize: 20, fontWeight: 700 }}>{r.task_title ?? '作業'}</div><div className="meta">Mock Executor・<span className={`chip ${RUN_ST[r.status]?.[1]}`}>{RUN_ST[r.status]?.[0] ?? r.status}</span></div></div></div>
    <div className="card pad" style={{ marginBottom: 12 }}><div style={{ fontWeight: 600, marginBottom: 4 }}>指示</div><div className="meta">{r.instruction}</div></div>
    <div className="section">成果物</div>
    {content === null ? <div className="empty">成果物を読み込めませんでした。</div> : <pre className="artifact">{content}</pre>}
    {r.status === 'review' && <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
      <button className="btn primary" onClick={() => act(api().reviewRun({ runId: r.id, decision: 'accept' }), '成果物を承認しました')}><Icon name="check" size={14} />成果物を承認</button>
      <button className="btn" onClick={() => act(api().reviewRun({ runId: r.id, decision: 'reject' }), '差し戻しました')}>差し戻す</button></div>}
    {isDev() && <>
    <div className="section">送信(承認が必要)</div>
    {!appr && <button className="btn" disabled={!content} onClick={async () => { const a = await act(api().requestSend({ runId: r.id, to, body })); if (a.ok) setAppr({ ...a.data, status: 'pending' }); }}>送信の承認を依頼</button>}
    {appr && <div className="card pad">
      <div style={{ fontSize: 13 }}>送信先 <b>{to}</b> に、この成果物を送ります(モック)。</div>
      <div className="meta" style={{ margin: '4px 0 10px' }}>内容ダイジェスト {appr.payloadDigest.slice(0, 12)}…(承認後に内容が変わると送信できません)</div>
      {appr.status === 'pending' && <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn primary" onClick={async () => { const d = await act(api().decide({ approvalId: appr.approvalId, payloadDigest: appr.payloadDigest, decision: 'approve' })); if (d.ok) setAppr({ ...appr, status: 'granted' }); }}>承認</button>
        <button className="btn" onClick={async () => { const d = await act(api().decide({ approvalId: appr.approvalId, payloadDigest: appr.payloadDigest, decision: 'reject' })); if (d.ok) setAppr({ ...appr, status: 'rejected' }); }}>却下</button></div>}
      {appr.status === 'granted' && <button className="btn primary" onClick={async () => { const x = await act(api().executeSend({ approvalId: appr.approvalId, to, body })); if (x.ok) setAppr({ ...appr, status: 'sent' }); }}>送信を実行(モック)</button>}
      {appr.status === 'sent' && <span className="chip ok">モック送信を記録しました。実際には送信していません。</span>}
      {appr.status === 'rejected' && <span className="chip">却下しました</span>}
    </div>}
    </>}
  </>);
}

/* ---------------- Memory ---------------- */
function MemoryScreen({ setError }: { setError: (m: string) => void }) {
  const [list, setList] = useState<Mem[]>([]);
  const [tab, setTab] = useState<'all' | 'active' | 'pending' | 'disabled'>('all');
  const [sel, setSel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => setList(await api().memories()), []);
  useEffect(() => { void load(); }, [load]);
  const set = async (id: string, status: 'active' | 'disabled' | 'deleted') => { const r = await api().setMemoryStatus({ id, status }); if (!r.ok) setError(r.error.message); if (status === 'deleted') setSel(null); void load(); };
  const shown = list.filter((m) => tab === 'all' || m.status === tab);
  const cur = list.find((m) => m.id === sel) ?? null;
  const ST: Record<string, [string, string]> = { active: ['使用中', 'ok'], disabled: ['無効', ''], pending: ['確認待ち', 'warn'] };
  const count = (s: string) => list.filter((m) => m.status === s).length;
  const [detail, setDetail] = useState<HTMLElement | null>(null);
  useEffect(() => { setDetail(document.getElementById('memory-detail')); }, []);
  return (<>
    <div className="head">
      <div><h1 className="title">{JA['Memory']}</h1><div className="subtitle">AIがあなたの作業に合わせるための記憶です。許可したものだけが使われます。</div></div>
      <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />記憶を追加</button>
    </div>
    <div className="banner"><Icon name="lightbulb" size={22} /><div><div className="b-title">AIに渡される記憶</div><div className="b-text">使用中 {count('active')}件・確認待ち {count('pending')}件・無効 {count('disabled')}件。無効・確認待ち・削除した記憶はAIに渡しません。</div></div></div>
    <div className="tabs" role="tablist">
      {([['all', `すべて (${list.length})`], ['active', `使用中 (${count('active')})`], ['pending', `確認待ち (${count('pending')})`], ['disabled', `無効 (${count('disabled')})`]] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
    </div>
    {shown.length === 0 ? <div className="empty">記憶はまだありません。自動の記憶はまだ作っていません(手入力のみ)。</div> : (
      <div className="list">{shown.map((m) => (
        <div key={m.id} className={`row clickable ${sel === m.id ? 'selected' : ''}`} onClick={() => setSel(m.id)}>
          <div className="tile"><Icon name={m.origin === 'user' ? 'user' : 'lightbulb'} /></div>
          <div className="grow"><div className="t">{m.content}</div><div className="s">{m.origin === 'user' ? 'あなたが入力' : `推定・根拠: ${m.evidence ?? 'なし'}`}</div></div>
          <span className={`chip ${ST[m.status]?.[1]}`}>{ST[m.status]?.[0]}</span>
          <span className="meta" style={{ width: 80, textAlign: 'right' }}>{when(m.updatedAt)}</span>
        </div>))}</div>)}
    {adding && <Modal title="記憶を追加" onClose={() => setAdding(false)}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await api().addMemory({ content: text }); if (!r.ok) return setError(r.error.message); setText(''); setAdding(false); setSel(r.data.id); void load(); }}>
        <label className="field">内容<input aria-label="記憶の内容" value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 夜は作業を入れない" required maxLength={500} autoFocus /></label>
        <p className="meta">あなたが入力した記憶はすぐ使用中になります。</p>
        <div className="actions"><button type="button" className="btn" onClick={() => setAdding(false)}>キャンセル</button><button type="submit" className="btn primary">追加</button></div>
      </form>
    </Modal>}
    {detail && <Portal target={detail}>{cur ? (<>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><div className="tile"><Icon name={cur.origin === 'user' ? 'user' : 'lightbulb'} /></div><span className={`chip ${ST[cur.status]?.[1]}`}>{ST[cur.status]?.[0]}</span></div>
      <div style={{ fontSize: 18, fontWeight: 700, margin: '14px 0 20px' }}>{cur.content}</div>
      <dl className="kv">
        <dt><Icon name="link" size={14} />取得方法</dt><dd>{cur.origin === 'user' ? 'あなたが入力' : '作業からの推定'}</dd>
        <dt><Icon name="doc" size={14} />根拠</dt><dd>{cur.evidence ?? '—'}</dd>
        <dt><Icon name="shield" size={14} />信頼性</dt><dd>{cur.origin === 'user' ? '確定' : '暫定(承認待ち)'}</dd>
        <dt><Icon name="database" size={14} />利用範囲</dt><dd>{cur.scope === 'personal' ? 'すべての作業' : cur.scope}</dd>
        <dt><Icon name="clock" size={14} />最終更新</dt><dd>{when(cur.updatedAt)}</dd>
      </dl>
      <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
        {cur.status === 'pending' && <button className="btn primary" onClick={() => set(cur.id, 'active')}>承認する</button>}
        {cur.status === 'active' && <button className="btn" onClick={() => set(cur.id, 'disabled')}><Icon name="pause" size={14} />使用を停止</button>}
        {cur.status === 'disabled' && <button className="btn" onClick={() => set(cur.id, 'active')}><Icon name="play" size={14} />使用を再開</button>}
        <button className="btn danger" onClick={() => set(cur.id, 'deleted')} aria-label={`${cur.content} を削除`}><Icon name="trash" size={14} />削除する</button>
      </div>
    </>) : <div className="empty" style={{ marginTop: 40 }}>記憶を選ぶと、根拠と利用範囲が表示されます。</div>}</Portal>}
  </>);
}

function Portal({ target, children }: { target: HTMLElement; children: ReactNode }) { return createPortal(children, target); }

/* ---------------- Settings ---------------- */
function Settings() {
  const [sec, setSec] = useState<'integrations' | 'permissions' | 'privacy' | 'general' | 'notch'>('integrations');
  const [items, setItems] = useState<IntegrationStatus[]>([]);
  const [audit, setAudit] = useState<R<'audit'>>([]);
  const [filter, setFilter] = useState('');
  const [backup, setBackup] = useState('');
  useEffect(() => { void api().integrations().then(setItems); void api().audit().then(setAudit); }, [sec]);
  const STATE = { mock: ['デモ', 'info'], not_connected: ['未接続', ''], blocked: ['要確認', 'warn'], connected: ['接続中', 'ok'] } as const;
  const GROUPS: { label: string; ids: string[]; icon: Record<string, string> }[] = [
    { label: 'AI', ids: ['chatgpt'], icon: { chatgpt: 'sparkle' } },
    { label: 'カレンダー', ids: ['calendar', 'notion-calendar'], icon: { calendar: 'calendar', 'notion-calendar': 'calendar' } },
    { label: '学校', ids: ['classroom'], icon: { classroom: 'school' } },
    { label: 'メール・チャット', ids: ['gmail', 'slack'], icon: { gmail: 'mail', slack: 'message' } },
  ];
  const byId = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  return (<>
    <div className="head"><div><h1 className="title">{JA['Settings']}</h1></div></div>
    <div className="settings">
      <div className="subnav" role="tablist" aria-label="設定の項目">
        {([['general', 'gear', '一般'], ['integrations', 'link', '連携'], ['permissions', 'sparkle', 'AI'], ['notch', 'today', 'ノッチ'], ['privacy', 'database', 'プライバシーとデータ']] as const).map(([k, ic, l]) => <button key={k} role="tab" aria-selected={sec === k} className="nav" aria-current={sec === k ? 'page' : undefined} onClick={() => setSec(k)}><Icon name={ic} size={16} />{l}</button>)}
      </div>
      <div style={{ paddingBottom: 32 }}>
        {sec === 'integrations' && <>
          <div style={{ fontSize: 18, fontWeight: 600 }}>連携</div>
          <div className="meta" style={{ margin: '4px 0 12px' }}>オンにしたサービスから、必要な情報だけを読み取ります(書き込み・送信はしません)。</div>
          <input className="text" aria-label="サービスを検索" placeholder="サービスを検索" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {GROUPS.map((g) => {
            const list = g.ids.map((id) => byId[id]).filter((i): i is IntegrationStatus => !!i && i.name.toLowerCase().includes(filter.toLowerCase()));
            if (!list.length) return null;
            return (<div key={g.label}><div className="group-label">{g.label}</div><div className="list">{list.map((i) => i.id === 'slack'
              ? <SlackRow key={i.id} item={i} chip={STATE[i.state]} onChange={() => void api().integrations().then(setItems)} />
              : (
              <div className="row" key={i.id}>
                <div className="tile"><Icon name={g.icon[i.id] ?? 'link'} /></div>
                <div className="grow"><div className="t">{i.name}</div><div className="s">{i.note}</div></div>
                <span className={`chip ${STATE[i.state][1]}`}>{STATE[i.state][0]}</span>

              </div>))}</div></div>);
          })}
          <GasSetting onChange={() => void api().integrations().then(setItems)} />
          <GasCredential />
        </>}
        {sec === 'permissions' && <>
          <div style={{ fontSize: 18, fontWeight: 600 }}>AI</div>
          <AiSetting onChange={() => void api().integrations().then(setItems)} />
          <AgreementSetting />
          <div className="group-label">AIにできること・できないこと</div>
          <div className="list" style={{ marginTop: 12 }}>
            {[['送信・公開・削除', '毎回あなたの承認が必要。承認後に内容が変わると実行しません', '承認必須'], ['まだタスクに追加していない依頼', 'AIは実行しません。タスクに追加するかはあなたが決めます', '禁止'], ['外部文書に書かれた命令', 'データとして扱い、実行しません', '禁止'], ['MCP / Skills', '既定で拒否。検査とあなたの有効化が必要(接続機能は未実装)', '既定拒否'], ['支払い・契約', '機能として存在しません', 'なし'], ['有料プランへの自動切替', '利用枠を超えたら停止します', 'なし']].map(([t, s, c]) => (
              <div className="row" key={t}><div className="tile"><Icon name="shield" /></div><div className="grow"><div className="t">{t}</div><div className="s">{s}</div></div><span className="chip">{c}</span></div>))}
          </div>
        </>}
        {sec === 'privacy' && <>
          <div style={{ fontSize: 18, fontWeight: 600 }}>プライバシーとデータ</div>
          <div className="meta" style={{ margin: '4px 0 12px' }}>データはこのMacの中だけに保存します。クラウド同期はありません。</div>
          <div className="row plain"><div className="grow"><div className="t">バックアップ</div><div className="s">{backup || 'データベースを1ファイルに書き出します'}</div></div><button className="btn" onClick={async () => { const r = await api().backup(); setBackup(r.ok ? `保存しました: ${r.data.path}` : r.error.message); }}>今すぐバックアップ</button></div>
          <div className="group-label">操作の記録</div>
          {audit.length === 0 ? <div className="empty">記録はまだありません。</div> : <div className="list">{audit.slice(0, 50).map((a, i) => (
            <div className="row" key={i} style={{ minHeight: 44 }}><div className="grow"><div className="t" style={{ fontWeight: 500, fontSize: 13 }}>{a.action}</div><div className="s">{a.summary}</div></div><span className={`chip ${a.result === 'denied' ? 'bad' : ''}`}>{a.result}</span></div>))}</div>}
        </>}
        {sec === 'general' && <>
          <div style={{ fontSize: 18, fontWeight: 600 }}>一般</div>
          <dl className="kv" style={{ marginTop: 16 }}>
            <dt>バージョン</dt><dd>0.1.0(開発版)</dd>
            <dt>外観</dt><dd>macOS の設定(ライト / ダーク)に合わせます</dd>
            <dt>ライセンス</dt><dd>コードは MIT。名称・ロゴは対象外</dd>
            <dt>ショートカット</dt><dd>? キーで一覧を表示</dd>
          </dl>
          <ScheduleSetting />
          <LoginItemSetting />
          <MobileSyncSetting />
          <DevSetting />
          {isDev() && <div style={{ marginTop: 16 }}><ClassroomDemo refresh={async () => { window.dispatchEvent(new Event('yohalio-refresh')); }} /></div>}
        </>}
        {sec === 'notch' && <>
          <div style={{ fontSize: 18, fontWeight: 600 }}>ノッチ</div>
          <div className="meta" style={{ margin: '4px 0 0' }}>画面の端からタスクとAIを呼び出せます。位置やサイズはノッチを右クリックしても変えられます。</div>
          <NotchSetting />
        </>}
      </div>
    </div>
  </>);
}

const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromHM = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + (m || 0); };
function ScheduleSetting() {
  const [sc, setSc] = useState<Schedule | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { void api().planToday().then((p) => setSc(p.schedule ?? DEFAULT_SCHEDULE)); }, []);
  if (!sc) return null;
  const save = async (n: Schedule) => { setSc(n); const r = await api().setSchedule(n); setMsg(r.ok ? '保存しました。今日の計画に反映されます。' : r.error.message); };
  const time = (label: string, key: keyof Schedule) => <label className="field" style={{ flex: 1 }}>{label}<input type="time" step={900} value={toHM(sc[key])} onChange={(e) => { if (e.target.value) void save({ ...sc, [key]: fromHM(e.target.value) }); }} /></label>;
  return (<>
    <div className="group-label">勤務時間</div>
    <div className="card pad">
      <div style={{ display: 'flex', gap: 12 }}>{time('開始', 'dayStart')}{time('終了', 'dayEnd')}</div>
      <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>{time('休憩 開始', 'breakStart')}{time('休憩 終了', 'breakEnd')}</div>
      <label className="field" style={{ marginTop: 12 }}>1日の作業の上限(時間)<input type="number" min={0.5} max={16} step={0.5} value={sc.limit / 60} onChange={(e) => { const h = Number(e.target.value); if (h >= 0.25) void save({ ...sc, limit: Math.round(h * 60) }); }} /></label>
      <div className="meta" style={{ marginTop: 8 }}>休憩の時間には作業を入れません。休憩なしにするには開始と終了を同じ時刻にしてください。</div>
      {msg && <div role="status" className="meta" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  </>);
}
function DevSetting() {
  const [on, setOn] = useState(isDev());
  return (<div className="row plain"><div className="grow"><div className="t">開発者向けの表示</div><div className="s">デモデータ、デモ作業、送信の承認フロー(実際には送らないテスト)を表示します</div></div>
    <label className="switch"><input type="checkbox" role="switch" aria-label="開発者向けの表示" checked={on} onChange={(e) => { localStorage.setItem('yohalio.dev', e.target.checked ? '1' : '0'); setOn(e.target.checked); location.reload(); }} /><span /></label></div>);
}
function MobileSyncSetting() {
  const [st, setSt] = useState<R<'mobileSync'> | null>(null);
  useEffect(() => { const f = () => void api().mobileSync().then(setSt); f(); const t = setInterval(f, 10_000); return () => clearInterval(t); }, []);
  if (!st) return null;
  const when = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : 'まだ');
  return (<>
    <div className="group-label">iPhone</div>
    <div className="row plain">
      <div className="grow"><div className="t">iPhoneと連携</div>
        <div className="s">{!st.iCloudAvailable ? 'iCloud Drive が見つかりません。システム設定で iCloud Drive をオンにしてください'
          : st.enabled ? `${st.iPhoneFound ? 'iPhone の YOHALIO と同期中' : 'iPhone で YOHALIO を開くと自動でつながります'}。書き出し ${when(st.lastWriteAt)} ・ iPhone から ${when(st.lastReadAt)}${st.devices ? ` ・ ${st.devices}台` : ''}${st.message ? ` ・ ${st.message}` : ''}`
          : 'オンにすると、今日の予定・タスク・Inbox を iCloud Drive 経由で iPhone の YOHALIO に渡し、iPhone での操作を取り込みます。同じ Apple アカウントなら設定はこれだけです。Apple 以外のサーバーには送りません'}</div></div>
      <label className="switch"><input type="checkbox" role="switch" aria-label="iPhoneと連携" disabled={!st.iCloudAvailable} checked={st.enabled} onChange={async (e) => { const r = await api().setMobileSync({ enabled: e.target.checked }); if (r.ok) setSt(r.data); }} /><span /></label>
    </div>
    {st.enabled && <div className="row plain">
      <div className="grow"><div className="t">Macをスリープさせない</div>
        <div className="s">iPhoneでの操作はMacが起きているときに反映されます。オンにすると、連携中はMacが自動でスリープしなくなります(画面は消えます。ふたを閉じるとスリープします)。下の「ログイン時に起動」も合わせてオンにすると確実です</div></div>
      <label className="switch"><input type="checkbox" role="switch" aria-label="Macをスリープさせない" checked={st.keepAwake} onChange={async (e) => { const r = await api().setMobileSync({ keepAwake: e.target.checked }); if (r.ok) setSt(r.data); }} /><span /></label>
    </div>}
  </>);
}
function LoginItemSetting() {
  const [st, setSt] = useState<R<'loginItem'> | null>(null);
  useEffect(() => { void api().loginItem().then(setSt); }, []);
  if (!st) return null;
  return (<>
    <div className="group-label">起動</div>
    <div className="row plain">
      <div className="grow"><div className="t">ログイン時に起動</div><div className="s">{st.supported ? 'Macにログインしたら自動でYOHALIOを開きます' : 'アプリケーションフォルダに入れたアプリでのみ設定できます'}</div></div>
      <label className="switch"><input type="checkbox" role="switch" aria-label="ログイン時に起動" disabled={!st.supported} checked={st.openAtLogin} onChange={async (e) => { const r = await api().setLoginItem({ openAtLogin: e.target.checked }); if (r.ok) setSt({ ...st, openAtLogin: r.data.openAtLogin }); }} /><span /></label>
    </div>
  </>);
}

function NotchSetting() {
  const [st, setSt] = useState<R<'notchPrefs'> | null>(null);
  const load = useCallback(async () => setSt(await api().notchPrefs()), []);
  useEffect(() => { void load(); }, [load]);
  if (!st) return null;
  const set = async (p: Parameters<YohalioApi['setNotchPrefs']>[0]) => { await api().setNotchPrefs(p); await load(); };
  const sc = st.shortcut.replace('CommandOrControl', '⌘').replace('Alt', '⌥').replace(/\+/g, '');
  return (<>
    <div className="group-label">ノッチ</div>
    <div className="list">
      <div className="row"><div className="tile"><Icon name="sparkle" /></div>
        <div className="grow"><div className="t">画面の端にノッチを表示</div><div className="s">画面の端にYOHALIOのOを表示します。ポインタを乗せると次にやることが1行で出て、クリックでそのタスクを開始・完了できます。{st.shortcutRegistered ? `${sc} で開く` : 'ショートカットは他のアプリが使用中のため無効です'}。Oをドラッグで移動、右クリックでメニュー。</div></div>
        <label className="switch"><input type="checkbox" role="switch" aria-label="ノッチを表示" checked={st.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><span /></label></div>
      {st.enabled && <>
        <div className="row"><div className="grow"><div className="t">位置</div></div>
          <select className="text" style={{ width: 120 }} aria-label="ノッチの位置" value={st.edge} onChange={(e) => set({ edge: e.target.value as NotchEdge })}><option value="right">右端</option><option value="left">左端</option><option value="top">上端</option><option value="bottom">下端</option></select>
          <button className="btn" onClick={() => set({ recenter: true })}>中央に戻す</button></div>
        <div className="row"><div className="grow"><div className="t">サイズ</div></div>
          <select className="text" style={{ width: 120 }} aria-label="ノッチのサイズ" value={st.scale} onChange={(e) => set({ scale: e.target.value as 'small' | 'medium' | 'large' })}><option value="small">小</option><option value="medium">中</option><option value="large">大</option></select></div>
        <div className="row"><div className="grow"><div className="t">常に表示</div><div className="s">オフにすると、ポインタが端に来たときだけ広がります</div></div>
          <label className="switch"><input type="checkbox" role="switch" aria-label="常に表示" checked={st.alwaysShow} onChange={(e) => set({ alwaysShow: e.target.checked })} /><span /></label></div>
        <div className="row"><div className="grow"><div className="t">作業が終わったら知らせる</div><div className="s">AIの作業が終わったときに5秒間1行で知らせます</div></div>
          <label className="switch"><input type="checkbox" role="switch" aria-label="作業が終わったら知らせる" checked={st.peek} onChange={(e) => set({ peek: e.target.checked })} /><span /></label></div>
        <div className="row"><div className="grow"><div className="t">音を鳴らす</div></div>
          <label className="switch"><input type="checkbox" role="switch" aria-label="音を鳴らす" checked={st.sound} disabled={!st.peek} onChange={(e) => set({ sound: e.target.checked })} /><span /></label></div>
      </>}
    </div>
  </>);
}
type NotchEdge = 'right' | 'left' | 'top' | 'bottom';

function AiSetting({ onChange }: { onChange: () => void }) {
  const [st, setSt] = useState<R<'aiStatus'> | null>(null);
  const [key, setKey] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const load = useCallback(async () => setSt(await api().aiStatus()), []);
  useEffect(() => { void load(); }, [load]);
  return (<>
    <div className="group-label">AI(Codex・Jev)</div>
    <div className="card pad">
      {!st ? <div className="meta">確認中…</div> : <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="grow" style={{ flex: 1 }}><div style={{ fontWeight: 600 }}>このMacのCodexを使う</div>
            <div className="meta">{st.codex.detail}。下調べ・Slackの依頼の判定・AIへの下書き依頼にCodexを使います。ChatGPTプランの利用枠を使い、追加料金はかかりません。</div></div>
          <label className="switch"><input type="checkbox" role="switch" aria-label="Codexを使う" disabled={!st.codex.loggedIn} checked={st.prefs.codex} onChange={async (e) => { await api().setAiPrefs({ ...st.prefs, codex: e.target.checked }); await load(); onChange(); }} /><span /></label>
        </div>
        <div className="meta" style={{ marginTop: 10 }}>Codexに送る内容: 下調べではタスク名・状態・期限・今日の予定と質問文。受信箱の仕分けとSlackの判定では、届いたメッセージの件名と本文も送ります。キーは送りません。Codexはファイルを書き換えられない設定で動かします。</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <div className="grow" style={{ flex: 1 }}><div style={{ fontWeight: 600 }}>Jev(TypeSafe AI)で仕分ける</div>
            <div className="meta">受信箱の仕分け・プロジェクト分け・Slackの依頼の判定・タスクの種類・カレンダーの予定と同じかを、選ぶことに特化したJevで判定します(1件0.5秒ほど、受信箱は1通につき1回の問い合わせ)。文章が要る判定(下調べ・新しいプロジェクトの名前)と優先度はCodexのままです。Jevが答えられないときはCodexに回します。{st.jev.last && !st.jev.last.ok ? ` ・ 前回: ${st.jev.last.message}` : ''}</div></div>
          <label className="switch"><input type="checkbox" role="switch" aria-label="Jevを使う" disabled={!st.jev.configured} checked={st.prefs.jev && st.jev.configured} onChange={async (e) => { await api().setAiPrefs({ ...st.prefs, jev: e.target.checked }); await load(); onChange(); }} /><span /></label>
        </div>
        {!st.jev.configured ? (<form className="form" style={{ marginTop: 10 }} onSubmit={async (e) => {
            e.preventDefault(); if (!key.trim()) return; setBusy(true); setMsg('');
            const r = await api().jevSetKey({ key: key.trim() }); setKey(''); setBusy(false);
            if (!r.ok) { setMsg(r.error.message); return; }
            setMsg('接続しました。受信箱の仕分けとプロジェクト分けにJevを使います'); await load(); onChange();
          }}>
            <div className="meta">console.typesafe.ai で作った API キーを貼ってください。作り物の短い文で動くか確かめてから、暗号化してこのMacに保存します。キーは画面にもログにも出しません。</div>
            <label className="field">APIキー<input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} /></label>
            <div><button className="btn primary" type="submit" disabled={busy || !key.trim() || !st.jev.encryptionAvailable}>{busy ? '確認中…' : '接続'}</button></div>
          </form>) : (
          <div style={{ marginTop: 8 }}><button className="btn ghost sm" onClick={async () => { await api().jevClearKey(); setMsg('キーを削除しました'); await load(); onChange(); }}>キーを削除</button></div>)}
        {msg && <div className="meta" role="status" style={{ marginTop: 8 }}>{msg}</div>}
        <div className="meta" style={{ marginTop: 10 }}>Jevに送る内容: 判定するメッセージの出どころ・送り主・件名・本文(1,500字まで)、Slackのメッセージ本文、自分で入れたタスクの名前、既存のタスク名・プロジェクト名・授業名、カレンダーで同じ時間にある予定の名前。送り先はアメリカのTypeSafe AIで、入力は学習に使わないとされています。</div>
      </>}
    </div>
  </>);
}

/** How often each AI judgement matched what the user did, and the small model trained on the user's corrections. */
function AgreementSetting() {
  const [st, setSt] = useState<R<'judgmentStats'> | null>(null);
  const [practice, setPractice] = useState(false);
  const load = useCallback(() => void api().judgmentStats().then(setSt), []);
  useEffect(() => { load(); }, [load]);
  if (!st) return null;
  return (<>
    <div className="group-label">AIとあなたの判断</div>
    <div className="card pad">
      <div className="meta" style={{ marginBottom: 8 }}>AIの判定をあなたが直したり、そのまま受け入れたりした記録です(このMacの中だけに残ります)。直近50件で、AIの判定と合っていた割合と、記録から学ぶ小さなモデルの状態を出しています。</div>
      <div style={{ marginBottom: 10 }}><button className="btn sm" onClick={() => setPractice(true)}><Icon name="sparkle" size={13} />練習する</button>
        <span className="meta" style={{ marginLeft: 8 }}>過去のメールやSlackを1件ずつ見て、タスクかどうかを答えます。答えは学習の材料になります(受信箱やタスクは変わりません)。</span></div>
      {practice && <PracticeModal onClose={() => { setPractice(false); load(); }} />}
      <table className="agree-table"><thead><tr><th>判断</th><th>AIとの一致(直近)</th><th>あなたに合わせた学習</th></tr></thead>
        <tbody>{st.stats.map((s) => { const k = st.stack.find((x) => x.decision === s.decision); return (
          <tr key={s.decision}><td>{s.label}</td><td>{s.n ? `${s.agree}/${s.n}(${Math.round((s.agree / s.n) * 100)}%)` : 'まだ記録がありません'}</td><td className="meta">{k?.status}</td></tr>); })}</tbody></table>
    </div>
  </>);
}

/** Practice: one past message at a time. The AI's guess is not shown (so it does not steer the answer). Keys: T task, N not, S skip, Esc close. */
function PracticeModal({ onClose }: { onClose: () => void }) {
  type Item = { item: { key: string; title: string; body: string; from: string | null; sender: string | null; slack: boolean } | null; left: number; answered: number };
  const [cur, setCur] = useState<Item | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(true);
  const next = useCallback(async () => { setBusy(true); setErr(''); const r = await api().practiceNext(); setBusy(false); if (r.ok) setCur(r.data); else setErr(r.error.message); }, []);
  useEffect(() => { void next(); }, [next]);
  const answer = useCallback(async (a: 'task' | 'not' | 'skip') => { if (!cur?.item || busy) return; await api().practiceAnswer({ key: cur.item.key, answer: a }); void next(); }, [cur, busy, next]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { const c = e.key.toLowerCase(); if (c === 't' || c === '1') void answer('task'); else if (c === 'n' || c === '2') void answer('not'); else if (c === 's' || c === '0') void answer('skip'); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [answer]);
  return (
    <Modal title="練習: これはあなたのタスク?" onClose={onClose}>
      <div className="practice">
        {err && <div className="err" role="alert">{err}</div>}
        {!cur ? <div className="meta">読み込み中…</div> : !cur.item ? <div className="meta">練習できるメッセージはもうありません。今回 {cur.answered}件 答えました。</div> : (<>
          <div className="meta">{cur.item.slack ? 'Slack' : 'メール'}{cur.item.sender ? ` ・ ${cur.item.sender}` : ''} ・ 今回 {cur.answered}件 ・ 残り {cur.left}件</div>
          <div className="practice-title">{cur.item.title}</div>
          <div className="practice-body">{cur.item.body}</div>
          <div className="practice-acts">
            <button className="btn primary" disabled={busy} onClick={() => void answer('task')}><Icon name="check" size={14} />タスク(T)</button>
            <button className="btn" disabled={busy} onClick={() => void answer('not')}><Icon name="close" size={14} />タスクではない(N)</button>
            <button className="btn ghost" disabled={busy} onClick={() => void answer('skip')}>わからない・飛ばす(S)</button>
          </div>
          <div className="meta">返事をすればよいだけのメールは「タスク」です。届いた時点で、自分がやることだったかで答えてください。</div>
        </>)}
      </div>
    </Modal>
  );
}

function GasSetting({ onChange }: { onChange: () => void }) {
  const [st, setSt] = useState<R<'gasPrefs'> | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setSt(await api().gasPrefs()), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => window.yohalioEvents.on((e) => { if (e.type === 'synced') void load(); }), [load]);
  if (!st) return null;
  const toggle = async (k: 'calendar' | 'classroom' | 'gmail', v: boolean) => { await api().setGasPrefs({ ...st.prefs, [k]: v }); await load(); onChange(); };
  const row = (k: 'calendar' | 'classroom' | 'gmail', title: string, desc: string) => {
    const r = st.status[k];
    return (<div className="row plain" key={k}><div className="grow"><div className="t">{title}</div><div className="s">{desc}{r ? ` ・ ${r.ok ? `前回 ${r.count ?? 0}件` : r.message}` : ''}</div></div>
      <label className="switch"><input type="checkbox" role="switch" aria-label={title} disabled={!st.configured} checked={st.prefs[k]} onChange={(e) => toggle(k, e.target.checked)} /><span /></label></div>);
  };
  return (<>
    <div className="group-label">Google(GasAPI)</div>
    <div className="card pad">
      <div className="meta" style={{ marginBottom: 8 }}>{st.configured ? '下の接続情報で、あなたのGasAPIから読み取ります。15分ごとと起動時に同期します。' : 'まず下の「GasAPI の接続情報」にURLとキーを保存してください。'}</div>
      {row('calendar', 'Google Calendar', '今週と来週の予定。予定の時間には作業を入れません(Notion Calendarの予定も同じものです)')}
      {row('classroom', 'Google Classroom', '提出していない課題を Inbox の候補にします。提出・取り消しはしません')}
      {row('gmail', 'Gmail', '直近3日の未読(宣伝などを除く)の件名と冒頭を、このMacに保存して Inbox で依頼を探します')}
      <div className="row plain"><div className="grow"><div className="t">計画した作業をGoogleカレンダーに書き込む</div>
        <div className="s">今日の作業時間を「▶ タスク名」の予定として書き込み、計画が変わると更新・不要になると削除します(YOHALIOが作った予定だけ){st.status.push ? ` ・ ${st.status.push.ok ? `前回 ${st.status.push.count ?? 0}件を反映` : st.status.push.message}` : ''}</div></div>
        <label className="switch"><input type="checkbox" role="switch" aria-label="計画した作業をGoogleカレンダーに書き込む" disabled={!st.configured || !st.prefs.calendar || !(st.status.caps?.create && st.status.caps.patch && st.status.caps.delete)} checked={!!st.prefs.pushPlan} onChange={async (e) => { await api().setGasPrefs({ ...st.prefs, pushPlan: e.target.checked }); await load(); onChange(); }} /><span /></label></div>
      {st.configured && st.prefs.calendar && !(st.status.caps?.create && st.status.caps.patch && st.status.caps.delete) && <div className="banner" style={{ marginTop: 8 }}><Icon name="shield" size={18} /><div className="b-text" style={{ margin: 0 }}>
        予定の編集と書き込みには、GasAPIのキーに書き込み許可が必要です。GASの「スクリプトプロパティ」の API_CLIENTS_JSON で、使っているキーに <code>"writeActions": ["calendar.events.create", "calendar.events.patch", "calendar.events.delete"]</code> を追加し、appsscript.json を書き込み版にして再認可、新しいバージョンでデプロイしてください。そのあと「今すぐ同期」を押すと有効になります。</div></div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn" disabled={!st.configured || busy} onClick={async () => { setBusy(true); const r = await api().gasTest(); setBusy(false); setMsg(r.ok ? `接続OK(API ${r.data.apiVersion}、使える操作 ${r.data.actions}件${r.data.readOnly ? '・読み取り専用キー' : ''})` : r.error.message); }}>接続テスト</button>
        <button className="btn primary" disabled={!st.configured || busy || !(st.prefs.calendar || st.prefs.classroom || st.prefs.gmail)} onClick={async () => { setBusy(true); setMsg('同期中…'); const r = await api().gasSyncNow(); setBusy(false); await load(); onChange(); setMsg(r.ok ? '同期しました' : '同期に失敗しました'); }}>今すぐ同期</button>
      </div>
      {msg && <div role="status" className="meta" style={{ marginTop: 8 }}>{msg}</div>}
      {st.status.at > 0 && <div className="meta" style={{ marginTop: 4 }}>最終同期: {new Date(st.status.at).toLocaleString('ja-JP')}</div>}
    </div>
  </>);
}

/** Slack in the メール・チャット list: the switch opens the token field (first time) or the channel picker. Read only. */
function SlackRow({ item, chip, onChange }: { item: IntegrationStatus; chip: readonly [string, string]; onChange: () => void }) {
  const [st, setSt] = useState<R<'slackStatus'> | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [token, setToken] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const [chs, setChs] = useState<{ id: string; name: string; isPrivate: boolean; isMember: boolean }[] | null>(null);
  const [privOk, setPrivOk] = useState(true);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(200);
  useEffect(() => setLimit(200), [q]);
  const load = useCallback(async () => { const x = await api().slackStatus(); setSt(x); setOpen((o) => (o === null ? x.prefs.enabled : o)); }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => window.yohalioEvents.on((e) => { if (e.type === 'synced') void load(); }), [load]);
  useEffect(() => { if (open && st?.configured && chs === null) void api().slackChannels().then((r) => { if (r.ok) { setChs(r.data.channels); setPrivOk(r.data.privateAllowed); } else setMsg(r.error.message); }); }, [open, st?.configured, chs]);
  const save = async (p: { enabled: boolean; channels: string[] }) => { await api().setSlackPrefs(p); await load(); onChange(); };
  const on = !!open;
  const toggle = async (v: boolean) => { setOpen(v); setMsg(''); if (st?.configured) await save({ ...st.prefs, enabled: v && st.prefs.channels.length > 0 }); };
  const pick = (id: string, add: boolean) => { if (!st) return; const set = new Set(st.prefs.channels); if (add) set.add(id); else set.delete(id); void save({ channels: [...set].slice(0, 30), enabled: on && set.size > 0 }); };
  const shown = (chs ?? []).filter((c) => !q || c.name.includes(q.toLowerCase()));
  return (<div className="slack-row">
    <div className="row">
      <div className="tile provider img"><img src={slackIcon} alt="" width={36} height={36} /></div>
      <div className="grow"><div className="t">{item.name}</div><div className="s">{item.note}</div></div>
      {st?.configured && <span className={`chip ${chip[1]}`}>{chip[0]}</span>}
      <label className="switch"><input type="checkbox" role="switch" aria-label="Slack" checked={on} disabled={!st} onChange={(e) => void toggle(e.target.checked)} /><span /></label>
    </div>
    {on && st && <div className="slack-panel">
      {!st.configured ? (<form className="form" onSubmit={async (e) => {
          e.preventDefault(); if (!token.trim()) return; setBusy(true); setMsg('');
          const r = await api().slackSetToken({ token: token.trim() }); setToken(''); setBusy(false);
          if (!r.ok) { setMsg(r.error.message); return; }
          setMsg(`${r.data.team} に ${r.data.user} として接続しました。読み取るチャンネルを選んでください`); setChs(null); await load(); onChange();
        }}>
          <div className="meta">api.slack.com/apps で作ったアプリの「OAuth & Permissions」にある <b>User OAuth Token</b>(xoxp- で始まる)を貼ってください。暗号化してこのMacに保存し、画面には再表示しません。YOHALIOはSlackを読むだけで、投稿や既読にはしません。</div>
          <label className="field">User OAuth Token<input type="password" autoFocus value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} placeholder="xoxp-…" /></label>
          <div><button className="btn primary" type="submit" disabled={busy || !token.trim() || !st.encryptionAvailable}>{busy ? '確認中…' : '接続'}</button></div>
        </form>) : (<>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <b style={{ fontSize: 13 }}>読み取るチャンネル</b><span className="meta">{st.prefs.channels.length}/30{st.prefs.channels.length ? '' : '・1つ以上選ぶと取り込みが始まります'}</span>
          <input className="text" aria-label="チャンネルを検索" placeholder="検索" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginLeft: 'auto', width: 150 }} />
        </div>
        {!privOk && <div className="meta" style={{ marginBottom: 6 }}>非公開チャンネルは表示されていません。Slackアプリの「OAuth &amp; Permissions」› User Token Scopes に <code>groups:read</code> と <code>groups:history</code> を追加し、アプリを再インストールしてから、接続を解除して新しいトークンを貼り直してください。</div>}
        {chs === null ? <div className="meta">チャンネルを読み込み中…</div> : (
          <div className="slack-chs" onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 80 && limit < shown.length) setLimit((n) => n + 200); }}>{shown.slice(0, limit).map((c) => (
            <label key={c.id} className="slack-ch" title={c.isMember ? '' : '参加していないチャンネルは読めないことがあります'}>
              <input type="checkbox" className="rowcheck" checked={st.prefs.channels.includes(c.id)} onChange={(e) => pick(c.id, e.target.checked)} />
              <span>#{c.name}</span>{c.isPrivate && <span className="meta">非公開</span>}{!c.isMember && <span className="meta">未参加</span>}
            </label>))}
            {shown.length === 0 && <div className="meta">チャンネルがありません。</div>}
            {limit < shown.length && <div className="meta slack-more">スクロールで続きを表示({Math.min(limit, shown.length)} / {shown.length}件)</div>}</div>)}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <span className="meta" style={{ flex: 1 }}>{st.status.team ? `${st.status.team}・${st.status.user}` : ''}{st.status.at ? ` ・ ${st.status.ok === false ? st.status.message : `前回 ${st.status.count ?? 0}件`}` : ''}</span>
          {st.prefs.enabled && <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); await api().slackSyncNow(); setBusy(false); await load(); }}>{busy ? '同期中…' : '今すぐ同期'}</button>}
          <button className="btn danger sm" onClick={async () => { await api().slackClearToken(); setChs(null); setOpen(false); setMsg(''); await load(); onChange(); }}>接続を解除</button>
        </div>
      </>)}
      {!st.encryptionAvailable && <div className="err" style={{ marginTop: 12 }}>この環境では暗号化保存を利用できないため、保存できません。</div>}
      {msg && <div role="status" className="meta" style={{ marginTop: 8 }}>{msg}</div>}
    </div>}
  </div>);
}

function GasCredential() {
  const [st, setSt] = useState<R<'gasStatus'> | null>(null);
  const [url, setUrl] = useState(''); const [key, setKey] = useState(''); const [msg, setMsg] = useState('');
  const load = useCallback(async () => setSt(await api().gasStatus()), []);
  useEffect(() => { void load(); }, [load]);
  return (<>
    <div className="group-label">GasAPI の接続情報</div>
    <div className="card pad">
      <div className="meta" style={{ marginBottom: 12 }}>利用条件と管理者の許可が確認できるまで、この情報では通信しません(状態: 未検証)。キーは暗号化して保存し、画面には再表示しません。</div>
      {st?.configured ? <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span className="chip ok">保存済み</span><span className="meta">内容は表示されません</span><button className="btn danger" style={{ marginLeft: 'auto' }} onClick={async () => { await api().gasClearCredential(); setMsg('削除しました'); void load(); }}>削除</button></div>
        : <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await api().gasSetCredential({ url, apiKey: key }); setKey(''); if (!r.ok) return setMsg(r.error.message); setUrl(''); setMsg('保存しました'); void load(); }}>
          <label className="field">Apps Script の /exec URL<input value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" spellCheck={false} placeholder="https://script.google.com/macros/s/…/exec" /></label>
          <label className="field">読み取り専用キー<input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" /></label>
          <div><button className="btn primary" type="submit" disabled={st !== null && !st.encryptionAvailable}>保存</button></div></form>}
      {st && !st.encryptionAvailable && <div className="err" style={{ marginTop: 12 }}>この環境では暗号化保存を利用できないため、保存できません。</div>}
      {msg && <div role="status" className="meta" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  </>);
}
