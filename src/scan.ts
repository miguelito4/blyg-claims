// Reading claims from public sources: a blyg (its files and pins), a feed, or
// a single page. Shared by the scheduled scan (scripts/claims.ts) and the
// `score` command, so both read, date and score a claim the same way.

import { createHash } from 'node:crypto';
import { BlygReader, type FetchLike } from './fetch.ts';
import { reference } from './group.ts';
import { collect } from './collect.ts';
import { blocksIn, parseFeed, seenKey, witness, type Seen, type Source, type Tier } from './sources.ts';
import { parseContent } from '../extension/ui/core/parse.ts';
import { shapeOf } from '../extension/ui/core/shapes.ts';
import { describeCheck, sureOf } from '../extension/ui/core/compose.ts';
import { describeOutcome } from '../extension/ui/core/resolve.ts';
import { claimThatCounts, decidedBy, sameClaim, statusOf, type DecidedBy, type Status } from '../extension/ui/core/record.ts';
import { scoreClaim, summarize, type Scored, type Summary } from '../extension/ui/core/score.ts';
import type { ClaimBlock, ResolutionBlock } from '../extension/ui/core/types.ts';

export const USER_AGENT = 'Blyggi/0.1 (+https://github.com/miguelito4/blyg-claims)';

export interface ScanContext {
  /** ISO time of this run: the first-seen date of anything new. */
  now: string;
  /** YYYY-MM-DD, for due dates. */
  today: string;
  /** The first-seen ledger; new forecasts are added to it. */
  seen: Seen;
  fetch?: FetchLike;
  cacheDir?: string | null;
  userAgent?: string;
  log?: (message: string) => void;
}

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
  decidedBy: DecidedBy;
  pinned: boolean;
  /** How strong the evidence is: a pinned version on a blyg, a post anywhere, or a submitted link. */
  tier: Tier;
  /** Where it was found: a blyg (it has a track-record page), a feed, or a single page. */
  source: 'blyg' | 'feed' | 'page';
  /** When this forecast was first seen (the ledger), which dates it when it isn't pinned. */
  seenAt: string;
  pinnedVersion: number | null;
  pinnedAt: string | null;
  hashOk: boolean | null;
  changed: boolean;
  outcome: string | null;
  brier: number | null;
  /** One to three domains (src/topics.ts), the main one first. */
  topics: string[];
  /** About the forecaster's own life or work, not the world at large. */
  own: boolean;
  /** The claim this one forked (§5.6), when it is a forecast on someone else's claim. */
  forkedFrom: { origin: string; id: string; version?: number } | null;
  /** The claim that counts (the earliest pinned version that carried it), so a forecast on it can copy it exactly. */
  block: ClaimBlock;
  /** The resolution block, when there is one. */
  resolution?: ResolutionBlock;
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

export interface Read {
  blyg: ExploreBlyg;
  claims: ExploreClaim[];
  /** What each claim contributes to the score, in claim order; null when it isn't resolved. */
  scores: (Scored | null)[];
}

/** Everything scored, for a full summary (calibration, rankings, ranges). */
export const partsOf = (r: Pick<Read, 'scores'>): Scored[] => r.scores.filter((s): s is Scored => s !== null);

const sha256 = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');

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

/** One entry, from wherever the claim was found, scored if resolved. */
function build(f: Found, ctx: ScanContext): { claim: ExploreClaim; score: Scored | null } {
  const { claim, resolution } = f;
  const shape = shapeOf(claim as Record<string, unknown>) ?? 'binary';
  const status = statusOf(claim, resolution, f.withdrawn, ctx.today);
  let brier: number | null = null;
  let score: Scored | null = null;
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
      sure: sureOf(claim),
      by: String(claim.resolves_by ?? ''),
      status,
      resolved: status === 'resolved' || status === 'void',
      check: claim.check ? describeCheck(claim.check) : typeof claim.criteria === 'string' ? claim.criteria : 'The author decides.',
      decidedBy: decidedBy(claim),
      pinned: f.pin !== null,
      tier: f.tier,
      source: f.source,
      seenAt: witness(ctx.seen, seenKey(f.page, claim as Record<string, unknown>), ctx.now),
      pinnedVersion: f.pin?.version ?? null,
      pinnedAt: f.pin?.at ?? null,
      hashOk: f.pin ? f.pin.hashOk : null,
      changed: f.changed,
      outcome: resolution ? describeOutcome(resolution) : null,
      brier,
      topics: [],
      own: false,
      forkedFrom: f.forkedFrom,
      block: claim,
      ...(resolution ? { resolution } : {}),
      group: '',
    },
  };
}

function tally(origin: string, blyg: string, source: ExploreClaim['source'], claims: ExploreClaim[], parts: Scored[]): ExploreBlyg {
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

/** A text resource, size-limited, with a timeout. */
export async function getText(url: string, accept: string, ctx: Pick<ScanContext, 'fetch' | 'userAgent'>): Promise<string> {
  const f = ctx.fetch ?? ((u, init) => fetch(u, { ...init, redirect: 'follow', signal: AbortSignal.timeout(20000) }));
  const res = await f(url, { headers: { Accept: accept, 'User-Agent': ctx.userAgent ?? USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const body = await res.text();
  if (body.length > 5_000_000) throw new Error('too large');
  return body;
}

export const FEED_ACCEPT = 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5';
export const PAGE_ACCEPT = 'text/html, text/plain, text/markdown;q=0.9, */*;q=0.5';

/** Whether a document is an RSS or Atom feed. */
export const isFeed = (body: string) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<(rss|feed)[\s>]/i.test(body);

/**
 * Claims from a feed (RSS/Atom) or a page. A post's own resolution block
 * resolves it. Nothing here is pinned, so each forecast is dated by when it was
 * first seen. `body` skips the fetch when the caller already has the document.
 */
export async function readSource(src: Source, ctx: ScanContext, body?: string): Promise<Read> {
  const claims: ExploreClaim[] = [];
  const scores: (Scored | null)[] = [];
  const posts: { page: string; html: string }[] = [];
  let name = src.by ?? new URL(src.url).host;
  let origin = src.url;
  if (src.kind === 'feed') {
    const feed = parseFeed(body ?? await getText(src.url, FEED_ACCEPT, ctx));
    if (!src.by && feed.title) name = feed.title;
    if (feed.site) origin = new URL(feed.site, src.url).href;
    for (const item of feed.items) posts.push({ page: new URL(item.link, src.url).href, html: item.html });
  } else {
    posts.push({ page: src.url, html: body ?? await getText(src.url, PAGE_ACCEPT, ctx) });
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
      source: src.kind === 'feed' ? 'feed' : 'page',
      pin: null, changed: false, forkedFrom: null,
    }, ctx);
    scores.push(made.score);
    claims.push(made.claim);
  }
  return { claims, scores, blyg: tally(origin, name, src.kind === 'feed' ? 'feed' : 'page', claims, partsOf({ scores })) };
}

/** Claims on a blyg. The claim that counts is the earliest pinned version that carried it; its content hash is checked. */
export async function readBlyg(reader: BlygReader, ctx: ScanContext): Promise<Read> {
  const journal = await collect(reader, new Date(ctx.now));
  const title = journal.title ?? new URL(journal.origin).host;
  const claims: ExploreClaim[] = [];
  const scores: (Scored | null)[] = [];
  for (const { item, pins } of journal.entries) {
    const current = parseContent(item.content_md);
    const base = claimThatCounts(pins.map((p) => ({ version: p.version, at: p.at, content_md: p.content_md, hashOk: sha256(p.content_md) === p.content_hash })));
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
      changed: Boolean(base && current.claims[0] && !sameClaim(base.claim, current.claims[0].value)),
      forkedFrom: reference(item.forked_from),
    }, ctx);
    scores.push(made.score);
    claims.push(made.claim);
  }
  return { claims, scores, blyg: tally(journal.origin, title, 'blyg', claims, partsOf({ scores })) };
}

/** Opens a blyg with the context's fetch, cache and User-Agent. */
export function openBlyg(url: string, ctx: ScanContext): Promise<BlygReader> {
  return BlygReader.open(url, { fetch: ctx.fetch, cacheDir: ctx.cacheDir ?? null, userAgent: ctx.userAgent ?? USER_AGENT, log: ctx.log });
}

/** Every claim's contribution, summarized: the track record across whatever was read. */
export function trackRecord(reads: Read[]): Summary {
  return summarize(reads.flatMap(partsOf));
}
