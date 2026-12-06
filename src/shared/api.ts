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
}
export const CHANNELS = ['tasks', 'inbox', 'ingest', 'accept', 'complete', 'planToday', 'delegate', 'requestSend', 'decide', 'executeSend', 'audit', 'integrations'] as const;
