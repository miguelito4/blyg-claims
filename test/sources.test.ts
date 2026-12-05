import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocksIn, decode, parseFeed, readSources, seenKey, witness } from '../src/sources.ts';

const CLAIM = { claim: 'Georgia wins the CFP title', probability: 0.3, resolves_by: '2027-01-20' };
const json = JSON.stringify(CLAIM);
const escaped = json.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

test('a labeled code block in HTML', () => {
  const p = blocksIn(`<p>My pick.</p><pre><code class="language-claim">${escaped}</code></pre>`);
  assert.deepEqual(p.claims[0]?.value, CLAIM);
});

test('an unlabeled block is sniffed by its keys; a json one too', () => {
  for (const attrs of ['', ' class="language-json"']) {
    const p = blocksIn(`<div><pre><code${attrs}>${escaped}</code></pre><pre><code>{"outcome": true}</code></pre></div>`);
    assert.deepEqual(p.claims[0]?.value, CLAIM, attrs);
    assert.equal(p.resolutions[0]?.value.outcome, true);
  }
});

test('code that is not a claim is ignored', () => {
  const p = blocksIn('<pre><code class="language-js">const x = 1</code></pre><pre><code>{"a": 1}</code></pre>');
  assert.equal(p.claims.length, 0);
});

test('highlighted code (spans inside) still reads', () => {
  const p = blocksIn(`<pre><code class="language-claim"><span class="k">${escaped}</span></code></pre>`);
  assert.deepEqual(p.claims[0]?.value, CLAIM);
});

test('plain text and Markdown use fences', () => {
  const p = blocksIn('Some prose\n\n```claim\n' + json + '\n```\n');
  assert.deepEqual(p.claims[0]?.value, CLAIM);
});

test('RSS: content:encoded in CDATA, description escaped', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Jo &amp; Co</title><link>https://jo.example/</link>
    <item><title>Pick</title><link>https://jo.example/p/1</link><pubDate>Sat, 05 Dec 2026 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<pre><code class="language-claim">${escaped}</code></pre>]]></content:encoded></item>
    <item><title>Other</title><link>https://jo.example/p/2</link><description>&lt;pre&gt;&lt;code&gt;${escaped.replace(/&/g, '&amp;')}&lt;/code&gt;&lt;/pre&gt;</description></item>
    <item><title>No link</title></item>
  </channel></rss>`;
  const feed = parseFeed(rss);
  assert.equal(feed.title, 'Jo & Co');
  assert.equal(feed.site, 'https://jo.example/');
  assert.equal(feed.items.length, 2);
  assert.equal(feed.items[0].published, 'Sat, 05 Dec 2026 10:00:00 GMT');
  for (const item of feed.items) assert.deepEqual(blocksIn(item.html).claims[0]?.value, CLAIM, item.link);
});

test('Atom: alternate link, content', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Atomic</title><link rel="self" href="https://a.example/feed.xml"/><link href="https://a.example/"/>
    <entry><title>E</title><link rel="alternate" href="https://a.example/e/1"/><published>2026-12-05T00:00:00Z</published>
      <content type="html">&lt;pre&gt;&lt;code class="language-claim"&gt;${escaped.replace(/&/g, '&amp;')}&lt;/code&gt;&lt;/pre&gt;</content></entry></feed>`;
  const feed = parseFeed(atom);
  assert.equal(feed.site, 'https://a.example/');
  assert.equal(feed.items[0].link, 'https://a.example/e/1');
  assert.deepEqual(blocksIn(feed.items[0].html).claims[0]?.value, CLAIM);
});

test('sources.json: bad entries dropped', () => {
  const s = readSources({ sources: [
    { url: 'https://jo.example/feed.xml', kind: 'feed' },
    { url: 'https://news.example/a', kind: 'page', by: ' A Pundit ', issue: 4 },
    { url: 'javascript:alert(1)', kind: 'page' },
    { url: 'https://x.example/', kind: 'other' },
    'nope',
  ] });
  assert.deepEqual(s, [
    { url: 'https://jo.example/feed.xml', kind: 'feed' },
    { url: 'https://news.example/a', kind: 'page', by: 'A Pundit', issue: 4 },
  ]);
  assert.deepEqual(readSources(null), []);
});

test('the ledger keeps the first sighting; an edited claim is a new one', () => {
  const seen = {};
  const k = seenKey('https://jo.example/p/1', CLAIM);
  assert.equal(witness(seen, k, '2026-12-05T00:00:00Z'), '2026-12-05T00:00:00Z');
  assert.equal(witness(seen, k, '2026-12-06T00:00:00Z'), '2026-12-05T00:00:00Z');
  assert.notEqual(seenKey('https://jo.example/p/1', { ...CLAIM, probability: 0.9 }), k);
  assert.equal(seenKey('https://jo.example/p/1', { ...CLAIM, tags: ['x'] }), k);
});

test('decode', () => {
  assert.equal(decode('&lt;a&gt; &amp;amp; &#x1F600; &#39;'), "<a> &amp; 😀 '");
});
