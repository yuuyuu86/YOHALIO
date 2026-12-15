/** Jev for the evals. The key comes from TYPESAFE_API_KEY, else the Keychain (`npm run jev:key`); it is never printed or written anywhere. */
import type { JevRequest, JevAnswer } from '../src/core/jev';
import { readKeychainJevKey } from '../src/main/keychain';
export async function jevEval(req: JevRequest): Promise<{ answers?: Record<string, JevAnswer> }> {
  const key = process.env.TYPESAFE_API_KEY || readKeychainJevKey();
  if (!key) throw new Error('Jev のキーがありません。npm run jev:key で入れてください');
  for (let i = 0; ; i++) {
    const res = await fetch('https://api.typesafe.ai/v1/systemone', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(req), signal: AbortSignal.timeout(30_000) });
    if ((res.status === 429 || res.status === 529) && i < 4) { await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); continue; }
    if (!res.ok) throw new Error(`jev ${res.status}`);
    return await res.json() as { answers?: Record<string, JevAnswer> };
  }
}
