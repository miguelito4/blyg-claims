// Writes _site/claims.json: every claim on every public blyg we can read, for
// the home-page ticker and the explorer. Runs at deploy time and every few
// hours. The claim that counts is the one in the earliest pinned version that
// carried it (as on the track-record page); its content hash is checked.
// A blyg that is slow or broken is skipped; if nothing at all can be read,
// nothing is written and the site keeps working without the file.
//
//   node scripts/claims.ts [out.json] [--cache dir]

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { BlygReader } from '../src/fetch.ts';
import { groupKeys, reference } from '../src/group.ts';
import { collect } from '../src/collect.ts';
import { blocksIn, parseFeed, readSources, seenKey, witness, type Seen, type Source, type Tier } from '../src/sources.ts';
import { parseContent } from '../extension/ui/core/parse.ts';
import { shapeOf } from '../extension/ui/core/shapes.ts';
import { resolvesBy } from '../extension/ui/core/check.ts';
import { describeCheck, sureOf } from '../extension/ui/core/compose.ts';
import { describeOutcome } from '../extension/ui/core/resolve.ts';
import { scoreClaim, summarize } from '../extension/ui/core/score.ts';
import type { ClaimBlock, ResolutionBlock } from '../extension/ui/core/types.ts';

const DIRECTORY = 'https://blygger.com/blygs.json';
const KNOWN = ['https://caseyjr.org/blyg/', 'https://venkateshrao.com/blyg/', 'https://blyg.aneeshsathe.com/'];
const PER_BLYG_MS = 100_000;

const args = process.argv.slice(2);
const cacheAt = args.indexOf('--cache');
const CACHE = cacheAt >= 0 ? args.splice(cacheAt, 2)[1] : null;
const seenAt = args.indexOf('--seen');
const SEEN = seenAt >= 0 ? args.splice(seenAt, 2)[1] : null;
const sourcesAt = args.indexOf('--sources');
const SOURCES = sourcesAt >= 0 ? args.splice(sourcesAt, 2)[1] : 'sources.json';
const NOW = new Date().toISOString();
const UA = 'Blyggi/0.1 (+https://blyggi.com)';
const OUT = args[0] ?? '_site/claims.json';
const today = new Date().toISOString().slice(0, 10);

const within = <T>(ms: number, p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`gave up after ${ms / 1000}s`)), ms).unref())]);

export type Status = 'open' | 'due' | 'resolved' | 'void' | 'record' | 'withdrawn';

export interface ExploreClaim {
  id: string;
  page: string;
  origin: string;
  blyg: string;
  claim: string;
  shape: string;
  pick?: string;
  sure: string;
  by: string;
  status: Status;
  resolved: boolean;
  check: string;
  decidedBy: 'automatic' | 'record' | 'judgment' | 'author';
  pinned: boolean;
  /** How strong the evidence is: a pinned version on a blyg, a post anywhere, or a submitted link. */
  tier: Tier;
  /** Where it was found: a blyg (it has a track-record page), a feed, or a single page. */
  source: 'blyg' | 'feed' | 'page';
  /** When Blyggi first saw this forecast (the ledger), which dates it when it isn't pinned. */
  seenAt: string;
  pinnedVersion: number | null;
  pinnedAt: string | null;
  hashOk: boolean | null;
  changed: boolean;
  outcome: string | null;
  brier: number | null;
  topics: string[];
  /** The claim this one forked (§5.6), when it is a forecast on someone else's claim. */
  forkedFrom: { origin: string; id: string; version?: number } | null;
  /** The claim that counts (the earliest pinned version that carried it), so a forecast on it can copy it exactly. */
  block: ClaimBlock;
  /** Shared by a claim and all its forks: the address of the claim the chain starts from. */
  group: string;
}

export interface ExploreBlyg {
  origin: string;
  source: ExploreClaim['source'];
  blyg: string;
  claims: number;
  pinned: number;
  resolved: number;
  forecasts: number;
  brier: number | null;
  rankingAccuracy: number | null;
  rangeHits: number | null;
}

export const sure = (v: Record<string, any>) => sureOf(v as ClaimBlock);

// Topics are a rough first pass from the words of the claim, so the explorer
// can be browsed by subject before writers tag anything themselves.
const TOPICS: [string, RegExp][] = [
  ['Sports', /\b(bowl|league|cup|championship|nfl|nba|mlb|nhl|premier|cricket|football|soccer|rugby|tennis|olympics?|playoffs?|world series|grand prix|formula 1|f1|ashes|wimbledon|super bowl)\b/i],
  ['AI', /\b(ai|a\.i\.|llms?|gpt[-\w]*|claude|gemini|open[- ]weights?|agi|lmarena|machine learning|neural|frontier models?|language models?)\b/i],
  ['Markets', /\b(stocks?|market caps?|nasdaq|s&p|dow|bitcoin|btc|ether(eum)?|crypto|ipo|valuation|share price|bond yields?|treasur(y|ies)|oil price)\b/i],
  ['Economy', /\b(inflation|cpi|gdp|recession|unemployment|wages?|earnings|jobs|poverty|interest rates?|fed|central bank|tariffs?|trade deficit|productivity)\b/i],
  ['Science', /\b(proofs?|hypothesis|theorem|conjecture|physics|fusion|moon|mars|space|nasa|spacex|quantum|telescope|particle|genome)\b/i],
  ['Health', /\b(vaccines?|disease|polio|malaria|cancer|clinical trials?|fda|ema|who|life expectancy|pandemic|drugs?|health|measles|obesity|glp-1)\b/i],
  ['Climate & energy', /\b(renewables?|solar|wind power|emissions|co2|carbon|climate|temperatures?|electricity|coal|natural gas|nuclear power|batter(y|ies)|evs?|warming)\b/i],
  ['Politics', /\b(elections?|president|prime minister|parliament|congress|senate|votes?|referendum|bill|legislation|supreme court|war|ceasefire|treaty|sanctions)\b/i],
  ['Blygger', /\b(blygs?|blygger|hackathon|protocol institute)\b/i],
];

export function topics(text: string): string[] {
  const t = TOPICS.filter(([, re]) => re.test(text)).map(([name]) => name);
  return t.length ? t : ['Other'];
}

const hash = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const KEYS = ['claim', 'shape', 'probability', 'pick', 'outcomes', 'size', 'range', 'confidence', 'resolves_by', 'check', 'voids_if'] as const;
const same = (a: ClaimBlock, b: ClaimBlock) => KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));


let seen: Seen = {};

interface Found {
  id: string;
  page: string;
  origin: string;
  blyg: string;
  claim: ClaimBlock;
  resolution: ResolutionBlock | null;
  withdrawn: boolean;
  tier: Tier;
  source: ExploreClaim['source'];
  pin: { version: number; at: string; hashOk: boolean } | null;
  changed: boolean;
  forkedFrom: ExploreClaim['forkedFrom'];
}

/** One explorer entry, from wherever the claim was found, scored if resolved. */
function build(f: Found): { claim: ExploreClaim; score: ReturnType<typeof scoreClaim> | null } {
  const { claim, resolution } = f;
  const shape = shapeOf(claim as Record<string, unknown>) ?? 'binary';
  const status: Status = f.withdrawn ? 'withdrawn'
    : resolution ? (resolution.outcome === 'void' ? 'void' : 'resolved')
    : shape === 'record' ? 'record'
    : String(claim.resolves_by) <= today ? 'due' : 'open';
  const check = claim.check;
  let brier: number | null = null;
  let score: ReturnType<typeof scoreClaim> | null = null;
  if (status === 'resolved' && resolution) {
    score = scoreClaim(claim, resolution);
    if (score.forecasts.length) brier = score.forecasts.reduce((t, x) => t + (x.p - (x.hit ? 1 : 0)) ** 2, 0) / score.forecasts.length;
  }
  return {
    score,
    claim: {
      id: f.id,
      page: f.page,
      origin: f.origin,
      blyg: f.blyg,
      claim: String(claim.claim),
      shape,
      ...(claim.pick ? { pick: String(claim.pick) } : {}),
      sure: sure(claim as Record<string, any>),
      by: String(claim.resolves_by ?? ''),
      status,
      resolved: status === 'resolved' || status === 'void',
      check: check ? describeCheck(check) : typeof claim.criteria === 'string' ? claim.criteria : 'The author decides.',
      decidedBy: !check || (check.oracle === 'judgment' && (check as { by?: unknown }).by === 'author') ? 'author' : resolvesBy(check),
      pinned: f.pin !== null,
      tier: f.tier,
      source: f.source,
      seenAt: witness(seen, seenKey(f.page, claim as Record<string, unknown>), NOW),
      pinnedVersion: f.pin?.version ?? null,
      pinnedAt: f.pin?.at ?? null,
      hashOk: f.pin ? f.pin.hashOk : null,
      changed: f.changed,
      outcome: resolution ? describeOutcome(resolution) : null,
      brier,
      topics: topics(String(claim.claim)),
      forkedFrom: f.forkedFrom,
      block: claim,
      group: '',
    },
  };
}

function record(origin: string, blyg: string, source: ExploreClaim['source'], claims: ExploreClaim[], parts: ReturnType<typeof scoreClaim>[]): ExploreBlyg {
  const sum = summarize(parts);
  return {
    origin,
    source,
    blyg,
    claims: claims.length,
    pinned: claims.filter((c) => c.pinned).length,
    resolved: claims.filter((c) => c.resolved).length,
    forecasts: sum.forecasts,
    brier: sum.brier,
    rankingAccuracy: sum.rankingAccuracy,
    rangeHits: sum.rangeHits,
  };
}

async function get(url: string, accept: string): Promise<string> {
  const res = await fetch(url, { headers: { Accept: accept, 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (body.length > 5_000_000) throw new Error('too large');
  return body;
}

/** Claims from a feed (RSS/Atom) or a page listed in sources.json. A post's own resolution block resolves it. */
async function readSource(src: Source): Promise<{ blyg: ExploreBlyg; claims: ExploreClaim[] }> {
  const claims: ExploreClaim[] = [];
  const parts: ReturnType<typeof scoreClaim>[] = [];
  const posts: { page: string; html: string }[] = [];
  let name = src.by ?? new URL(src.url).host;
  let origin = src.url;
  if (src.kind === 'feed') {
    const feed = parseFeed(await get(src.url, 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5'));
    if (!src.by && feed.title) name = feed.title;
    if (feed.site) origin = new URL(feed.site, src.url).href;
    for (const item of feed.items) posts.push({ page: new URL(item.link, src.url).href, html: item.html });
  } else {
    posts.push({ page: src.url, html: await get(src.url, 'text/html, text/plain, text/markdown;q=0.9, */*;q=0.5') });
    if (src.by) origin = `${new URL(src.url).origin}/#${encodeURIComponent(src.by)}`;
  }
  for (const post of posts) {
    const found = blocksIn(post.html);
    const claim = found.claims[0]?.value;
    if (!claim?.claim) continue;
    const made = build({
      id: createHash('sha256').update(post.page).digest('hex').slice(0, 16),
      page: post.page, origin, blyg: name, claim,
      resolution: found.resolutions[0]?.value ?? null,
      withdrawn: false,
      tier: src.kind === 'feed' ? 'published' : 'linked',
      source: src.kind,
      pin: null, changed: false, forkedFrom: null,
    });
    if (made.score) parts.push(made.score);
    claims.push(made.claim);
  }
  return { claims, blyg: record(origin, name, src.kind, claims, parts) };
}

async function read(origin: string): Promise<{ blyg: ExploreBlyg; claims: ExploreClaim[] }> {
  const reader = await BlygReader.open(origin, { cacheDir: CACHE });
  const journal = await collect(reader);
  const title = journal.title ?? new URL(journal.origin).host;
  const claims: ExploreClaim[] = [];
  const parts = [];
  for (const { item, pins } of journal.entries) {
    const current = parseContent(item.content_md);
    const sorted = [...pins].sort((a, b) => a.version - b.version);
    let base: { claim: ClaimBlock; version: number; at: string; hashOk: boolean } | null = null;
    for (const pin of sorted) {
      const c = parseContent(pin.content_md).claims[0]?.value;
      if (c) {
        base = { claim: c, version: pin.version, at: pin.at, hashOk: hash(pin.content_md) === pin.content_hash };
        break;
      }
    }
    const claim = base?.claim ?? current.claims[0]?.value;
    if (!claim?.claim) continue;
    const page = new URL(item.page ?? `${item.kind === 'thread' ? 't' : 'f'}/${item.id}/`, journal.origin).href;
    const made = build({
      id: item.id, page, origin: journal.origin, blyg: title, claim,
      resolution: current.resolutions[0]?.value ?? null,
      withdrawn: item.kind === 'withdrawn',
      tier: base ? 'pinned' : 'published',
      source: 'blyg',
      pin: base ? { version: base.version, at: base.at, hashOk: base.hashOk } : null,
      changed: Boolean(base && current.claims[0] && !same(base.claim, current.claims[0].value)),
      forkedFrom: reference(item.forked_from),
    });
    if (made.score) parts.push(made.score);
    claims.push(made.claim);
  }
  return { claims, blyg: record(journal.origin, title, 'blyg', claims, parts) };
}

async function origins(): Promise<string[]> {
  const list = new Set(KNOWN);
  try {
    const res = await fetch(DIRECTORY, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const json = (await res.json()) as { blygs?: { origin?: unknown }[] };
    for (const b of json.blygs ?? []) if (typeof b.origin === 'string') list.add(b.origin.endsWith('/') ? b.origin : `${b.origin}/`);
  } catch (e) {
    console.error(`directory: ${e instanceof Error ? e.message : e}`);
  }
  return [...list];
}

async function main() {
  if (SEEN) {
    try { seen = JSON.parse(await readFile(SEEN, 'utf8')) as Seen; } catch { seen = {}; }
  }
  let extra: Source[] = [];
  try { extra = readSources(JSON.parse(await readFile(SOURCES, 'utf8'))); } catch { /* no sources file */ }
  const list = await origins();
  const jobs = [
    ...list.map((o) => ({ name: o, run: () => read(o) })),
    ...extra.map((src) => ({ name: src.url, run: () => readSource(src) })),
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
