import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countClaims, parseIssue } from '../scripts/add-source.ts';

const form = (link: string, kind: string, by = '_No response_') =>
  `### Link\n\n${link}\n\n### What is it?\n\n${kind}\n\n### Whose forecast (optional)\n\n${by}`;

test('reads the issue form', () => {
  assert.deepEqual(parseIssue(form('https://jo.substack.com/p/x', 'A post or page')), { url: 'https://jo.substack.com/p/x', kind: 'page' });
  assert.deepEqual(parseIssue(form('https://jo.example/feed.xml', 'A feed (every post in it is read)', ' Ian  B ')), { url: 'https://jo.example/feed.xml', kind: 'feed', by: 'Ian B' });
});

test('refuses what is not a plain https link', () => {
  for (const bad of ['http://jo.example/', 'javascript:alert(1)', 'not a url', 'https://u:p@jo.example/', '']) {
    assert.ok('error' in parseIssue(form(bad, 'A post or page')), bad);
  }
});

test('counts claims in a page or across a feed', () => {
  const block = '<pre><code class="language-claim">{&quot;claim&quot;: &quot;x&quot;, &quot;probability&quot;: 0.5, &quot;resolves_by&quot;: &quot;2027-01-01&quot;}</code></pre>';
  assert.equal(countClaims('page', `<p>a</p>${block}`), 1);
  assert.equal(countClaims('page', '<p>nothing</p>'), 0);
  const rss = `<rss><channel><item><link>https://a/1</link><content:encoded><![CDATA[${block}]]></content:encoded></item><item><link>https://a/2</link><description>plain</description></item></channel></rss>`;
  assert.equal(countClaims('feed', rss), 1);
});
