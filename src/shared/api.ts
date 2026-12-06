import type { Result, TaskRow } from '../core/service';
import type { Recipient, Extraction } from '../core/extract';

export type { Result, TaskRow, Recipient, Extraction };
export interface IntegrationStatus { id: string; name: string; gate: string; state: 'mock' | 'not_connected' | 'blocked'; note: string }
export interface PlanView { placed: { taskId: string; title: string; start: string; end: string }[]; unplaced: { taskId: string; title: string; reason: string }[] }

/** Typed allowlist exposed to the renderer. No generic invoke. */
export interface YohalioApi {
  tasks(): Promise<TaskRow[]>;
  inbox(): Promise<{ sourceId: string; content: string; status: string }[]>;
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
  projects(): Promise<{ id: string; name: string; status: string; total: number; completed: number }[]>;
  createProject(i: { name: string }): Promise<Result<{ id: string; name: string }>>;
  createTask(i: { title: string; projectId?: string; estimatedMinutes?: number }): Promise<Result<TaskRow>>;
  deleteTask(i: { taskId: string; expectedVersion: number }): Promise<Result<{ id: string }>>;
  undo(): Promise<Result<{ label: string }>>;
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
  memories(): Promise<{ id: string; content: string; category: string; scope: string; origin: string; status: string; evidence: string | null }[]>;
  addMemory(i: { content: string }): Promise<Result<{ id: string; status: string }>>;
  setMemoryStatus(i: { id: string; status: 'active' | 'disabled' | 'deleted' }): Promise<Result<{ status: string }>>;
}
export const CHANNELS = ['tasks', 'inbox', 'ingest', 'accept', 'complete', 'planToday', 'delegate', 'requestSend', 'decide', 'executeSend', 'audit', 'integrations', 'projects', 'createProject', 'createTask', 'deleteTask', 'undo', 'search', 'backup', 'classroomDemoSync', 'classroomList', 'classroomDisconnect', 'updateTask', 'startTask', 'jobs', 'jobStart', 'jobControl', 'gasStatus', 'gasSetCredential', 'gasClearCredential', 'memories', 'addMemory', 'setMemoryStatus'] as const;
