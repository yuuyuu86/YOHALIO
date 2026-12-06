/** Initial application contract. Implement runtime validation and auth independently. */
export type Id = string;
export type Version = number;
export type TaskStatus = 'detected'|'triaged'|'ready'|'in_progress'|'blocked'|'waiting'|'paused'|'review'|'completed'|'cancelled'|'archived'|'failed';
export type Commitment = 'proposed'|'accepted'|'declined'|'not_required';
export type ExecutionType = 'human'|'agent'|'hybrid';
export type Certainty = 'unknown'|'inferred'|'confirmed';
export type Deadline = { kind:'unknown'; certainty:'unknown' } | { kind:'date'; date:string; timezone:string; certainty:Certainty } | { kind:'instant'; utcMs:number; timezone:string; certainty:Certainty };
export interface Task { id:Id; workspaceId:Id; projectId:Id|null; title:string; description:string|null; status:TaskStatus; commitment:Commitment; executionType:ExecutionType; priority:number|null; priorityReason:string|null; deadline:Deadline; estimatedMinutes:number|null; reviewMinutes:number; version:Version; completionCriteria:string[]; sourceIds:Id[] }
export type ErrorCode = 'VALIDATION'|'NOT_FOUND'|'CONFLICT'|'PERMISSION_DENIED'|'APPROVAL_REQUIRED'|'OFFLINE'|'AUTH_REQUIRED'|'RATE_LIMITED'|'BUDGET_EXCEEDED'|'UNSUPPORTED'|'SYNC_STALE'|'EXTERNAL_RESULT_UNKNOWN'|'INTERNAL';
export type Result<T> = {ok:true;data:T}|{ok:false;error:{code:ErrorCode;message:string;retryable:boolean}};
export type Page<T> = {items:T[];nextCursor:string|null};
export type RevisionRequest = {workspaceId:Id;id:Id;expectedVersion:Version};
export interface TimeBlock {id:Id;taskId:Id|null;kind:'work'|'review'|'protected'|'buffer'|'fixed';startAt:number;endAt:number;timezone:string;locked:boolean}
export interface Plan {id:Id;baseRevision:Version;blocks:TimeBlock[];unplaced:{taskId:Id;reason:string}[];reason:string}
export interface Run {id:Id;taskId:Id|null;status:'queued'|'planning'|'running'|'verifying'|'review'|'awaiting_approval'|'paused'|'completed'|'failed'|'cancelled'|'unknown_external_result';artifactIds:Id[]}
export interface DesktopApi {
 listTasks(input:{workspaceId:Id;cursor?:string;status?:TaskStatus}):Promise<Result<Page<Task>>>;
 createTask(input:{workspaceId:Id;title:string;projectId?:Id;operationId:Id}):Promise<Result<Task>>;
 updateTask(input:RevisionRequest & {patch:Partial<Pick<Task,'title'|'description'|'status'|'commitment'|'executionType'|'deadline'|'estimatedMinutes'|'priority'>>}):Promise<Result<Task>>;
 completeTask(input:RevisionRequest):Promise<Result<Task>>;
 deleteTask(input:RevisionRequest):Promise<Result<{id:Id}>>;
 delegateTask(input:RevisionRequest & {instruction:string;operationId:Id}):Promise<Result<Run>>;
 proposePlan(input:{workspaceId:Id;from:number;to:number;expectedRevision:Version}):Promise<Result<Plan>>;
 applyPlan(input:{workspaceId:Id;planId:Id;expectedRevision:Version;operationId:Id}):Promise<Result<{undoId:Id;revision:Version}>>;
 cancelRun(input:{workspaceId:Id;runId:Id}):Promise<Result<Run>>;
 decideApproval(input:{workspaceId:Id;approvalId:Id;payloadDigest:string;decision:'approve'|'reject'}):Promise<Result<{status:string}>>;
}
