import type { Id, Result, Page, Deadline } from './ipc-contract';
export type GoogleService = 'gmail'|'calendar'|'classroom'|'drive';
export type GoogleAdapter = 'gasapi'|'official_mcp'|'official_cli'|'mock';
export type SubmissionState = 'unknown'|'NEW'|'CREATED'|'TURNED_IN'|'RETURNED'|'RECLAIMED_BY_STUDENT';
export type ConnectionStatus = 'disconnected'|'unverified'|'ready'|'blocked'|'stale'|'partial'|'error'|'rate_limited';
export interface GoogleConnection {integrationId:Id;service:GoogleService;adapter:GoogleAdapter;status:ConnectionStatus;readAllowed:boolean;retentionAllowed:boolean;aiTransferAllowed:boolean;lastSuccessAt:number|null;capabilities:string[]}
export interface ClassroomItem {courseId:Id;courseworkId:Id;taskId:Id|null;title:string;deadline:Deadline;submissionState:SubmissionState;late:boolean|null;sourceUrl:string|null;lastSyncedAt:number|null}
// Public IPC never returns credentials and never exposes arbitrary upstream actions.
export interface GoogleWorkspaceApi {
 // configure passes a short-lived credential input to main over validated IPC; never logs or echoes it.
 configureGoogle(input:{workspaceId:Id;integrationId:Id;adapter:GoogleAdapter;service:GoogleService;credentialInput?:{url:string;apiKey:string}}):Promise<Result<GoogleConnection>>;
 listGoogleConnections(input:{workspaceId:Id}):Promise<Result<GoogleConnection[]>>;
 diagnoseGoogle(input:{workspaceId:Id;integrationId:Id}):Promise<Result<GoogleConnection>>;
 syncGoogle(input:{workspaceId:Id;integrationId:Id;operationId:Id}):Promise<Result<{status:ConnectionStatus;processed:number}>>;
 listClassroomItems(input:{workspaceId:Id;integrationId:Id;cursor?:string}):Promise<Result<Page<ClassroomItem>>>;
 disconnectGoogle(input:{workspaceId:Id;integrationId:Id;operationId:Id}):Promise<Result<{status:'disconnected'}>>;
}
