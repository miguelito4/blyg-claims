// Adds a source to sources.json from an "Add a claim or a feed" issue
// (.github/ISSUE_TEMPLATE/add-claim.yml). Run by .github/workflows/submit.yml
// with the issue's body and number in the environment, never on a shell line.
// It checks the link actually carries a claim block before adding it, and
// writes the reply for the issue to the file named by REPLY.
//
//   ISSUE_BODY=… ISSUE_NUMBER=… REPLY=reply.md node scripts/add-source.ts

import { readFile, writeFile } from 'node:fs/promises';
import { blocksIn, parseFeed, readSources, type Source } from '../src/sources.ts';
import { formatSources } from '../src/submit.ts';

/** The form's answers, from the issue body GitHub renders for an issue form. */
export function parseIssue(body: string): { url: string; kind: 'feed' | 'page'; by?: string } | { error: string } {
  const field = (label: string) => {
    const m = new RegExp(`###\\s*${label}[^\\n]*\\n+([\\s\\S]*?)(?=\\n###|$)`).exec(body);
    const v = m?.[1].trim() ?? '';
    return v === '_No response_' ? '' : v;
  };
  const raw = field('Link').split(/\s+/)[0] ?? '';
  let url: URL;
  try { url = new URL(raw); } catch { return { error: 'That link is not a web address.' }; }
  if (url.protocol !== 'https:') return { error: 'The link needs to start with https://.' };
  if (url.username || url.password) return { error: 'The link should not carry a username or password.' };
  const kind = /feed/i.test(field('What is it\\?')) ? 'feed' : 'page';
  const by = field('Whose forecast').replace(/\s+/g, ' ').slice(0, 80);
  return { url: url.href, kind, ...(by ? { by } : {}) };
}

/** How many claim blocks the content carries (for a feed, across its posts). */
export function countClaims(kind: 'feed' | 'page', body: string): number {
  if (kind === 'page') return blocksIn(body).claims.length ? 1 : 0;
  return parseFeed(body).items.filter((i) => blocksIn(i.html).claims.length).length;
}

async function main() {
  const reply = process.env.REPLY ?? 'reply.md';
  const say = (text: string) => writeFile(reply, text + '\n');
  const asked = parseIssue(process.env.ISSUE_BODY ?? '');
  if ('error' in asked) return say(`Couldn't add this: ${asked.error} Edit the issue to try again.`);
  const file = JSON.parse(await readFile('sources.json', 'utf8')) as { sources: Source[] };
  const existing = readSources(file);
  if (existing.some((s) => s.url === asked.url)) return say(`Already listed: ${asked.url}`);
  let body: string;
  try {
    const res = await fetch(asked.url, { headers: { 'User-Agent': 'Blyggi/0.1 (+https://blyggi.com)' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = (await res.text()).slice(0, 5_000_000);
  } catch (e) {
    return say(`Couldn't read ${asked.url} (${e instanceof Error ? e.message : e}). Is it public?`);
  }
  const n = countClaims(asked.kind, body);
  if (!n) return say(`No claim block found at ${asked.url}. Paste the block from blyggi.com/new into the post as a code block, then edit this issue.`);
  const number = Number(process.env.ISSUE_NUMBER);
  file.sources = [...(file.sources ?? []), { ...asked, added: new Date().toISOString().slice(0, 10), ...(Number.isFinite(number) ? { issue: number } : {}) }];
  await writeFile('sources.json', formatSources(file));
  await writeFile('.added', '1');
  await say(`Added ${asked.url} (${asked.kind === 'feed' ? `${n} post${n === 1 ? '' : 's'} with claims so far` : 'claim found'}). It shows up on blyggi.com/explore after the next scan, dated from when the scan first sees it.`);
}

if (process.argv[1]?.endsWith('add-source.ts')) main().catch(async (e) => {
  console.error(e);
  await writeFile(process.env.REPLY ?? 'reply.md', 'Something went wrong adding this; Mike will take a look.\n');
});
