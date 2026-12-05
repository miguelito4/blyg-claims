// Does `blyg-claims score` agree with the scan? For every source in a scan's
// claims.json (default: the ledger branch's), score it with the CLI's code and
// compare each claim's status, outcome, scoring and dating. Read-only GETs,
// the same ones the scheduled scan makes.
//
//   node scripts/compare-score.ts [claims.json] [seen.json]

import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { score } from '../src/cli.ts';

const read = async (path: string | undefined, branchFile: string) =>
  JSON.parse(path ? await readFile(path, 'utf8') : execFileSync('git', ['show', `origin/ledger:${branchFile}`], { encoding: 'utf8', maxBuffer: 1 << 26 }));

const [claimsPath, seenPath] = process.argv.slice(2);
const scan = await read(claimsPath, 'claims.json');
const seen = await read(seenPath, 'seen.json');
const FIELDS = ['status', 'outcome', 'brier', 'tier', 'pinned', 'pinnedVersion', 'pinnedAt', 'hashOk', 'changed', 'seenAt', 'by', 'sure'] as const;
const now = new Date().toISOString();
let compared = 0;
let differ = 0;
const sources = [...new Set(scan.claims.map((c: { origin: string; source: string }) => `${c.source} ${c.origin}`))] as string[];
for (const s of sources) {
  const [, origin] = s.split(' ');
  const mine = scan.claims.filter((c: { origin: string }) => c.origin === origin);
  // Feeds and pages are scored by the URL the scan read; a blyg by its origin.
  const url = mine[0].source === 'blyg' ? origin : mine[0].source === 'page' ? mine[0].page : origin;
  let report;
  try {
    report = await score(url, { now, today: now.slice(0, 10), seen: { ...seen } });
  } catch (e) {
    console.log(`SKIP ${url}: ${e instanceof Error ? e.message : e}`);
    continue;
  }
  for (const c of mine) {
    const r = report.claims.find((x) => x.page === c.page);
    compared++;
    if (!r) { differ++; console.log(`MISSING ${c.page}`); continue; }
    const diffs = FIELDS.filter((f) => JSON.stringify(c[f] ?? null) !== JSON.stringify((r as Record<string, unknown>)[f] ?? null));
    if (diffs.length) {
      differ++;
      console.log(`DIFF ${c.page}\n${diffs.map((f) => `  ${f}: scan ${JSON.stringify(c[f])} cli ${JSON.stringify((r as Record<string, unknown>)[f])}`).join('\n')}`);
    } else console.log(`same ${c.status.padEnd(9)} ${c.page}`);
  }
}
console.log(`${compared} claims compared, ${differ} differ (scan at ${scan.at})`);
process.exit(differ ? 1 : 0);
