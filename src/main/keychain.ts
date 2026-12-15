/**
 * The Jev API key in the macOS Keychain, put there by `npm run jev:key` (the key is typed into the system's hidden prompt,
 * never into a chat, a file or a log). The app and the evals read it from here; nothing prints it.
 */
import { execFileSync } from 'node:child_process';
export const JEV_KEYCHAIN = { service: 'YOHALIO-jev', account: 'api' };
export function readKeychainJevKey(): string | null {
  if (process.platform !== 'darwin') return null;
  try {
    const k = execFileSync('/usr/bin/security', ['find-generic-password', '-s', JEV_KEYCHAIN.service, '-a', JEV_KEYCHAIN.account, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    return k || null;
  } catch { return null; }
}
