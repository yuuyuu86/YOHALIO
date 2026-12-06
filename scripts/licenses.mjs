// Generates THIRD_PARTY_LICENSES.generated.md from installed node_modules (runtime + dev, transitive).
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const rows = [];
const scan = (dir) => { for (const n of readdirSync(dir)) { if (n.startsWith('.')) continue; const p = join(dir, n);
  if (n.startsWith('@')) { scan(p); continue; }
  const pj = join(p, 'package.json'); if (!existsSync(pj)) continue;
  const j = JSON.parse(readFileSync(pj, 'utf8')); const lic = typeof j.license === 'string' ? j.license : j.license?.type ?? (j.licenses ? j.licenses.map((l) => l.type).join(' OR ') : 'UNKNOWN');
  rows.push([j.name, j.version, lic]); } };
scan('node_modules');
rows.sort((a, b) => a[0].localeCompare(b[0]));
const counts = {}; for (const r of rows) counts[r[2]] = (counts[r[2]] ?? 0) + 1;
writeFileSync('THIRD_PARTY_LICENSES.generated.md', `# Generated license inventory\n\n${rows.length} packages. Summary: ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')}\n\n| package | version | license |\n|---|---|---|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`);
console.log(counts);
