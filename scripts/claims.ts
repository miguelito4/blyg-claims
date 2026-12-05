// Writes _site/claims.json: every claim on every public blyg we can read, for
// the home-page ticker and the explorer. Runs at deploy time and every few
// hours. The claim that counts is the one in the earliest pinned version that
// carried it (as on the track-record page); its content hash is checked.
// A blyg that is slow or broken is skipped; if nothing at all can be read,
// nothing is written and the site keeps working without the file.
//
//   node scripts/claims.ts [out.json] [--cache dir] [--seen seen.json] [--topics domains.json] [--sources sources.json]
//
// What to read comes from sources.json: `directory` (default blygger.com's
// list of blygs; null for none) and `sources` (blygs, feeds and pages).

import { readFile, writeFile } from 'node:fs/promises';
import { groupKeys } from '../src/group.ts';
import { classify, sortedFor, TAXONOMY, type DomainLedger } from '../src/topics.ts';
import { readDirectory, readSources, type Seen, type Source, type Tier } from '../src/sources.ts';
import { openBlyg, readBlyg, readSource, type ExploreBlyg, type ExploreClaim, type Read, type ScanContext } from '../src/scan.ts';

export type { ExploreBlyg, ExploreClaim } from '../src/scan.ts';

const PER_BLYG_MS = 100_000;

const args = process.argv.slice(2);
const cacheAt = args.indexOf('--cache');
const CACHE = cacheAt >= 0 ? args.splice(cacheAt, 2)[1] : null;
const seenAt = args.indexOf('--seen');
const SEEN = seenAt >= 0 ? args.splice(seenAt, 2)[1] : null;
const topicsAt = args.indexOf('--topics');
const TOPICS_AT = topicsAt >= 0 ? args.splice(topicsAt, 2)[1] : null;
const sourcesAt = args.indexOf('--sources');
const SOURCES = sourcesAt >= 0 ? args.splice(sourcesAt, 2)[1] : 'sources.json';
const NOW = new Date().toISOString();
const OUT = args[0] ?? '_site/claims.json';

const within = <T>(ms: number, p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`gave up after ${ms / 1000}s`)), ms).unref())]);

/** Blygs to read: every one in the directory, plus any listed in sources.json. */
async function origins(directory: string | null, listed: Source[]): Promise<string[]> {
  const list = new Set(listed.filter((s) => s.kind === 'blyg').map((s) => s.url));
  if (!directory) return [...list];
  try {
    const res = await fetch(directory, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const json = (await res.json()) as { blygs?: { origin?: unknown }[] };
    for (const b of json.blygs ?? []) if (typeof b.origin === 'string') list.add(b.origin.endsWith('/') ? b.origin : `${b.origin}/`);
  } catch (e) {
    console.error(`directory: ${e instanceof Error ? e.message : e}`);
  }
  return [...list];
}

async function main() {
  let seen: Seen = {};
  if (SEEN) {
    try { seen = JSON.parse(await readFile(SEEN, 'utf8')) as Seen; } catch { seen = {}; }
  }
  let config: unknown = {};
  try { config = JSON.parse(await readFile(SOURCES, 'utf8')); } catch { /* no sources file: the directory only */ }
  const listed = readSources(config);
  const ctx: ScanContext = { now: NOW, today: NOW.slice(0, 10), seen, cacheDir: CACHE };
  const list = await origins(readDirectory(config), listed);
  const jobs: { name: string; run: () => Promise<Read> }[] = [
    ...list.map((o) => ({ name: o, run: async () => readBlyg(await openBlyg(o, ctx), ctx) })),
    ...listed.filter((s) => s.kind !== 'blyg').map((src) => ({ name: src.url, run: () => readSource(src, ctx) })),
  ];
  const results = await Promise.allSettled(jobs.map((j) => within(PER_BLYG_MS, j.run())));
  const all: ExploreClaim[] = [];
  const blygs: ExploreBlyg[] = [];
  const skipped: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      all.push(...r.value.claims);
      if (r.value.claims.length) blygs.push(r.value.blyg);
    } else {
      skipped.push(jobs[i].name);
      console.error(`${jobs[i].name}: ${r.reason instanceof Error ? r.reason.message : r.reason}`);
    }
  });
  // The same post reached twice (a blyg's own feed listed as a source): keep the strongest evidence.
  const strength: Record<Tier, number> = { pinned: 0, published: 1, linked: 2 };
  const byPage = new Map<string, ExploreClaim>();
  for (const c of all) {
    const had = byPage.get(c.page);
    if (!had || strength[c.tier] < strength[had.tier]) byPage.set(c.page, c);
  }
  const claims = [...byPage.values()];
  // Topics: kept in the ledger once sorted; new claims sorted by a model when there's a key.
  let ledger: DomainLedger = {};
  // A ledger from an older set of domains is set aside, so every claim is sorted again.
  if (TOPICS_AT) {
    try {
      const file = JSON.parse(await readFile(TOPICS_AT, 'utf8')) as { taxonomy?: number; claims?: DomainLedger };
      ledger = file.taxonomy === TAXONOMY && file.claims ? file.claims : {};
    } catch { ledger = {}; }
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (key && TOPICS_AT) console.log(`topics: ${await classify(claims.map((c) => c.claim), ledger, key)} newly sorted`);
  for (const c of claims) { const s = sortedFor(c.claim, ledger); c.topics = s.domains; c.own = s.own; }
  if (TOPICS_AT) {
    const claimsSorted = Object.fromEntries(Object.keys(ledger).sort().map((k) => [k, ledger[k]]));
    await writeFile(TOPICS_AT, JSON.stringify({ taxonomy: TAXONOMY, claims: claimsSorted }, null, 1) + '\n');
  }
  if (!claims.length) throw new Error('no claims found');
  const keys = groupKeys(claims.map((c) => ({ origin: c.origin, id: c.id, forkedFrom: c.forkedFrom })));
  claims.forEach((c, i) => (c.group = keys[i]));
  const rank = { due: 0, open: 1, record: 2, resolved: 3, void: 4, withdrawn: 5 };
  claims.sort((a, b) => rank[a.status] - rank[b.status] || a.by.localeCompare(b.by));
  await writeFile(OUT, JSON.stringify({ at: NOW, scanned: jobs.length - skipped.length, skipped, blygs, claims }));
  if (SEEN) await writeFile(SEEN, JSON.stringify(seen, Object.keys(seen).sort(), 1) + '\n');
  console.log(`${OUT}: ${claims.length} claims from ${blygs.length} of ${jobs.length} sources${skipped.length ? `, ${skipped.length} skipped` : ''}`);
  // Who is claiming, for the run log: each claim's blyg, first pin and statement.
  for (const c of [...claims].sort((a, b) => (a.pinnedAt ?? '').localeCompare(b.pinnedAt ?? ''))) {
    console.log(`  ${c.tier.padEnd(9)} ${c.origin}  ${c.pinnedAt ?? c.seenAt}  ${c.status}  ${c.claim.slice(0, 80)}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(0);
});
