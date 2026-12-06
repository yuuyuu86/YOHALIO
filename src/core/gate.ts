import { createHash } from 'node:crypto';

/** Approval gate: every AI side effect needs a granted, unexpired, unconsumed approval bound to the exact payload. */
export type ApprovalStatus = 'pending' | 'granted' | 'rejected' | 'expired' | 'consumed' | 'revoked';
export interface Approval { id: string; operationId: string; tool: string; payloadDigest: string; status: ApprovalStatus; expiresAt: number }

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
export const digest = (payload: unknown): string => createHash('sha256').update(canonical(payload)).digest('hex');

export type GateDecision = { allowed: true } | { allowed: false; code: 'APPROVAL_REQUIRED' | 'PERMISSION_DENIED'; reason: string };

export function checkApproval(a: Approval | undefined, tool: string, payload: unknown, now: number): GateDecision {
  if (!a) return { allowed: false, code: 'APPROVAL_REQUIRED', reason: '承認がありません' };
  if (a.tool !== tool) return { allowed: false, code: 'PERMISSION_DENIED', reason: '承認対象のツールが一致しません' };
  if (a.status !== 'granted') return { allowed: false, code: 'APPROVAL_REQUIRED', reason: `承認状態が ${a.status} です` };
  if (a.expiresAt <= now) return { allowed: false, code: 'APPROVAL_REQUIRED', reason: '承認の期限が切れています' };
  if (a.payloadDigest !== digest(payload)) return { allowed: false, code: 'PERMISSION_DENIED', reason: '承認後に内容が変更されています' };
  return { allowed: true };
}
