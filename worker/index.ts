// api.blyggi.com: add a forecast to Blyggi from any public page or feed, with
// no account. Two calls from the site:
//
//   POST /check {url}                 → what's there: the claims found, a title,
//                                       a guess at whose they are, a feed to follow
//   POST /add   {url, by?, follow?}   → reads the address again (never trusting
//                                       the browser), adds it to sources.json
//                                       with one commit, and says when it will
//                                       show up
//
// The commit is an ordinary push, so the site's own workflow runs the scan and
// redeploys within minutes; the scan dates the claim. The worker keeps
// nothing: its only write is that commit. Without it the site falls back to
// the GitHub issue form, so Blyggi still works if this goes away.
//
// Secrets: GITHUB_TOKEN, a fine-grained token with Contents read and write on
// the one repository. Vars: REPO ("owner/name"), BRANCH, ORIGINS (the sites
// allowed to call it, comma-separated), SITE (for links back).

import { addSources, checkUrl, cleanName, formatSources, inspect, type Addition, type Inspection } from '../src/submit.ts';

export interface Env {
  GITHUB_TOKEN: string;
  REPO: string;
  BRANCH?: string;
  ORIGINS?: string;
  SITE?: string;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const UA = 'Blyggi/0.2 (+https://blyggi.com)';
const MAX_BYTES = 3_000_000;

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors } });

/** Reads at most MAX_BYTES, so a huge page can't tie the worker up. */
async function read(url: string, fetcher: typeof fetch): Promise<{ body: string; type: string; final: string }> {
  const res = await fetcher(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html, application/rss+xml, application/atom+xml, application/xml;q=0.9, text/plain;q=0.8, */*;q=0.5' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(res.status === 404 ? "That page doesn't exist (404). Is it published yet?" : res.status === 403 || res.status === 401 ? "That page is private or blocks robots, so Blyggi can't read it." : `The site answered ${res.status}. Try again in a minute.`);
  const reader = res.body?.getReader();
  if (!reader) return { body: '', type: res.headers.get('content-type') ?? '', final: res.url || url };
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_BYTES) { await reader.cancel(); break; }
    chunks.push(value);
  }
  const all = new Uint8Array(Math.min(n, MAX_BYTES));
  let at = 0;
  for (const c of chunks) { all.set(c.subarray(0, all.length - at), at); at += c.byteLength; if (at >= all.length) break; }
  return { body: new TextDecoder().decode(all), type: res.headers.get('content-type') ?? '', final: res.url || url };
}

async function look(raw: unknown, fetcher: typeof fetch): Promise<Inspection | { error: string }> {
  const checked = checkUrl(raw);
  if ('error' in checked) return checked;
  let got;
  try { got = await read(checked.url, fetcher); } catch (e) {
    return { error: e instanceof Error && !/abort|timeout/i.test(e.name + e.message) ? e.message : "That site took too long to answer. Try again in a minute." };
  }
  const final = checkUrl(got.final);
  return inspect('url' in final ? final.url : checked.url, got.body, got.type);
}

const gh = (env: Env, path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch) => fetcher(`https://api.github.com/repos/${env.REPO}${path}`, {
  ...init,
  headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': UA, ...(init.headers ?? {}) },
});

const b64 = {
  decode: (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0))),
  encode: (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); },
};

/** One commit to sources.json; tries again once if someone else committed in between. */
async function commit(env: Env, additions: Addition[], today: string, fetcher: typeof fetch): Promise<{ added: Addition[]; already: Addition[] }> {
  const branch = env.BRANCH || 'main';
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await gh(env, `/contents/sources.json?ref=${encodeURIComponent(branch)}`, {}, fetcher);
    if (!cur.ok) throw new Error(`read sources.json: ${cur.status}`);
    const file = (await cur.json()) as { content: string; sha: string };
    const result = addSources(JSON.parse(b64.decode(file.content)), additions, today);
    if (!result.added.length) return result;
    const names = [...new Set(result.added.map((a) => new URL(a.url).hostname))].join(', ');
    const put = await gh(env, '/contents/sources.json', {
      method: 'PUT',
      body: JSON.stringify({
        message: `Add ${names} (via blyggi.com)`,
        content: b64.encode(formatSources(result.json)),
        sha: file.sha,
        branch,
        committer: { name: 'blyggi.com', email: '41898282+github-actions[bot]@users.noreply.github.com' },
      }),
    }, fetcher);
    if (put.ok) return result;
    if (put.status !== 409 && put.status !== 422) throw new Error(`write sources.json: ${put.status}`);
  }
  throw new Error('busy');
}

export async function handle(req: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = (env.ORIGINS ?? 'https://blyggi.com').split(',').map((s) => s.trim()).filter(Boolean);
  const cors: Record<string, string> = allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
    : { Vary: 'Origin' };
  const path = new URL(req.url).pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: allowed.includes(origin) ? 204 : 403, headers: cors });
  if (req.method === 'GET' && path === '/') return json({ ok: true, what: 'Blyggi: add a forecast from any public page. POST /check or /add with {"url": "…"}.' }, 200, cors);
  if (req.method !== 'POST' || (path !== '/check' && path !== '/add')) return json({ error: 'Not here.' }, 404, cors);
  if (!allowed.includes(origin)) return json({ error: 'Use the form on Blyggi.' }, 403, cors);

  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (env.LIMITER && !(await env.LIMITER.limit({ key: `${path}:${ip}` })).success) {
    return json({ error: "That's a lot of links in a minute. Give it a moment and try again." }, 429, cors);
  }
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return json({ error: 'Send JSON.' }, 400, cors); }

  const found = await look(body.url, fetcher);
  if ('error' in found) return json({ error: found.error }, 422, cors);
  if (path === '/check') return json(found, 200, cors);

  if (!found.claims.length) return json({ ...found, error: 'No forecast found there yet.' }, 422, cors);
  const by = cleanName(body.by) ?? found.by ?? undefined;
  const additions: Addition[] = [{ url: found.url, kind: found.kind, ...(by ? { by } : {}) }];
  if (body.follow === true && found.feed) {
    const feed = await look(found.feed, fetcher);
    if (!('error' in feed) && feed.kind === 'feed') additions.push({ url: feed.url, kind: 'feed', ...(by ? { by } : {}) });
  }
  try {
    const today = new Date().toISOString().slice(0, 10);
    const done = await commit(env, additions, today, fetcher);
    return json({ ok: true, found, added: done.added, already: done.already, by, minutes: done.added.length ? 4 : 0, site: env.SITE ?? 'https://blyggi.com' }, 200, cors);
  } catch (e) {
    console.error(e);
    return json({ error: "Blyggi couldn't save that just now. Try again in a minute." }, 503, cors);
  }
}

export default { fetch: (req: Request, env: Env) => handle(req, env) };
