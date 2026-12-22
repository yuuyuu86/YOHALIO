import type { Result, TaskRow } from '../core/service';
import type { Recipient, Extraction } from '../core/extract';
import type { AsstAnswer } from '../core/assistant';
export type { AsstAnswer };
export interface NotchPrefs { enabled: boolean; edge: 'right' | 'left' | 'top' | 'bottom'; offset: number; alwaysShow: boolean; scale: 'small' | 'medium' | 'large'; peek: boolean; sound: boolean }
export type AppEvent = { type: 'navigate'; screen: string } | { type: 'toggle' } | { type: 'blur' } | { type: 'pin'; pinned: boolean } | { type: 'peek'; reason: 'done' | 'review' } | { type: 'prefs'; prefs: NotchPrefs } | { type: 'synced' } | { type: 'pop'; text: string };

export type { Result, TaskRow, Recipient, Extraction };
export interface IntegrationStatus { id: string; name: string; gate: string; state: 'mock' | 'not_connected' | 'blocked' | 'connected'; note: string }
export interface Schedule { dayStart: number; dayEnd: number; breakStart: number; breakEnd: number; limit: number } // minutes from midnight / minutes
export const DEFAULT_SCHEDULE: Schedule = { dayStart: 9 * 60, dayEnd: 18 * 60, breakStart: 12 * 60, breakEnd: 13 * 60, limit: 240 };
export interface SvcResult { ok: boolean; count?: number; message?: string }
export interface PlanView { /** Tasks not put on the calendar because the same event is already there (byJev: Jev matched a different name). */ onCalendar?: { taskId: string; eventTitle: string; byJev: boolean }[]; placed: { taskId: string; title: string; start: string; end: string; fixed?: boolean }[]; unplaced: { taskId: string; title: string; reason: string }[]; schedule?: Schedule; events?: { eventId: string; title: string; startAt: number; endAt: number }[]; scheduled?: { taskId: string; title: string; startAt: number; endAt: number }[] }

/** Typed allowlist exposed to the renderer. No generic invoke. */
export interface YohalioApi {
  tasks(): Promise<TaskRow[]>;
  inbox(): Promise<{ sourceId: string; content: string; status: string; syncedAt: number; taskId: string | null; taskStatus: string | null; integrationId: string }[]>;
  ingest(i: { externalId: string; text: string; recipient: Recipient }): Promise<Result<{ duplicate: boolean; extraction: Extraction; taskId: string | null }>>;
  accept(i: { taskId: string; expectedVersion: number }): Promise<Result<TaskRow>>;
  complete(i: { taskId: string; expectedVersion: number }): Promise<Result<TaskRow>>;
  planToday(): Promise<PlanView>;
  delegate(i: { taskId: string; instruction: string }): Promise<Result<{ runId: string; status: string; artifact: { name: string; content: string }; notice: string }>>;
  requestSend(i: { runId: string; to: string; body: string }): Promise<Result<{ approvalId: string; payloadDigest: string }>>;
  decide(i: { approvalId: string; payloadDigest: string; decision: 'approve' | 'reject' }): Promise<Result<{ status: string }>>;
  executeSend(i: { approvalId?: string; to: string; body: string }): Promise<Result<{ executed: true; notice: string }>>;
  audit(): Promise<{ action: string; result: string; summary: string }[]>;
  integrations(): Promise<IntegrationStatus[]>;
  projects(): Promise<{ id: string; name: string; status: string; color: string | null; total: number; completed: number; remainingMinutes: number; candidates: number }[]>;
  createProject(i: { name: string }): Promise<Result<{ id: string; name: string }>>;
  /** "Make a project for these tasks?" from the auto-sort, and the user's answer. */
  projectProposals(): Promise<{ name: string; tasks: { id: string; title: string }[] }[]>;
  projectProposalAnswer(i: { name: string; taskIds: string[]; accept: boolean }): Promise<Result<{ moved: number }>>;
  createTask(i: { title: string; projectId?: string; estimatedMinutes?: number; today?: boolean; parentId?: string }): Promise<Result<TaskRow>>;
  aiPrioritize(): Promise<Result<{ judged: number; skipped: number }>>;
  setParent(i: { taskId: string; expectedVersion: number; parentId: string | null }): Promise<Result<TaskRow>>;
  setToday(i: { taskId: string; expectedVersion: number; on: boolean }): Promise<Result<TaskRow>>;
  prepTask(i: { taskId: string }): Promise<Result<{ queued: true }>>;
  setTaskSchedule(i: { taskId: string; expectedVersion: number; startAt: number | null; endAt: number | null }): Promise<Result<TaskRow>>;
  deleteTask(i: { taskId: string; expectedVersion: number }): Promise<Result<{ id: string }>>;
  undo(): Promise<Result<{ label: string }>>;
  /** Decline several inbox items at once (one undo restores all). */
  declineMany(i: { taskIds: string[] }): Promise<Result<{ declined: number }>>;
  search(i: { q: string }): Promise<{ kind: 'task' | 'source'; id: string; text: string }[]>;
  backup(): Promise<Result<{ path: string }>>;
  classroomDemoSync(): Promise<Result<{ status: 'ok' | 'partial'; processed: number }>>;
  classroomList(): Promise<{ courseId: string; courseworkId: string; taskId: string | null; title: string; dueAt: number | null; dueDate: string | null; submissionState: string }[]>;
  classroomDisconnect(): Promise<Result<{ removed: number }>>;
  updateTask(i: { taskId: string; expectedVersion: number; title?: string; estimatedMinutes?: number | null; priority?: number | null; dueDate?: string | null }): Promise<Result<TaskRow>>;
  startTask(i: { taskId: string; expectedVersion: number }): Promise<Result<TaskRow>>;
  jobs(): Promise<{ id: string; kind: string; status: string; attempts: number; done: number; steps: number }[]>;
  jobStart(): Promise<Result<{ id: string }>>;
  jobControl(i: { id: string; op: 'pause' | 'resume' | 'cancel' }): Promise<Result<{ ok: true }>>;
  gasStatus(): Promise<{ configured: boolean; encryptionAvailable: boolean; policy: 'unverified' }>;
  gasSetCredential(i: { url: string; apiKey: string }): Promise<Result<{ configured: true }>>;
  gasClearCredential(): Promise<Result<{ configured: false }>>;
  runs(): Promise<{ id: string; task_id: string | null; task_title: string | null; status: string; instruction: string | null; result_summary: string | null; created_at: number; finished_at: number | null }[]>;
  artifact(i: { runId: string }): Promise<string | null>;
  reviewRun(i: { runId: string; decision: 'accept' | 'reject' }): Promise<Result<{ status: string }>>;
  decline(i: { taskId: string; expectedVersion: number }): Promise<Result<TaskRow>>;
  triageState(): Promise<{ prefs: { auto: boolean }; ai: boolean; pending: number; busy: boolean; auto: TaskRow[]; suggested: TaskRow[]; suggestions: { key: string; label: string; action: 'accept' | 'decline'; count: number }[]; rules: { key: string; label: string; action: 'accept' | 'decline' | 'ask'; created_at: number }[]; agreement: { n: number; agree: number; missed: number; declineSure: { n: number; agree: number }; unsure: number } }>;
  setTriagePrefs(i: { auto: boolean }): Promise<Result<{ auto: boolean }>>;
  triageUndo(i: { taskId: string }): Promise<Result<TaskRow>>;
  triageConfirm(i: { taskIds: string[] }): Promise<Result<{ confirmed: number }>>;
  triageApply(i: { taskIds: string[] }): Promise<Result<{ accepted: number; declined: number; merged: number }>>;
  setTriageRule(i: { key: string; label: string; action: 'accept' | 'decline' | 'ask' | null }): Promise<Result<{ key: string }>>;
  triageRun(): Promise<Result<{ judged: number; accepted: number; declined: number; merged: number; kept: number }>>;
  setTaskProject(i: { taskId: string; expectedVersion: number; projectId: string | null }): Promise<Result<TaskRow>>;
  ask(i: { q: string }): Promise<AsstAnswer>;
  openMain(i: { screen?: 'Today' | 'Tasks' | 'Inbox' | 'Projects' | 'Calendar' | 'AI Agents' | 'Memory' | 'Settings' }): Promise<Result<{ ok: true }>>;
  notchPrefs(): Promise<NotchPrefs & { shortcut: string; shortcutRegistered: boolean }>;
  setNotchPrefs(i: Partial<NotchPrefs> & { recenter?: boolean }): Promise<Result<NotchPrefs>>;
  notchHit(i: { hit: boolean }): Promise<Result<{ ok: true }>>;
  notchMoveBy(i: { delta: number }): Promise<Result<{ offset: number }>>;
  notchMoveEnd(): Promise<Result<{ ok: true }>>;
  notchMenu(i: { pinned: boolean }): Promise<Result<{ ok: true }>>;
  setSchedule(i: Schedule): Promise<Result<Schedule>>;
  loginItem(): Promise<{ supported: boolean; openAtLogin: boolean }>;
  setLoginItem(i: { openAtLogin: boolean }): Promise<Result<{ openAtLogin: boolean }>>;
  gasPrefs(): Promise<{ prefs: { calendar: boolean; classroom: boolean; gmail: boolean; pushPlan?: boolean }; status: { at: number; calendar?: SvcResult; classroom?: SvcResult; gmail?: SvcResult; push?: SvcResult; caps?: { create: boolean; patch: boolean; delete: boolean } }; configured: boolean }>;
  setGasPrefs(i: { calendar: boolean; classroom: boolean; gmail: boolean; pushPlan?: boolean }): Promise<Result<{ calendar: boolean; classroom: boolean; gmail: boolean; pushPlan?: boolean }>>;
  gasTest(): Promise<Result<{ apiVersion: string; actions: number; readOnly: boolean | null }>>;
  slackStatus(): Promise<{ configured: boolean; encryptionAvailable: boolean; prefs: { enabled: boolean; channels: string[] }; status: { at: number; ok?: boolean; count?: number; message?: string; team?: string; user?: string } }>;
  slackSetToken(i: { token: string }): Promise<Result<{ team: string; user: string }>>;
  slackClearToken(): Promise<Result<{ configured: false }>>;
  slackChannels(): Promise<Result<{ channels: { id: string; name: string; isPrivate: boolean; isMember: boolean }[]; privateAllowed: boolean }>>;
  setSlackPrefs(i: { enabled: boolean; channels: string[] }): Promise<Result<{ enabled: boolean; channels: string[] }>>;
  openSource(i: { taskId: string }): Promise<Result<{ opened: true }>>;
  slackSyncNow(): Promise<Result<{ at: number; ok?: boolean; count?: number; message?: string }>>;
  gasSyncNow(): Promise<Result<{ at: number; calendar?: SvcResult; classroom?: SvcResult; gmail?: SvcResult }>>;
  /** The user sets the kind; says a calendar event is another thing; how often each AI judgement agreed with the user. */
  /** Judge past inbox decisions with Jev, record them with the user's decisions, and retrain. */
  learnFromPast(): Promise<Result<unknown>>;
  /** Practice: one past message at a time (the AI's guess is recorded, not shown); the answer becomes training data. */
  practiceNext(): Promise<Result<{ item: { key: string; title: string; body: string; from: string | null; sender: string | null; slack: boolean } | null; left: number; answered: number }>>;
  practiceAnswer(i: { key: string; answer: 'task' | 'not' | 'skip' }): Promise<Result<{ answered: number }>>;
  /** Take an inbox item as a subtask of an existing task (the AI's suggestion). */
  acceptAsSubtask(i: { taskId: string; expectedVersion: number; parentId: string }): Promise<Result<TaskRow>>;
  setTaskWeight(i: { taskId: string; weight: 'work' | 'errand' | 'life' }): Promise<Result<TaskRow>>;
  setCalUnmatch(i: { taskId: string; different: boolean }): Promise<Result<TaskRow>>;
  judgmentStats(): Promise<{ stats: { decision: string; label: string; n: number; agree: number; total: number }[]; stack: { decision: string; label: string; n: number; status: string }[] }>;
  aiStatus(): Promise<{ prefs: { codex: boolean; jev: boolean }; codex: { installed: boolean; loggedIn: boolean; detail: string }; jev: { configured: boolean; encryptionAvailable: boolean; last: { ok: boolean; at: number; message: string } | null } }>;
  setAiPrefs(i: { codex: boolean; jev: boolean }): Promise<Result<{ codex: boolean; jev: boolean }>>;
  /** Jev (TypeSafe AI) API key: checked with a made-up request, then stored encrypted. Never returned. */
  jevSetKey(i: { key: string }): Promise<Result<{ check: string; confidence: number }>>;
  jevClearKey(): Promise<Result<null>>;
  calCaps(): Promise<Result<{ create: boolean; patch: boolean; delete: boolean }>>;
  calEventGet(i: { eventId: string }): Promise<Result<{ eventId: string; title: string; startAt: number | null; endAt: number | null; attendees: number; recurring: boolean; yohalio: boolean }>>;
  calEventCreate(i: { title: string; startAt: number; endAt: number; notify?: boolean }): Promise<Result<{ eventId: string }>>;
  calEventUpdate(i: { eventId: string; title: string; startAt: number; endAt: number; notify?: boolean }): Promise<Result<{ eventId: string }>>;
  calEventDelete(i: { eventId: string; notify?: boolean }): Promise<Result<{ eventId: string }>>;
  memories(): Promise<{ id: string; content: string; category: string; scope: string; origin: string; status: string; evidence: string | null; updatedAt: number }[]>;
  addMemory(i: { content: string }): Promise<Result<{ id: string; status: string }>>;
  setMemoryStatus(i: { id: string; status: 'active' | 'disabled' | 'deleted' }): Promise<Result<{ status: string }>>;
  mobileSync(): Promise<MobileSyncStatus>;
  setMobileSync(i: { enabled?: boolean; keepAwake?: boolean }): Promise<Result<MobileSyncStatus>>;
}
export interface MobileSyncStatus { enabled: boolean; keepAwake: boolean; folder: string; iPhoneFound: boolean; iCloudAvailable: boolean; lastWriteAt: number | null; lastReadAt: number | null; devices: number; applied: number; message: string | null }
export const CHANNELS = ['triageState', 'setTriagePrefs', 'triageUndo', 'triageConfirm', 'triageApply', 'setTriageRule', 'triageRun', 'tasks', 'inbox', 'ingest', 'accept', 'complete', 'planToday', 'delegate', 'requestSend', 'decide', 'executeSend', 'audit', 'integrations', 'projects', 'createProject', 'projectProposals', 'projectProposalAnswer', 'createTask', 'deleteTask', 'undo', 'search', 'backup', 'classroomDemoSync', 'classroomList', 'classroomDisconnect', 'updateTask', 'startTask', 'jobs', 'jobStart', 'jobControl', 'gasStatus', 'gasSetCredential', 'gasClearCredential', 'runs', 'artifact', 'reviewRun', 'decline', 'declineMany', 'setTaskProject', 'setParent', 'aiPrioritize', 'setToday', 'prepTask', 'setTaskSchedule', 'ask', 'openMain', 'notchPrefs', 'setNotchPrefs', 'notchHit', 'notchMoveBy', 'notchMoveEnd', 'notchMenu', 'setSchedule', 'loginItem', 'setLoginItem', 'gasPrefs', 'setGasPrefs', 'gasTest', 'gasSyncNow', 'slackStatus', 'slackSetToken', 'slackClearToken', 'slackChannels', 'setSlackPrefs', 'slackSyncNow', 'openSource', 'aiStatus', 'setAiPrefs', 'setTaskWeight', 'setCalUnmatch', 'judgmentStats', 'learnFromPast', 'acceptAsSubtask', 'practiceNext', 'practiceAnswer', 'jevSetKey', 'jevClearKey', 'calCaps', 'calEventGet', 'calEventCreate', 'calEventUpdate', 'calEventDelete', 'memories', 'addMemory', 'setMemoryStatus', 'mobileSync', 'setMobileSync'] as const;
