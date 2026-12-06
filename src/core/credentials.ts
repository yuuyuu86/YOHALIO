/** Validation for a GasAPI (Apps Script web app) endpoint. Pure; storage lives in main via Electron safeStorage. */
export function validateGasUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok: false, reason: 'URLの形式が不正です' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'httpsのURLのみ使用できます' };
  if (u.username || u.password) return { ok: false, reason: 'URLに認証情報を含めないでください' };
  if (u.hostname !== 'script.google.com') return { ok: false, reason: 'script.google.com のApps Script URLのみ使用できます' };
  if (!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname) || u.search || u.hash) return { ok: false, reason: '/macros/s/<ID>/exec 形式のURLのみ使用できます(クエリ・フラグメント不可)' };
  return { ok: true, url: u.toString() };
}
export function validateApiKey(raw: string): { ok: boolean; reason?: string } {
  const k = raw.trim();
  if (k.length < 16 || k.length > 512) return { ok: false, reason: 'キーの長さが不正です' };
  if (/\s/.test(k)) return { ok: false, reason: 'キーに空白は含められません' };
  return { ok: true };
}
