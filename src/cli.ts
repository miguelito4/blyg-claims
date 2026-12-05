#!/usr/bin/env node
// blyg-claims score <url> [--json] [--seen file-or-url] [--today YYYY-MM-DD] [--cache dir]
//   Each claim's status and outcome, and the track record (Brier score and
//   counts), for a blyg, a feed or a single page. Public sources only; the
//   same reading and scoring code as the blyggi.com scan.
//
// blyg-claims collect <blyg url>... [--cache dir] [--no-cache]
//   Every claim item on each blyg with its pinned versions, as JSON.

import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BlygReader, normalize, type FetchLike } from './fetch.ts';
import { collect } from './collect.ts';
import { getText, isFeed, openBlyg, PAGE_ACCEPT, readBlyg, readSource, trackRecord, type ExploreClaim, type Read, type ScanContext } from './scan.ts';
import type { Seen } from './sources.ts';
import { parseContent } from '../extension/ui/core/parse.ts';
import { brierWords, type Summary } from '../extension/ui/core/score.ts';

const USAGE = `usage:
  blyg-claims score <url> [--json] [--seen <file or url>] [--today YYYY-MM-DD] [--cache <dir>]
      <url> is a blyg, an RSS or Atom feed, or a single page.
  blyg-claims collect <blyg url>... [--cache <dir>] [--no-cache]`;

export const BRIER_NOTE = 'Lower is better; always guessing 50% scores 0.250.';

export interface Io {
  fetch?: FetchLike;
  now?: Date;
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface ScoreReport {
  url: string;
  /** What the URL turned out to be. */
  kind: 'blyg' | 'feed' | 'page';
  name: string;
  at: string;
  /** True when unpinned claims are dated by a ledger, false when by this run. */
  ledger: boolean;
  claims: ExploreClaim[];
  counts: { claims: number; pinned: number; open: number; due: number; resolved: number; void: number; record: number; withdrawn: number };
  record: Summary;
}

/** Reads `url` as a blyg if it is one (or an item on one), else as a feed or a page, and scores it. */
export async function score(url: string, ctx: ScanContext): Promise<ScoreReport> {
  // Before reading: reading adds this run's sightings to the ledger.
  const ledger = Object.keys(ctx.seen).length > 0;
  let read: Read | null = null;
  let kind: ScoreReport['kind'] = 'page';
  const reader = await openBlyg(url, ctx).catch(() => null);
  if (reader) {
    const whole = await readBlyg(reader, ctx);
    const asked = normalize(url);
    // The blyg's own address scores the whole blyg; an item's page scores that item.
    const mine = asked === reader.origin ? whole.claims : whole.claims.filter((c) => normalize(c.page) === asked);
    if (mine.length) {
      kind = 'blyg';
      read = mine === whole.claims ? whole : { ...whole, claims: mine, scores: mine.map((c) => whole.scores[whole.claims.indexOf(c)]) };
    }
  }
  if (!read) {
    // Not a blyg address (or a blyg's feed, or some other page on its host).
    const body = await getText(url, `application/rss+xml, application/atom+xml, ${PAGE_ACCEPT}`, ctx);
    kind = isFeed(body) ? 'feed' : 'page';
    read = await readSource({ url, kind }, ctx, body);
  }
  const by = (s: ExploreClaim['status']) => read.claims.filter((c) => c.status === s).length;
  return {
    url,
    kind,
    name: read.blyg.blyg,
    at: ctx.now,
    ledger,
    claims: read.claims,
    counts: {
      claims: read.claims.length,
      pinned: read.claims.filter((c) => c.pinned).length,
      open: by('open'), due: by('due'), resolved: by('resolved'), void: by('void'), record: by('record'), withdrawn: by('withdrawn'),
    },
    record: trackRecord([read]),
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The report as text for a terminal. */
export function format(r: ScoreReport): string {
  const lines: string[] = [];
  lines.push(`${r.name} (${r.kind}) ${r.url}`);
  lines.push('');
  if (!r.claims.length) lines.push('No claims found.');
  for (const c of r.claims) {
    const dated = c.pinnedAt ? `pinned ${c.pinnedAt.slice(0, 10)}` : `${c.tier}, first seen ${c.seenAt.slice(0, 10)}`;
    lines.push(`${c.status.toUpperCase().padEnd(9)} ${c.claim}`);
    lines.push(`          ${[c.sure, `by ${c.by}`, dated].filter(Boolean).join(' · ')}`);
    if (c.outcome) lines.push(`          Outcome: ${c.outcome}${c.brier !== null ? ` · Brier ${c.brier.toFixed(3)}` : ''}`);
    if (c.hashOk === false) lines.push('          WARNING: the pinned version does not match its content hash');
    if (c.changed) lines.push('          Note: the claim was edited after it was pinned; the pinned version is scored');
    lines.push(`          ${c.page}`);
  }
  const n = r.counts;
  const s = r.record;
  lines.push('');
  lines.push(`Track record: ${n.claims} claim${n.claims === 1 ? '' : 's'}, ${n.pinned} pinned. ` +
    `${n.resolved} resolved, ${n.void} void, ${n.due} due, ${n.open} open` +
    `${n.record ? `, ${n.record} on record` : ''}${n.withdrawn ? `, ${n.withdrawn} withdrawn` : ''}.`);
  lines.push(s.brier !== null
    ? `Brier score ${s.brier.toFixed(3)} over ${s.forecasts} forecast${s.forecasts === 1 ? '' : 's'}: ${brierWords(s.brier)}. ${BRIER_NOTE}`
    : `Brier score: nothing scored yet. ${BRIER_NOTE}`);
  if (s.rankings) lines.push(`Rankings: ${pct(s.rankingAccuracy!)} of predicted places right, over ${s.rankings}.`);
  if (s.ranges) lines.push(`Ranges: ${pct(s.rangeHits!)} held the true value, against ${pct(s.rangeConfidence!)} stated confidence, over ${s.ranges}.`);
  if (r.claims.some((c) => !c.pinned)) {
    lines.push(r.ledger
      ? 'Unpinned claims are dated by when the ledger first saw them.'
      : 'Unpinned claims are dated by this run: there is no ledger. Pass --seen with a ledger (such as the ledger branch\'s seen.json) to date them by first sight.');
  }
  return lines.join('\n');
}

async function readSeen(where: string, io: Io): Promise<Seen> {
  const text = /^https?:\/\//.test(where) ? await getText(where, 'application/json', { fetch: io.fetch }) : await readFile(where, 'utf8');
  const seen = JSON.parse(text);
  if (!seen || typeof seen !== 'object' || Array.isArray(seen)) throw new Error(`${where} is not a first-seen ledger`);
  // Copied, so the ledger passed in is never written to.
  return { ...seen };
}

export async function run(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--json' || a === '--no-cache') flags.set(a, true);
    else if (a.startsWith('--')) {
      if (i + 1 >= rest.length) { io.err(`${a} needs a value\n${USAGE}`); return 2; }
      flags.set(a, rest[++i]);
    } else positional.push(a);
  }
  const now = io.now ?? new Date();

  if (command === 'score') {
    if (positional.length !== 1) { io.err(USAGE); return 2; }
    const today = flags.get('--today');
    if (today !== undefined && (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today))) { io.err('--today must be YYYY-MM-DD'); return 2; }
    const seenAt = flags.get('--seen');
    const seen = typeof seenAt === 'string' ? await readSeen(seenAt, io) : {};
    const cache = flags.get('--cache');
    const ctx: ScanContext = {
      now: now.toISOString(),
      today: typeof today === 'string' ? today : now.toISOString().slice(0, 10),
      seen,
      fetch: io.fetch,
      cacheDir: typeof cache === 'string' ? cache : null,
      log: io.err,
    };
    const report = await score(positional[0], ctx);
    io.out(flags.has('--json') ? JSON.stringify(report, null, 2) : format(report));
    return 0;
  }

  if (command === 'collect') {
    if (!positional.length) { io.err(USAGE); return 2; }
    const cache = flags.get('--cache');
    const cacheDir = flags.has('--no-cache') ? null : typeof cache === 'string' ? cache : '.cache';
    const out = [];
    for (const url of positional) {
      const reader = await BlygReader.open(url, { cacheDir, fetch: io.fetch, log: io.err });
      const journal = await collect(reader, now);
      out.push({
        origin: journal.origin,
        title: journal.title,
        fetchedAt: journal.fetchedAt,
        itemsScanned: journal.itemsScanned,
        failures: journal.failures,
        claims: journal.entries.map(({ item, pins }) => ({
          id: item.id,
          kind: item.kind,
          version: item.version,
          page: item.page ? new URL(item.page, journal.origin).href : null,
          current: parseContent(item.content_md),
          pins: pins.map((p) => ({ version: p.version, at: p.at, note: p.note, content_hash: p.content_hash })),
        })),
      });
    }
    io.out(JSON.stringify(out, null, 2));
    return 0;
  }

  io.err(USAGE);
  return 2;
}

const invoked = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invoked) {
  run(process.argv.slice(2), { out: (t) => console.log(t), err: (t) => console.error(t) }).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
