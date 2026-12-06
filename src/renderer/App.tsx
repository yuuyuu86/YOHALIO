import { useCallback, useEffect, useState } from 'react';
import type { YohalioApi, Extraction, IntegrationStatus, PlanView, Recipient, TaskRow } from '../shared/api';

type Screen = 'Today' | 'Inbox' | 'Projects' | 'Calendar' | 'AI Agents' | 'Memory' | 'Settings';
const SCREENS: Screen[] = ['Today', 'Inbox', 'Projects', 'Calendar', 'AI Agents', 'Memory'];
interface Run { runId: string; taskTitle: string; artifact: { name: string; content: string }; notice: string }
interface Pending { approvalId: string; payloadDigest: string; to: string; body: string; status: 'pending' | 'granted' | 'rejected' | 'sent' }
const api = () => window.yohalio;
const Demo = () => <span className="demo">デモ</span>;

export function App() {
  const [screen, setScreen] = useState<Screen>('Today');
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [inbox, setInbox] = useState<{ sourceId: string; content: string; status: string }[]>([]);
  const [plan, setPlan] = useState<PlanView>({ placed: [], unplaced: [] });
  const [runs, setRuns] = useState<Run[]>([]);
  const [error, setError] = useState('');
  const [projects, setProjects] = useState<{ id: string; name: string; status: string; total: number; completed: number }[]>([]);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ kind: string; id: string; text: string }[]>([]);
  const [note, setNote] = useState('');
  const refresh = useCallback(async () => {
    setTasks(await api().tasks());
    setInbox(await api().inbox());
    setPlan(await api().planToday());
    setProjects(await api().projects());
  }, []);
  const [boot, setBoot] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => { refresh().then(() => setBoot('ready'), () => setBoot('error')); }, [refresh]);
  const fail = (m: string) => setError(m);
  const toMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  const workMin = plan.placed.reduce((a, p) => a + toMin(p.end) - toMin(p.start), 0);
  const candidates = tasks.filter((t) => t.status === 'detected');
  const active = tasks.filter((t) => (t.commitment === 'accepted' || t.commitment === 'not_required') && t.status !== 'completed');

  if (boot !== 'ready') return (
    <div className="splash" role={boot === 'error' ? 'alert' : 'status'}>
      <img src="./symbol-white.svg" alt="" width={72} height={72} />
      <div className="splash-name">YOHALIO</div>
      {boot === 'loading' ? <div className="splash-tag">Less management. More life.</div>
        : <div className="splash-tag">起動に失敗しました。アプリを再起動してください。データは変更されていません。</div>}
    </div>);
  return (
    <div className="app">
      <nav className="side" aria-label="メイン">
        <img className="logo l" src="./lockup-horizontal-black.svg" alt="YOHALIO" />
        <img className="logo d" src="./lockup-horizontal-white.svg" alt="YOHALIO" />
        <input aria-label="検索" placeholder="検索" value={q} onChange={async (e) => { setQ(e.target.value); setHits(e.target.value.trim() ? await api().search({ q: e.target.value }) : []); }} />
        {hits.length > 0 && <div className="meta" role="status">{hits.map((h) => <div key={h.kind + h.id}>{h.kind === 'task' ? 'タスク' : '取込'}: {h.text.slice(0, 24)}</div>)}</div>}
        {SCREENS.map((s) => (
          <button key={s} className="nav" aria-current={screen === s ? 'page' : undefined} onClick={() => { setError(''); setScreen(s); }}>
            <span>{s}</span>{s === 'Inbox' && candidates.length > 0 && <span className="badge">{candidates.length}</span>}
          </button>
        ))}
        <div className="meta" style={{ margin: '24px 12px 4px', borderTop: '1px solid var(--border)', paddingTop: 16 }}>PROJECTS</div>
        {projects.slice(0, 6).map((p) => <button key={p.id} className="nav" onClick={() => setScreen('Projects')}><span>{p.name}</span><span className="badge">{p.completed}/{p.total}</span></button>)}
        <button className="nav" onClick={() => setScreen('Projects')}>+ 新規プロジェクト</button>
        <div className="spacer" />
        <button className="nav" aria-current={screen === 'Settings' ? 'page' : undefined} onClick={() => setScreen('Settings')}>Settings</button>
      </nav>
      <main className="main">
        {error && <div role="alert" className="err">{error}</div>}
        {note && <div role="status" className="meta">{note} <button className="btn" onClick={async () => { const r = await api().undo(); setNote(r.ok ? `元に戻しました: ${r.data.label}` : ''); if (!r.ok) fail(r.error.message); void refresh(); }}>元に戻す</button></div>}
        {screen === 'Today' && <Today tasks={active} onStart={async (t) => { const r = await api().startTask({ taskId: t.id, expectedVersion: t.version }); if (!r.ok) fail(r.error.message); void refresh(); }} onEdit={async (t, p) => { const r = await api().updateTask({ taskId: t.id, expectedVersion: t.version, ...p }); if (!r.ok) { fail(r.error.message); return false; } void refresh(); return true; }} onAdd={async (title) => { const r = await api().createTask({ title }); if (!r.ok) fail(r.error.message); void refresh(); }} onDelete={async (t) => { const r = await api().deleteTask({ taskId: t.id, expectedVersion: t.version }); if (r.ok) setNote(`「${t.title}」を削除しました。`); else fail(r.error.message); void refresh(); }} onDone={async (t) => { const r = await api().complete({ taskId: t.id, expectedVersion: t.version }); if (!r.ok) fail(r.error.message); void refresh(); }}
          onDelegate={async (t) => { const r = await api().delegate({ taskId: t.id, instruction: `${t.title} の下書きを作る` }); if (!r.ok) return fail(r.error.message); setRuns((x) => [{ runId: r.data.runId, taskTitle: t.title, artifact: r.data.artifact, notice: r.data.notice }, ...x]); setScreen('AI Agents'); }} />}
        {screen === 'Inbox' && <Inbox inbox={inbox} candidates={candidates} fail={fail} refresh={refresh} />}
        {screen === 'Projects' && <Projects projects={projects} fail={fail} refresh={refresh} />}
        {screen === 'Calendar' && <CalendarScreen plan={plan} />}
        {screen === 'AI Agents' && <Agents runs={runs} fail={fail} />}
        {screen === 'Memory' && <MemoryScreen fail={fail} />}
        {screen === 'Settings' && <Settings />}
      </main>
      <aside className="right" aria-label="今日の計画">
        <h1>Calendar</h1>
        <div className="meta">今日の計画案 <Demo /></div>
        <h2>配置</h2>
        {plan.placed.length === 0 && <p className="meta">受諾したタスクがありません。</p>}
        {plan.placed.map((p) => <div key={p.taskId} className="block"><div className="t">{p.title}</div><div className="meta">{p.start} – {p.end}</div></div>)}
        {plan.unplaced.map((u) => <div key={u.taskId} className="block p"><div className="t">未配置: {u.title}</div><div className="meta">{u.reason}</div></div>)}
        <div className="banner" aria-label="今日の作業量">
          <div className="t">今日の作業量</div>
          <div style={{ height: 8, background: 'var(--hover)', borderRadius: 4, margin: '8px 0' }}><div style={{ height: 8, width: `${Math.min(100, (workMin / 240) * 100)}%`, background: 'var(--text)', borderRadius: 4 }} /></div>
          <div className="meta">{workMin}分 / 上限240分(計画案)</div></div>
        <div className="block p"><div className="t">休憩</div><div className="meta">12:00 – 13:00 (保護時間・動かしません)</div></div>
      </aside>
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return <><h1>{title}</h1><div className="banner">{text}</div></>;
}

function Today({ tasks, onDone, onDelegate, onAdd, onDelete, onStart, onEdit }: { onStart: (t: TaskRow) => void; onEdit: (t: TaskRow, p: { title: string; estimatedMinutes: number | null; dueDate: string | null }) => Promise<boolean>; tasks: TaskRow[]; onDone: (t: TaskRow) => void; onDelegate: (t: TaskRow) => void; onAdd: (title: string) => void; onDelete: (t: TaskRow) => void }) {
  const next = tasks[0];
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [f, setF] = useState({ title: '', min: '', due: '' });
  return (<>
    <h1>Today</h1><div className="meta">合成データによるデモ <Demo /></div>
    <h2>Up next</h2>
    {next ? <div className="banner" style={{ background: 'var(--bg)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 16 }}>
        <div className="grow" style={{ flex: 1 }}><div className="t" style={{ fontSize: 18 }}>{next.title}</div><div className="meta">{next.estimated_minutes ?? '?'}分 ・ 期限: {next.due_date ? `${next.due_date}${next.deadline_certainty === 'confirmed' ? '' : ' (推定)'}` : '未定'} ・ {next.status === 'in_progress' ? '作業中' : '次の作業'}</div></div>
        {next.status !== 'in_progress' && <button className="btn primary" onClick={() => onStart(next)}>作業を開始</button>}</div>
      : <div className="banner">いま取り組むタスクはありません。Inbox で候補を受諾してください。</div>}
    <h2>今日のタスク <span className="meta">{tasks.length}件</span></h2>
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (title.trim()) { onAdd(title); setTitle(''); } }}><input aria-label="タスクを追加" placeholder="タスクを追加" value={title} onChange={(e) => setTitle(e.target.value)} /><button className="btn" type="submit">追加</button></form>
    {tasks.slice(0, 50).map((t) => (
      <div className="row" key={t.id}>
        <div className="grow"><div className="t">{t.title}</div><div className="meta">{t.estimated_minutes ?? '?'}分</div></div>
        <button className="btn" onClick={() => { setEditing(editing === t.id ? null : t.id); setF({ title: t.title, min: String(t.estimated_minutes ?? ''), due: t.due_date ?? '' }); }} aria-label={`${t.title} を編集`}>編集</button>
        <button className="btn" onClick={() => onDelegate(t)}>AIに下書きを依頼(モック)</button>
        <button className="btn" onClick={() => onDone(t)} aria-label={`${t.title} を完了`}>完了</button>
        <button className="btn" onClick={() => onDelete(t)} aria-label={`${t.title} を削除`}>削除</button>
      </div>))}
    {tasks.length > 50 && <p className="meta">ほか {tasks.length - 50} 件(表示は上位50件。検索で探せます)</p>}
    {editing && tasks.some((t) => t.id === editing) && <form className="form banner" onSubmit={async (e) => { e.preventDefault(); const t = tasks.find((x) => x.id === editing)!; if (await onEdit(t, { title: f.title, estimatedMinutes: f.min ? Number(f.min) : null, dueDate: f.due || null })) setEditing(null); }}>
      <label>タイトル<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label>所要時間(分)<input type="number" min={1} max={1440} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></label>
      <label>期限(あなたが指定した期限は確定として扱います)<input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
      <div><button className="btn primary" type="submit">保存</button> <button className="btn" type="button" onClick={() => setEditing(null)}>キャンセル</button></div></form>}
  </>);
}

function Inbox({ inbox, candidates, fail, refresh }: { inbox: { sourceId: string; content: string; status: string }[]; candidates: TaskRow[]; fail: (m: string) => void; refresh: () => Promise<void> }) {
  const [text, setText] = useState('明日までに比較資料を作ってください。');
  const [recipient, setRecipient] = useState<Recipient>('self');
  const [last, setLast] = useState<Extraction | null>(null);
  const send = async () => {
    const r = await api().ingest({ externalId: `syn_${Date.now()}`, text, recipient });
    if (!r.ok) return fail(r.error.message);
    setLast(r.data.extraction); void refresh();
  };
  const LABEL: Record<string, string> = { candidate: 'タスク候補', review: '要確認', ignore: '無視', review_update: '既存の更新確認' };
  return (<>
    <h1>Inbox</h1><div className="meta">合成メッセージの取り込み <Demo /> 外部サービスには接続していません</div>
    <h2>合成依頼を取り込む</h2>
    <div className="form">
      <label>本文<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <label>宛先<select value={recipient} onChange={(e) => setRecipient(e.target.value as Recipient)}><option value="self">自分</option><option value="other">他の人</option><option value="unknown">不明</option></select></label>
      <div><button className="btn primary" onClick={send}>取り込む</button></div>
      {last && <div className="banner"><b>{LABEL[last.label]}</b> ・ {last.reason}</div>}
    </div>
    <h2>承認待ちの候補 <span className="meta">{candidates.length}件</span></h2>
    {candidates.length === 0 && <p className="meta">候補はありません。</p>}
    {candidates.map((t) => (
      <div className="row" key={t.id}>
        <div className="grow"><div className="t">{t.title}</div><div className="meta">受諾: {t.commitment === 'accepted' ? '済' : '未確定'} ・ 期限: {t.due_date ? `${t.due_date} (推定)` : '未定'}</div></div>
        <button className="btn primary" onClick={async () => { const r = await api().accept({ taskId: t.id, expectedVersion: t.version }); if (!r.ok) fail(r.error.message); void refresh(); }}>受諾して予定に入れる</button>
      </div>))}
    <h2>取り込み履歴</h2>
    {inbox.map((i) => <div className="row" key={i.sourceId}><div className="grow">{i.content}</div><span className="chip">{i.status}</span></div>)}
  </>);
}

function Projects({ projects, fail, refresh }: { projects: { id: string; name: string; status: string; total: number; completed: number }[]; fail: (m: string) => void; refresh: () => Promise<void> }) {
  const [name, setName] = useState('');
  return (<><h1>Projects</h1>
    <form className="row" onSubmit={async (e) => { e.preventDefault(); const r = await api().createProject({ name }); if (!r.ok) return fail(r.error.message); setName(''); void refresh(); }}>
      <input aria-label="プロジェクト名" placeholder="新規プロジェクト" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" type="submit">作成</button></form>
    {projects.length === 0 && <div className="banner">プロジェクトはまだありません。</div>}
    <ClassroomDemo refresh={refresh} />
    {projects.map((p) => <div className="row" key={p.id}><div className="grow"><div className="t">{p.name}</div><div className="meta">完了 {p.completed} / {p.total} 件(完了件数の比率)</div></div></div>)}
  </>);
}

function ClassroomDemo({ refresh }: { refresh: () => Promise<void> }) {
  const [items, setItems] = useState<Awaited<ReturnType<YohalioApi['classroomList']>>>([]);
  const load = async () => setItems(await api().classroomList());
  useEffect(() => { void load(); }, []);
  const SUB: Record<string, string> = { unknown: '提出状態: 不明(取得できていません)', NEW: '提出状態: 未着手(Classroom)', TURNED_IN: '提出状態: 提出済み(Classroom)', RETURNED: '提出状態: 返却済み(Classroom)', CREATED: '提出状態: 作成済み', RECLAIMED_BY_STUDENT: '提出状態: 取り消し済み' };
  return (<>
    <h2>学校の課題 <Demo /></h2>
    <div className="meta">Google Classroom は未接続です。以下は合成データのデモで、提出・取消・採点はできません(読み取りのみの設計)。</div>
    <div style={{ margin: '8px 0' }}>
      <button className="btn" onClick={async () => { await api().classroomDemoSync(); await load(); void refresh(); }}>デモデータを同期</button>{' '}
      <button className="btn" onClick={async () => { await api().classroomDisconnect(); await load(); void refresh(); }}>接続解除(派生データ削除)</button></div>
    {items.map((i) => <div className="row" key={i.courseworkId}><div className="grow"><div className="t">{i.title}</div>
      <div className="meta">期限: {i.dueAt ? new Date(i.dueAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : i.dueDate ? `${i.dueDate} (時刻は要確認)` : '未定'} ・ {SUB[i.submissionState]}</div></div></div>)}
  </>);
}

function MemoryScreen({ fail }: { fail: (m: string) => void }) {
  const [list, setList] = useState<Awaited<ReturnType<YohalioApi['memories']>>>([]);
  const [text, setText] = useState('');
  const load = async () => setList(await api().memories());
  useEffect(() => { void load(); }, []);
  const set = async (id: string, status: 'active' | 'disabled' | 'deleted') => { const r = await api().setMemoryStatus({ id, status }); if (!r.ok) fail(r.error.message); void load(); };
  const ST: Record<string, string> = { active: '使用中', disabled: '無効', pending: '確認待ち' };
  return (<><h1>Memory</h1><div className="meta">あなたが許可した内容だけがAIに渡されます。無効・削除・確認待ちの記憶は渡されません。</div>
    <form className="row" onSubmit={async (e) => { e.preventDefault(); const r = await api().addMemory({ content: text }); if (!r.ok) return fail(r.error.message); setText(''); void load(); }}>
      <input aria-label="記憶を追加" placeholder="例: 夜は作業を入れない" value={text} onChange={(e) => setText(e.target.value)} /><button className="btn primary" type="submit">追加</button></form>
    {list.length === 0 && <div className="banner">記憶はまだありません。自動の記憶はまだ実装していません(手入力のみ)。</div>}
    {list.map((m) => <div className="row" key={m.id}><div className="grow"><div className="t">{m.content}</div><div className="meta">{m.origin === 'user' ? 'あなたが入力' : `推定(根拠: ${m.evidence ?? 'なし'})`} ・ {ST[m.status]}</div></div>
      {m.status === 'pending' && <button className="btn" onClick={() => set(m.id, 'active')}>承認</button>}
      {m.status === 'active' && <button className="btn" onClick={() => set(m.id, 'disabled')}>無効にする</button>}
      {m.status === 'disabled' && <button className="btn" onClick={() => set(m.id, 'active')}>有効にする</button>}
      <button className="btn" onClick={() => set(m.id, 'deleted')} aria-label={`${m.content} を削除`}>削除</button></div>)}
  </>);
}

function CalendarScreen({ plan }: { plan: PlanView }) {
  return (<><h1>Calendar</h1><div className="banner">外部カレンダー(Google Calendar / Notion Calendar)は未接続です。表示は内部の計画案のみ(デモ)。</div>
    {plan.placed.map((p) => <div key={p.taskId} className="block"><b>{p.start}–{p.end}</b> {p.title}</div>)}
    {plan.placed.length === 0 && <p className="meta">配置済みの作業はありません。</p>}</>);
}

function Agents({ runs, fail }: { runs: Run[]; fail: (m: string) => void }) {
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const set = (k: string, p: Pending) => setPending((x) => ({ ...x, [k]: p }));
  return (<><h1>AI Agents</h1><div className="meta">Mock Executor <Demo /> 外部送信・公開・削除は承認なしでは実行されません</div>
    <JobsPanel />
    {runs.length === 0 && <div className="banner">実行履歴はありません。Today からタスクを依頼してください。</div>}
    {runs.map((r) => { const p = pending[r.runId]; const to = 'team@example.test'; return (
      <div key={r.runId}><h2>{r.taskTitle}</h2><span className="chip">review</span>
        <pre>{r.artifact.content}</pre>
        {!p && <button className="btn" onClick={async () => { const a = await api().requestSend({ runId: r.runId, to, body: r.artifact.content }); if (!a.ok) return fail(a.error.message); set(r.runId, { ...a.data, to, body: r.artifact.content, status: 'pending' }); }}>送信の承認を依頼</button>}
        {p && <div className="banner"><div>送信先: <b>{p.to}</b> に成果物を送信します(モック)</div>
          <div className="meta">内容ダイジェスト: {p.payloadDigest.slice(0, 12)}…</div>
          {p.status === 'pending' && <><button className="btn primary" onClick={async () => { const d = await api().decide({ approvalId: p.approvalId, payloadDigest: p.payloadDigest, decision: 'approve' }); if (!d.ok) return fail(d.error.message); set(r.runId, { ...p, status: 'granted' }); }}>承認</button>{' '}
            <button className="btn" onClick={async () => { await api().decide({ approvalId: p.approvalId, payloadDigest: p.payloadDigest, decision: 'reject' }); set(r.runId, { ...p, status: 'rejected' }); }}>却下</button></>}
          {p.status === 'granted' && <button className="btn primary" onClick={async () => { const x = await api().executeSend({ approvalId: p.approvalId, to: p.to, body: p.body }); if (!x.ok) return fail(x.error.message); set(r.runId, { ...p, status: 'sent' }); }}>送信を実行(モック)</button>}
          {p.status === 'sent' && <span className="ok">モック送信を記録しました。実際には送信していません。</span>}
          {p.status === 'rejected' && <span className="meta">却下しました。</span>}
        </div>}
      </div>); })}
  </>);
}

function JobsPanel() {
  const [jobs, setJobs] = useState<Awaited<ReturnType<YohalioApi['jobs']>>>([]);
  const load = async () => setJobs(await api().jobs());
  useEffect(() => { void load(); const t = setInterval(() => void load(), 1000); return () => clearInterval(t); }, []);
  const ST: Record<string, string> = { queued: '待機中', running: '実行中', paused: '一時停止', completed: '完了', cancelled: '停止済み', failed: '失敗' };
  return (<><h2>バックグラウンド作業 <Demo /></h2>
    <div className="meta">段階的に進む合成ジョブ。停止しても進捗を保存し、再開すると続きから実行します。外部呼び出しはありません。</div>
    <div style={{ margin: '8px 0' }}><button className="btn" onClick={async () => { await api().jobStart(); void load(); }}>デモ作業を開始</button></div>
    {jobs.map((j) => <div className="row" key={j.id}><div className="grow"><div className="t">デモ調査</div><div className="meta">{j.done} / {j.steps} 工程 ・ {ST[j.status] ?? j.status}</div></div>
      {(j.status === 'running' || j.status === 'queued') && <button className="btn" onClick={async () => { await api().jobControl({ id: j.id, op: 'pause' }); void load(); }}>一時停止</button>}
      {j.status === 'paused' && <button className="btn" onClick={async () => { await api().jobControl({ id: j.id, op: 'resume' }); void load(); }}>再開</button>}
      {['running', 'queued', 'paused'].includes(j.status) && <button className="btn" onClick={async () => { await api().jobControl({ id: j.id, op: 'cancel' }); void load(); }}>停止</button>}</div>)}
  </>);
}

function GasCredential() {
  const [st, setSt] = useState<{ configured: boolean; encryptionAvailable: boolean } | null>(null);
  const [url, setUrl] = useState(''); const [key, setKey] = useState(''); const [msg, setMsg] = useState('');
  const load = async () => setSt(await api().gasStatus());
  useEffect(() => { void load(); }, []);
  return (<><h2>GasAPI の接続情報</h2>
    <div className="meta">利用条件・管理者の許可の確認が済むまで、この情報では通信しません(状態: 未検証・停止中)。キーは暗号化して保存し、画面には再表示されません。</div>
    {st?.configured ? <div className="row"><div className="grow">保存済み(内容は表示されません)</div><button className="btn" onClick={async () => { await api().gasClearCredential(); setMsg('削除しました'); void load(); }}>削除</button></div>
      : <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await api().gasSetCredential({ url, apiKey: key }); setKey(''); if (!r.ok) return setMsg(r.error.message); setUrl(''); setMsg('保存しました'); void load(); }}>
        <label>Apps Script の /exec URL<input value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" /></label>
        <label>読み取り専用キー<input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" /></label>
        <div><button className="btn primary" type="submit" disabled={st !== null && !st.encryptionAvailable}>保存</button></div></form>}
    {st && !st.encryptionAvailable && <div className="err">この環境では暗号化保存を利用できません。保存は無効です。</div>}
    {msg && <div role="status" className="meta">{msg}</div>}
  </>);
}

function Settings() {
  const [items, setItems] = useState<IntegrationStatus[]>([]);
  const [audit, setAudit] = useState<{ action: string; result: string; summary: string }[]>([]);
  useEffect(() => { void api().integrations().then(setItems); void api().audit().then(setAudit); }, []);
  const STATE = { mock: 'デモ', not_connected: '未接続', blocked: '停止中(ゲート未合格)' } as const;
  return (<><h1>Settings</h1><h2>連携状態</h2>
    {items.map((i) => <div className="row" key={i.id}><div className="grow"><div className="t">{i.name}</div><div className="meta">{i.note}</div></div><span className="chip">{i.gate}</span><span className="chip">{STATE[i.state]}</span></div>)}
    <GasCredential />
    <h2>監査ログ</h2>
    {audit.length === 0 && <p className="meta">記録はまだありません。</p>}
    {audit.map((a, i) => <div className="row" key={i}><div className="grow">{a.action} <span className="meta">{a.summary}</span></div><span className={`chip ${a.result === 'denied' ? 'bad' : ''}`}>{a.result}</span></div>)}
  </>);
}
