import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BRIER_NOTE, format, run, score } from '../src/cli.ts';
import type { ScanContext } from '../src/scan.ts';
import { CASEYJR, caseyjrDir, fixtureFetch } from './helpers.ts';

const NOW = '2026-12-05T12:00:00.000Z';
const ctx = (fetch: ScanContext['fetch'], seen = {}): ScanContext => ({ now: NOW, today: NOW.slice(0, 10), seen, fetch });

/** A fetch over an in-memory site: exact URLs to bodies, anything else 404. */
function site(files: Record<string, unknown>) {
  return async (url: string) => {
    const body = files[url];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  };
}

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const fence = (label: string, v: unknown) => '```' + label + '\n' + JSON.stringify(v, null, 2) + '\n```\n';

// A small blyg: one claim pinned at v1 and resolved yes in v2; one pinned,
// then edited (the pinned version must be scored); one whose pin fails its
// hash; one unpinned and open.
const B = 'https://jo.example/blyg/';
const rain = { claim: 'It rains in Lisbon on 1 December', probability: 0.8, resolves_by: '2026-12-01' };
const coin = { claim: 'The coin lands heads', probability: 0.6, resolves_by: '2026-11-30' };
const moon = { claim: 'A crewed lunar landing in 2026', probability: 0.1, resolves_by: '2026-12-31' };
const mars = { claim: 'A crewed Mars landing by 2040', probability: 0.2, resolves_by: '2040-12-31' };
const yes = { outcome: true, resolved_at: '2026-12-01', evidence: ['https://ipma.example/'] };
const no = { outcome: false, resolved_at: '2026-11-30', evidence: ['https://coin.example/'] };

function item(id: string, versions: { md: string; at: string; pinned: boolean; hash?: string }[]) {
  const last = versions[versions.length - 1];
  const files: Record<string, unknown> = {
    [`${B}items/${id}.json`]: {
      blyg: '0.4', id, kind: 'fragment', origin: B, page: `f/${id}/`, created: versions[0].at, updated: last.at,
      version: versions.length, content_md: last.md, content_hash: sha(last.md),
      changelog: versions.map((v, i) => ({ version: i + 1, at: v.at, note: null, ...(v.pinned ? { pinned: true } : {}) })),
    },
  };
  versions.forEach((v, i) => {
    if (v.pinned) {
      files[`${B}items/${id}/v${i + 1}.json`] = {
        blyg: '0.4', id, kind: 'fragment', version: i + 1, at: v.at, note: null, pinned: true, origin: B,
        content_md: v.md, content_hash: v.hash ?? sha(v.md),
      };
    }
  });
  return files;
}

const jo = site({
  [`${B}blyg.json`]: { blyg: '0.4', title: "Jo's blyg" },
  [`${B}items/index.json`]: {
    updated: NOW,
    items: ['rain', 'coin', 'moon', 'mars'].map((id) => ({ id, kind: 'fragment', created: NOW, updated: NOW, version: id === 'rain' || id === 'coin' ? 2 : 1 })),
  },
  ...item('rain', [
    { md: 'Rain.\n\n' + fence('claim', rain), at: '2026-11-01T10:00:00Z', pinned: true },
    { md: 'Rain.\n\n' + fence('claim', rain) + '\n' + fence('resolution', yes), at: '2026-12-02T10:00:00Z', pinned: false },
  ]),
  ...item('coin', [
    { md: fence('claim', coin), at: '2026-11-02T10:00:00Z', pinned: true },
    { md: fence('claim', { ...coin, probability: 0.1 }) + '\n' + fence('resolution', no), at: '2026-11-30T10:00:00Z', pinned: false },
  ]),
  ...item('moon', [{ md: fence('claim', moon), at: '2026-11-03T10:00:00Z', pinned: true, hash: 'sha256:' + '0'.repeat(64) }]),
  ...item('mars', [{ md: fence('claim', mars), at: '2026-11-04T10:00:00Z', pinned: false }]),
});

test('score: a blyg, scored from the earliest pinned version of each claim', async () => {
  const r = await score(B, ctx(jo));
  assert.equal(r.kind, 'blyg');
  assert.equal(r.name, "Jo's blyg");
  const by = Object.fromEntries(r.claims.map((c) => [c.id, c]));
  assert.equal(by.rain.status, 'resolved');
  assert.equal(by.rain.tier, 'pinned');
  assert.equal(by.rain.pinnedAt, '2026-11-01T10:00:00Z');
  assert.equal(by.rain.outcome, 'Yes');
  // Edited from 0.6 to 0.1 after pinning: the pinned 0.6 is scored, and the edit is shown.
  assert.equal(by.coin.changed, true);
  assert.equal(by.coin.block.probability, 0.6);
  assert.ok(Math.abs(by.coin.brier! - 0.36) < 1e-12);
  assert.equal(by.moon.hashOk, false);
  assert.equal(by.moon.status, 'open');
  assert.equal(by.mars.tier, 'published');
  assert.equal(by.mars.seenAt, NOW);
  assert.deepEqual(r.counts, { claims: 4, pinned: 3, open: 2, due: 0, resolved: 2, void: 0, record: 0, withdrawn: 0 });
  // (0.8 − 1)² = 0.04 and (0.6 − 0)² = 0.36: mean 0.2.
  assert.equal(r.record.forecasts, 2);
  assert.ok(Math.abs(r.record.brier! - 0.2) < 1e-12);
});

test('score: an item page on a blyg scores just that claim', async () => {
  const r = await score(`${B}f/rain/`, ctx(jo));
  assert.equal(r.kind, 'blyg');
  assert.deepEqual(r.claims.map((c) => c.id), ['rain']);
  assert.ok(Math.abs(r.record.brier! - 0.04) < 1e-12);
});

test('score: the live caseyjr.org snapshot', async () => {
  const r = await score(CASEYJR, ctx(fixtureFetch(CASEYJR, caseyjrDir)));
  assert.equal(r.kind, 'blyg');
  assert.ok(r.claims.length >= 1);
  assert.ok(r.claims.every((c) => c.tier === 'pinned' && c.hashOk === true));
  assert.equal(r.record.brier, null);
});

const escaped = (v: unknown) => JSON.stringify(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const FEED = 'https://al.example/feed.xml';
const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Al's forecasts</title><link>https://al.example/</link>
  <item><title>Coin</title><link>https://al.example/coin</link><pubDate>Sun, 01 Nov 2026 10:00:00 GMT</pubDate>
    <content:encoded><![CDATA[<p>Heads.</p><pre><code class="language-claim">${escaped({ ...coin, probability: 0.3 })}</code></pre><pre><code class="language-resolution">${escaped(no)}</code></pre>]]></content:encoded></item>
  <item><title>Mars</title><link>https://al.example/mars</link>
    <description>${escaped(`<pre><code>${escaped(mars)}</code></pre>`)}</description></item>
  <item><title>Just words</title><link>https://al.example/words</link><description>No claim here.</description></item>
</channel></rss>`;

test('score: a feed, with a resolution in the same post', async () => {
  const r = await score(FEED, ctx(site({ [FEED]: rss })));
  assert.equal(r.kind, 'feed');
  assert.equal(r.name, "Al's forecasts");
  assert.deepEqual(r.claims.map((c) => [c.page, c.status, c.tier]), [
    ['https://al.example/coin', 'resolved', 'published'],
    ['https://al.example/mars', 'open', 'published'],
  ]);
  // The feed's pubDate is never the date: first sight is.
  assert.ok(r.claims.every((c) => c.seenAt === NOW && c.pinnedAt === null));
  assert.ok(Math.abs(r.record.brier! - 0.09) < 1e-12);
});

test('score: a single page, and a ledger dates it by first sight', async () => {
  const PAGE = 'https://sam.example/posts/bet';
  const html = `<html><body><article><p>My bet.</p><pre><code class="language-claim">${escaped(moon)}</code></pre></article></body></html>`;
  const key = `${PAGE}#${JSON.stringify([moon.claim, null, moon.probability, null, null, null, null, null, moon.resolves_by])}`;
  const r = await score(PAGE, ctx(site({ [PAGE]: html }), { [key]: '2026-11-15T06:00:00Z' }));
  assert.equal(r.kind, 'page');
  assert.equal(r.claims[0].tier, 'linked');
  assert.equal(r.claims[0].seenAt, '2026-11-15T06:00:00Z');
  assert.equal(r.ledger, true);
});

test('format: statuses, outcomes, warnings, and what a Brier score means', async () => {
  const text = format(await score(B, ctx(jo)));
  assert.match(text, /RESOLVED\s+It rains in Lisbon/);
  assert.match(text, /Outcome: Yes · Brier 0\.040/);
  assert.match(text, /does not match its content hash/);
  assert.match(text, /edited after it was pinned/);
  assert.match(text, /Brier score 0\.200 over 2 forecasts/);
  assert.ok(text.includes(BRIER_NOTE));
  assert.match(text, /dated by this run/);
});

test('run: score prints text or JSON; bad arguments exit 2', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const io = { fetch: site({ [FEED]: rss }), now: new Date(NOW), out: (t: string) => out.push(t), err: (t: string) => err.push(t) };
  assert.equal(await run(['score', FEED, '--json'], io), 0);
  const json = JSON.parse(out.pop()!);
  assert.equal(json.kind, 'feed');
  assert.equal(json.counts.resolved, 1);
  assert.equal(await run(['score', FEED], io), 0);
  assert.match(out.pop()!, /Track record: 2 claims, 0 pinned/);
  assert.equal(await run(['score'], io), 2);
  assert.equal(await run(['score', FEED, '--today', 'soon'], io), 2);
  assert.equal(await run(['nope'], io), 2);
});

test('run: --seen reads a ledger file and never writes to it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'blyg-claims-'));
  const file = join(dir, 'seen.json');
  await writeFile(file, '{}');
  const out: string[] = [];
  const io = { fetch: site({ [FEED]: rss }), now: new Date(NOW), out: (t: string) => out.push(t), err: () => {} };
  assert.equal(await run(['score', FEED, '--seen', file, '--json'], io), 0);
  const { readFile } = await import('node:fs/promises');
  assert.equal(await readFile(file, 'utf8'), '{}');
});

test('score: the hackathon claim as resolved on caseyjr.org (v2, 2026-11-29), scored from pinned v1', async () => {
  const dir = new URL('./fixtures/live/caseyjr-resolved/', import.meta.url);
  const r = await score(`${CASEYJR}t/08sexhmqfwe8w9tk7n47gndcdf/`, ctx(fixtureFetch(CASEYJR, dir)));
  assert.equal(r.claims.length, 1);
  const c = r.claims[0];
  assert.equal(c.status, 'resolved');
  assert.equal(c.outcome, 'Yes');
  assert.equal(c.pinnedVersion, 1);
  assert.equal(c.hashOk, true);
  assert.equal(c.changed, false);
  // p = 0.85, outcome yes: (0.85 − 1)² = 0.0225.
  assert.ok(Math.abs(c.brier! - 0.0225) < 1e-12);
  assert.deepEqual(r.counts, { claims: 1, pinned: 1, open: 0, due: 0, resolved: 1, void: 0, record: 0, withdrawn: 0 });
});
