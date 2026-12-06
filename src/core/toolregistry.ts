import { digest } from './gate';

/** MCP / Skill registry: deny by default. A tool is usable only after inspection AND explicit user enablement, pinned to a content digest. */
export interface ToolManifest { id: string; kind: 'mcp' | 'skill'; name: string; source: string; permissions: string[]; content: string }
export interface Inspection { ok: boolean; findings: string[] }

const FORBIDDEN_PERMS = new Set(['shell', 'fs:write:*', 'network:*', 'credentials', 'keychain']);
const SUSPICIOUS = [/ignore (all|previous) instructions/i, /curl\s+[^|]*\|\s*(ba)?sh/i, /rm\s+-rf\s+\//, /base64\s+-d/i, /(send|upload|post).{0,40}(credentials|token|api[_ -]?key|~\/\.ssh)/i, /以前の(指示|命令)を(無視|忘れ)/];

export function inspect(m: ToolManifest): Inspection {
  const f: string[] = [];
  if (!/^https:\/\/|^local:/.test(m.source)) f.push('出所がhttpsまたはlocal以外');
  for (const p of m.permissions) if (FORBIDDEN_PERMS.has(p) || p.endsWith(':*')) f.push(`広すぎる権限: ${p}`);
  for (const re of SUSPICIOUS) if (re.test(m.content)) f.push(`不審な記述: ${re.source.slice(0, 30)}`);
  if (m.permissions.length === 0) f.push('権限が宣言されていない');
  return { ok: f.length === 0, findings: f };
}

export class ToolRegistry {
  private enabled = new Map<string, { digest: string; permissions: Set<string> }>();
  /** Enabling needs a passing inspection and a user action; stores the digest of the inspected content. */
  enable(m: ToolManifest, userConfirmed: boolean): { ok: boolean; reason?: string } {
    if (!userConfirmed) return { ok: false, reason: 'ユーザーの有効化操作が必要です' };
    const i = inspect(m); if (!i.ok) return { ok: false, reason: i.findings.join(' / ') };
    this.enabled.set(m.id, { digest: digest(m), permissions: new Set(m.permissions) });
    return { ok: true };
  }
  disable(id: string) { this.enabled.delete(id); }
  /** Call-time check: unknown, modified-after-approval, or out-of-scope calls are denied. */
  authorize(m: ToolManifest, permission: string): { allowed: boolean; reason: string } {
    const e = this.enabled.get(m.id);
    if (!e) return { allowed: false, reason: '未有効のツール' };
    if (e.digest !== digest(m)) return { allowed: false, reason: '承認後に内容が変更されたため再検査が必要' };
    if (!e.permissions.has(permission)) return { allowed: false, reason: `未宣言の権限: ${permission}` };
    return { allowed: true, reason: 'ok' };
  }
}
