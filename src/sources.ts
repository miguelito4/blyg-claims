// Claims from outside the Blygger directory: any RSS or Atom feed, and any
// public page, as long as the claim block is in it. Venkat's degradation rule
// (retro, Dec 5): full protocol support earns the most (a pinned version, a
// content hash), but a blob anywhere still counts. Pure parsing here; the scan
// does the fetching.
//
// A claim block is found three ways, most specific first:
//  - an HTML code block labeled `language-claim` (or `language-resolution`);
//  - an unlabeled HTML code block whose JSON is a claim (it has `resolves_by`)
//    or a resolution (it has `outcome`), since many blog editors drop the label;
//  - a fenced block in plain text or Markdown (a gist, a .md file).

import { parseContent, type Parsed } from '../extension/ui/core/parse.ts';

export type Tier = 'pinned' | 'published' | 'linked';

/** An extra place to look, from sources.json. */
export interface Source {
  /** A blyg (read through its protocol files), a feed (RSS/Atom) or a page. */
  url: string;
  kind: 'blyg' | 'feed' | 'page';
  /** Who the forecasts are by, when the host doesn't say (a page quoting someone). */
  by?: string;
  /** When it was added, and through which issue, for the record. */
  added?: string;
  issue?: number;
}

export interface FeedItem {
  link: string;
  title: string;
  /** As the feed states it. Self-asserted: never used to date a forecast. */
  published: string | null;
  html: string;
}

export interface Feed {
  title: string | null;
  site: string | null;
  items: FeedItem[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const cdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? m[1] : null;
};
/** Text of an element: CDATA unwrapped, entities decoded once. */
const text = (xml: string, name: string): string | null => {
  const v = tag(xml, name);
  if (v === null) return null;
  const raw = cdata(v);
  return v.includes('<![CDATA[') ? raw.trim() : decode(raw).trim();
};

/** RSS 2.0 or Atom. Entries without a link are dropped. */
export function parseFeed(xml: string): Feed {
  const atom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = [...xml.matchAll(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi)].map((m) => m[0]);
  const head = xml.slice(0, xml.search(atom ? /<entry[\s>]/i : /<item[\s>]/i) >>> 0);
  const atomLink = (x: string) => {
    const links = [...x.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
    const alt = links.find((a) => !/rel=["']/.test(a) || /rel=["']alternate["']/.test(a));
    const href = alt && /href=["']([^"']+)["']/.exec(alt);
    return href ? decode(href[1]) : null;
  };
  const items: FeedItem[] = [];
  for (const b of blocks) {
    const link = atom ? atomLink(b) : text(b, 'link');
    if (!link) continue;
    items.push({
      link,
      title: text(b, 'title') ?? '',
      published: (atom ? text(b, 'published') ?? text(b, 'updated') : text(b, 'pubDate') ?? text(b, 'dc:date')) || null,
      html: (atom ? text(b, 'content') ?? text(b, 'summary') : text(b, 'content:encoded') ?? text(b, 'description')) ?? '',
    });
  }
  return { title: text(head, 'title'), site: atom ? atomLink(head) : text(head, 'link'), items };
}

/** The claim and resolution blocks in a page, a feed item's HTML, or plain text. */
export function blocksIn(content: string): Parsed {
  const fences: string[] = [];
  const isHtml = /<(pre|code|p|div|article|html|body)[\s>]/i.test(content);
  if (isHtml) {
    for (const m of content.matchAll(/<pre[^>]*>\s*<code([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi)) {
      const body = decode(m[2].replace(/<[^>]+>/g, '')).replace(/\n$/, '');
      const lang = /class=["'][^"']*\blanguage-([\w-]+)/i.exec(m[1])?.[1]?.toLowerCase() ?? '';
      const label = lang === 'claim' || lang === 'resolution' ? lang : lang === '' || lang === 'json' ? sniff(body) : null;
      if (label) fences.push('```' + label + '\n' + body + '\n```');
    }
    return parseContent(fences.join('\n\n'));
  }
  return parseContent(content);
}

function sniff(body: string): 'claim' | 'resolution' | null {
  try {
    const v = JSON.parse(body);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if ('resolves_by' in v) return 'claim';
    if ('outcome' in v) return 'resolution';
  } catch { /* not JSON */ }
  return null;
}

/** Where to look beyond the directory. Bad entries are dropped, not fatal. */
export function readSources(json: unknown): Source[] {
  const list = (json as { sources?: unknown })?.sources;
  if (!Array.isArray(list)) return [];
  const out: Source[] = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const { url, kind, by, added, issue } = s as Record<string, unknown>;
    if (typeof url !== 'string' || (kind !== 'blyg' && kind !== 'feed' && kind !== 'page')) continue;
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
    } catch { continue; }
    out.push({ url, kind, ...(typeof by === 'string' && by.trim() ? { by: by.trim() } : {}), ...(typeof added === 'string' ? { added } : {}), ...(typeof issue === 'number' ? { issue } : {}) });
  }
  return out;
}

/** The directory of blygs to scan, from sources.json: a URL, or null for none. Default blygger.com's. */
export const DEFAULT_DIRECTORY = 'https://blygger.com/blygs.json';
export function readDirectory(json: unknown): string | null {
  const d = (json as { directory?: unknown })?.directory;
  if (d === null || d === false) return null;
  if (typeof d === 'string') {
    try { if (['https:', 'http:'].includes(new URL(d).protocol)) return d; } catch { /* fall through */ }
  }
  return DEFAULT_DIRECTORY;
}

/**
 * The first-seen ledger. A forecast that isn't pinned is dated by the first
 * scan that saw it, not by the date its author gives it. Each scan's ledger is
 * committed, so the repository's history is a witness anyone can check.
 * Keyed by where the claim is and what it says, so an edit is a new forecast.
 */
export type Seen = Record<string, string>;

export function seenKey(page: string, claim: Record<string, unknown>): string {
  const KEYS = ['claim', 'shape', 'probability', 'pick', 'outcomes', 'size', 'range', 'confidence', 'resolves_by'];
  return page + '#' + JSON.stringify(KEYS.map((k) => claim[k] ?? null));
}

/** Records `now` for keys not seen before; returns the first-seen time. */
export function witness(seen: Seen, key: string, now: string): string {
  if (!seen[key]) seen[key] = now;
  return seen[key];
}
