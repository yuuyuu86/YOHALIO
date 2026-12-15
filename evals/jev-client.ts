/** Jev for the evals. The key comes only from the TYPESAFE_API_KEY environment variable of whoever runs the eval; it is never written anywhere. */
import type { JevRequest, JevAnswer } from '../src/core/jev';
export async function jevEval(req: JevRequest): Promise<{ answers?: Record<string, JevAnswer> }> {
  const key = process.env.TYPESAFE_API_KEY;
  if (!key) throw new Error('TYPESAFE_API_KEY が設定されていません');
  for (let i = 0; ; i++) {
    const res = await fetch('https://api.typesafe.ai/v1/systemone', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(req), signal: AbortSignal.timeout(30_000) });
    if ((res.status === 429 || res.status === 529) && i < 4) { await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); continue; }
    if (!res.ok) throw new Error(`jev ${res.status}`);
    return await res.json() as { answers?: Record<string, JevAnswer> };
  }
}
