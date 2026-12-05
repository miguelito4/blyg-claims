// Adding a forecast from anywhere: the rules behind blyggi.com's "add a link"
// form (worker/index.ts) and the GitHub issue form (scripts/add-source.ts).
// Pure: no fetching and no writing here, so both callers and the tests share
// exactly the same judgement.

import { sureOf } from '../extension/ui/core/compose.ts';
import { shapeOf } from '../extension/ui/core/shapes.ts';
import type { ClaimBlock } from '../extension/ui/core/types.ts';
import { blocksIn, decode, parseFeed, readSources, type Source } from './sources.ts';

/** What a reader sees before agreeing to add: enough to recognize their own forecast. */
export interface Preview {
  claim: string;
  sure: string;
  /** YYYY-MM-DD; empty for an on-the-record statement with no date. */
  by: string;
  shape: string;
  /** Where the claim sits: the page itself, or a post in the feed. */
  page: string;
}

export interface Inspection {
  url: string;
  /** A blyg is followed whole: every claim on it, now and later, pinned ones counting most. */
  kind: 'blyg' | 'feed' | 'page';
  /** The page's or feed's own title, for "Found it on …". */
  title: string | null;
  /** A best guess at whose forecasts these are, for the reader to confirm or change. */
  by: string | null;
  claims: Preview[];
  /** A page that advertises a feed: following it brings future forecasts in by themselves. */
  feed: string | null;
}

export type UrlCheck = { url: string } | { error: string };

/** A public https address and nothing else: no credentials, ports, IP literals or local names. */
export function checkUrl(raw: unknown): UrlCheck {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'Paste the link to your post.' };
  let text = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = 'https://' + text;
  let u: URL;
  try { u = new URL(text); } catch { return { error: "That doesn't look like a web address." }; }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') return { error: 'Only web links (https://…) can be added.' };
  if (u.username || u.password) return { error: 'Leave the username and password out of the link.' };
  if (u.port) return { error: 'Use the ordinary address, without a port number.' };
  const host = u.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':') || host === 'localhost' || !host.includes('.') || /\.(local|internal|localhost|lan|home|arpa)$/.test(host)) {
    return { error: 'That address is not on the public web.' };
  }
  u.hash = '';
  return { url: u.href };
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decode(m[2] ?? m[3] ?? '').trim() : null;
};
const meta = (html: string, key: string): string | null => {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const k = attr(m[0], 'name') ?? attr(m[0], 'property');
    if (k && k.toLowerCase() === key) {
      const v = attr(m[0], 'content');
      if (v) return v;
    }
  }
  return null;
};
// Platform names a page carries as its "site", which say nothing about whose forecast it is.
const PLATFORMS = /^(gist|github|substack|medium|wordpress(\.com)?|blogger|ghost|tumblr|notion|beehiiv|buttondown|mastodon|x|twitter|linkedin|bluesky|reddit|hacker news|youtube)$/i;
/** On a gist, the owner is the first part of the path. */
const gistOwner = (url: string) => { const u = new URL(url); return u.hostname === 'gist.github.com' ? u.pathname.split('/')[1] || null : null; };
const clip = (s: string | null, n = 80) => (s ? s.replace(/\s+/g, ' ').trim().slice(0, n) || null : null);

function preview(c: ClaimBlock, page: string): Preview {
  return { claim: String(c.claim), sure: sureOf(c), by: typeof c.resolves_by === 'string' ? c.resolves_by : '', shape: shapeOf(c as Record<string, unknown>) ?? 'binary', page };
}

const looksLikeFeed = (body: string, type: string) =>
  /(rss|atom)\+xml|\/xml/i.test(type) || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<(rss|feed)[\s>]/i.test(body);

/** What's at the address: a feed or a page, its claims, and who they seem to be by. */
export function inspect(url: string, body: string, contentType = ''): Inspection {
  if (looksLikeFeed(body, contentType)) {
    const feed = parseFeed(body);
    const claims: Preview[] = [];
    for (const item of feed.items) {
      const c = blocksIn(item.html).claims[0]?.value;
      if (c?.claim) claims.push(preview(c, new URL(item.link, url).href));
    }
    return { url, kind: 'feed', title: clip(feed.title, 120), by: clip(feed.title), claims, feed: null };
  }
  const claims = blocksIn(body).claims.map((c) => c.value).filter((c) => c.claim).map((c) => preview(c, url));
  const title = clip(meta(body, 'og:title') ?? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ? decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)![1]) : null), 120);
  const site = meta(body, 'og:site_name');
  const author = meta(body, 'author') ?? meta(body, 'twitter:creator') ?? gistOwner(url) ?? (site && !PLATFORMS.test(site.trim()) ? site : null);
  // A blyg's item page points at its item document (Blygger §5); then the
  // whole blyg is what to follow, read the way the scan reads blygs.
  for (const m of body.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel\s*=\s*["']?alternate/i.test(m[0]) || !/type\s*=\s*["']application\/json/i.test(m[0])) continue;
    const href = attr(m[0], 'href');
    const at = href ? /^(.*\/)items\/[^/]+\.json$/.exec(new URL(href, url).href) : null;
    if (at) return { url: at[1], kind: 'blyg', title, by: clip(meta(body, 'og:site_name') ?? author) ?? new URL(url).hostname, claims, feed: null };
  }
  let feed: string | null = null;
  for (const m of body.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel\s*=\s*["']?alternate/i.test(m[0]) || !/type\s*=\s*["']application\/(rss|atom)\+xml/i.test(m[0])) continue;
    const href = attr(m[0], 'href');
    if (!href) continue;
    try { feed = new URL(href, url).href; } catch { /* ignore */ }
    if (feed) break;
  }
  return { url, kind: 'page', title, by: clip(author && !/^https?:/.test(author) ? author : null) ?? new URL(url).hostname.replace(/^www\./, ''), claims, feed };
}

export interface Addition {
  url: string;
  kind: 'blyg' | 'feed' | 'page';
  by?: string;
}

export type Added = { json: { directory?: unknown; sources: unknown[] }; added: Addition[]; already: Addition[] };

/** sources.json with these additions, skipping any address already listed. */
export function addSources(file: unknown, additions: Addition[], today: string): Added {
  const json = (file && typeof file === 'object' ? { ...(file as Record<string, unknown>) } : {}) as { directory?: unknown; sources: unknown[] };
  json.sources = Array.isArray(json.sources) ? [...json.sources] : [];
  const listed = new Set(readSources(json).map((s: Source) => s.url.replace(/\/$/, '')));
  const added: Addition[] = [];
  const already: Addition[] = [];
  for (const a of additions) {
    const key = a.url.replace(/\/$/, '');
    if (listed.has(key)) { already.push(a); continue; }
    listed.add(key);
    json.sources.push({ url: a.url, kind: a.kind, ...(a.by ? { by: a.by } : {}), added: today, via: 'blyggi.com' });
    added.push(a);
  }
  return { json, added, already };
}

/** A name for the record: what the reader typed, tidied, or nothing. */
export function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || undefined;
}

/** sources.json as it's kept in the repository: one source per line, so diffs read as one line each. */
export function formatSources(json: { sources: unknown[] } & Record<string, unknown>): string {
  const rest = Object.entries(json).filter(([k]) => k !== 'sources').map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const lines = json.sources.map((s) => '    ' + JSON.stringify(s).replace(/^\{/, '{ ').replace(/\}$/, ' }').replace(/","/g, '", "').replace(/":/g, '": '));
  return `{\n${[...rest, `  "sources": [\n${lines.join(',\n')}\n  ]`].join(',\n')}\n}\n`;
}
