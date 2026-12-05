import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSources, checkUrl, cleanName, formatSources, inspect } from '../src/submit.ts';
import { handle, type Env } from '../worker/index.ts';

const CLAIM = { claim: 'Georgia wins the 2026 CFP title', probability: 0.3, resolves_by: '2027-01-20' };
const block = `<pre><code class="language-claim">${JSON.stringify(CLAIM).replace(/"/g, '&quot;')}</code></pre>`;
const PAGE = `<html><head><title>My CFP pick | Jo's Substack</title><meta property="og:site_name" content="Jo's Substack"><meta name="author" content="Jo Example">
<link rel="alternate" type="application/rss+xml" href="/feed"></head><body><p>Here's my pick.</p>${block}</body></html>`;
const FEED = `<?xml version="1.0"?><rss><channel><title>Jo's Substack</title><link>https://jo.substack.com/</link>
<item><title>Pick</title><link>https://jo.substack.com/p/cfp</link><content:encoded><![CDATA[${block}]]></content:encoded></item></channel></rss>`;

test('checkUrl: public https only, forgiving about how it is pasted', () => {
  assert.deepEqual(checkUrl('jo.substack.com/p/cfp'), { url: 'https://jo.substack.com/p/cfp' });
  assert.deepEqual(checkUrl(' http://jo.substack.com/p/cfp#top '), { url: 'https://jo.substack.com/p/cfp' });
  for (const bad of ['', 'ftp://x.example/', 'https://u:p@x.example/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://printer.local/', 'https://x.example:8443/', 'https://intranet/', 'javascript:alert(1)', 42]) {
    assert.ok('error' in checkUrl(bad), String(bad));
  }
});

test('inspect a page: claims, title, author, the feed it advertises', () => {
  const r = inspect('https://jo.substack.com/p/cfp', PAGE, 'text/html');
  assert.equal(r.kind, 'page');
  assert.equal(r.by, 'Jo Example');
  assert.equal(r.title, "My CFP pick | Jo's Substack");
  assert.equal(r.feed, 'https://jo.substack.com/feed');
  assert.deepEqual(r.claims, [{ claim: CLAIM.claim, sure: '30%', by: '2027-01-20', shape: 'binary', page: 'https://jo.substack.com/p/cfp' }]);
  assert.equal(inspect('https://x.example/', '<html><title>Nothing</title><p>none</p></html>').claims.length, 0);
  assert.equal(inspect('https://x.example/a', '<html><p>hi</p></html>').by, 'x.example');
});

test('inspect a feed', () => {
  const r = inspect('https://jo.substack.com/feed', FEED, 'application/rss+xml');
  assert.equal(r.kind, 'feed');
  assert.equal(r.by, "Jo's Substack");
  assert.equal(r.claims[0].page, 'https://jo.substack.com/p/cfp');
});

test('addSources skips what is listed (trailing slash or not) and stamps the rest', () => {
  const file = { directory: 'https://blygger.com/blygs.json', sources: [{ url: 'https://jo.example/feed/', kind: 'feed' }] };
  const r = addSources(file, [{ url: 'https://jo.example/feed', kind: 'feed' }, { url: 'https://jo.example/p/1', kind: 'page', by: 'Jo' }], '2026-12-05');
  assert.deepEqual(r.already.map((a) => a.url), ['https://jo.example/feed']);
  assert.deepEqual(r.json.sources[1], { url: 'https://jo.example/p/1', kind: 'page', by: 'Jo', added: '2026-12-05', via: 'blyggi.com' });
  assert.equal(file.sources.length, 1, 'input untouched');
  assert.match(formatSources(r.json), /\n    \{ "url": "https:\/\/jo.example\/p\/1", "kind": "page", "by": "Jo", "added": "2026-12-05", "via": "blyggi.com" \}\n/);
});

test('cleanName', () => {
  assert.equal(cleanName('  Jo   <b>Example</b> '), 'Jo bExample/b');
  assert.equal(cleanName('   '), undefined);
  assert.equal(cleanName(3), undefined);
});

// ---- the worker, with the web and GitHub faked ----

const env: Env = { GITHUB_TOKEN: 't', REPO: 'me/blyg', ORIGINS: 'https://blyggi.com' };
const post = (path: string, body: unknown, origin = 'https://blyggi.com') =>
  new Request(`https://api.blyggi.com${path}`, { method: 'POST', headers: { Origin: origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });

function web(repo = { directory: null as unknown, sources: [] as unknown[] }) {
  const state = { file: JSON.stringify(repo), sha: 'a', puts: 0, putBodies: [] as Record<string, unknown>[] };
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith('https://api.github.com/repos/me/blyg/contents/sources.json')) {
      if ((init.method ?? 'GET') === 'GET') return Response.json({ content: Buffer.from(state.file).toString('base64'), sha: state.sha });
      const body = JSON.parse(String(init.body));
      state.puts++; state.putBodies.push(body);
      if (body.sha !== state.sha) return new Response('conflict', { status: 409 });
      state.file = Buffer.from(body.content, 'base64').toString('utf8'); state.sha = 'b';
      return Response.json({});
    }
    if (url === 'https://jo.substack.com/p/cfp') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (url === 'https://jo.substack.com/feed') return new Response(FEED, { headers: { 'content-type': 'application/rss+xml' } });
    if (url === 'https://jo.substack.com/empty') return new Response('<html><p>nothing</p></html>', { headers: { 'content-type': 'text/html' } });
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { f, state };
}

test('worker: check shows what is there and writes nothing', async () => {
  const { f, state } = web();
  const res = await handle(post('/check', { url: 'jo.substack.com/p/cfp' }), env, f);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://blyggi.com');
  const j = await res.json() as { claims: unknown[]; by: string };
  assert.equal(j.claims.length, 1);
  assert.equal(j.by, 'Jo Example');
  assert.equal(state.puts, 0);
});

test('worker: add commits the page (and the feed when asked), once', async () => {
  const { f, state } = web();
  const res = await handle(post('/add', { url: 'https://jo.substack.com/p/cfp', by: 'Jo', follow: true }), env, f);
  assert.equal(res.status, 200);
  const j = await res.json() as { added: { url: string }[] };
  assert.deepEqual(j.added.map((a) => a.url), ['https://jo.substack.com/p/cfp', 'https://jo.substack.com/feed']);
  const saved = JSON.parse(state.file);
  assert.equal(saved.sources.length, 2);
  assert.equal(saved.sources[0].by, 'Jo');
  assert.match(String(state.putBodies[0].message), /via blyggi\.com/);
  const again = await (await handle(post('/add', { url: 'https://jo.substack.com/p/cfp' }), env, f)).json() as { added: unknown[]; already: unknown[] };
  assert.equal(again.added.length, 0);
  assert.equal(again.already.length, 1);
  assert.equal(state.puts, 1, 'nothing new, no second commit');
});

test('worker: a page with no forecast is refused, kindly', async () => {
  const { f, state } = web();
  const res = await handle(post('/add', { url: 'https://jo.substack.com/empty' }), env, f);
  assert.equal(res.status, 422);
  assert.match((await res.json() as { error: string }).error, /No forecast/);
  assert.equal(state.puts, 0);
});

test('worker: a missing page, a bad address, another site, a busy limiter', async () => {
  const { f } = web();
  assert.match((await (await handle(post('/check', { url: 'https://jo.substack.com/gone' }), env, f)).json() as { error: string }).error, /404/);
  assert.equal((await handle(post('/check', { url: 'https://127.0.0.1/' }), env, f)).status, 422);
  assert.equal((await handle(post('/check', { url: 'https://jo.substack.com/p/cfp' }, 'https://evil.example'), env, f)).status, 403);
  const limited = { ...env, LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await handle(post('/check', { url: 'https://jo.substack.com/p/cfp' }), limited, f)).status, 429);
  const pre = await handle(new Request('https://api.blyggi.com/add', { method: 'OPTIONS', headers: { Origin: 'https://blyggi.com' } }), env, f);
  assert.equal(pre.status, 204);
});

test('worker: someone else committed in between: it reads again and retries', async () => {
  const { f, state } = web();
  let first = true;
  const racy = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input).includes('/contents/') && init.method === 'PUT' && first) { first = false; state.sha = 'z'; }
    return f(input, init);
  }) as typeof fetch;
  const res = await handle(post('/add', { url: 'https://jo.substack.com/p/cfp' }), env, racy);
  assert.equal(res.status, 200);
  assert.equal(state.puts, 2);
  assert.equal(JSON.parse(state.file).sources.length, 1);
});

test('a blyg item page: follow the whole blyg', () => {
  const html = `<html><head><title>Hackathon week</title><meta property="og:site_name" content="Mike Casey's Blyg">
    <link rel="alternate" type="application/rss+xml" href="https://caseyjr.org/blyg/feed.xml">
    <link rel="alternate" type="application/json" href="https://caseyjr.org/blyg/items/08sexhmqfwe8w9tk7n47gndcdf.json"></head><body>${block}</body></html>`;
  const r = inspect('https://caseyjr.org/blyg/t/08sexhmqfwe8w9tk7n47gndcdf/', html);
  assert.equal(r.kind, 'blyg');
  assert.equal(r.url, 'https://caseyjr.org/blyg/');
  assert.equal(r.by, "Mike Casey's Blyg");
  assert.equal(r.claims.length, 1);
  assert.equal(r.feed, null);
});

test('a platform name is not a person: a gist is its owner, Substack is not an author', () => {
  const gist = `<html><head><meta property="og:site_name" content="Gist"><title>sec-championship.md</title></head><body>${block}</body></html>`;
  assert.equal(inspect('https://gist.github.com/miguelito4/fe3612dc1e127411bc83fc476f7e058c', gist).by, 'miguelito4');
  const sub = `<html><head><meta property="og:site_name" content="Substack"></head><body>${block}</body></html>`;
  assert.equal(inspect('https://jo.substack.com/p/x', sub).by, 'jo.substack.com');
});
