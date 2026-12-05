import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, clean, DOMAIN_NAMES, ruleSort, sortedFor, topicKey, type DomainLedger } from '../src/topics.ts';

test('ten domains, one per claim', () => {
  assert.equal(DOMAIN_NAMES.length, 10);
  assert.deepEqual(ruleSort('Georgia wins the CFP title'), { domain: 'Sports & games', own: false });
  assert.deepEqual(ruleSort('I get a haircut by next Friday'), { domain: 'Society & culture', own: true });
  assert.equal(ruleSort('Something nobody has a rule for').domain, 'Society & culture');
  assert.equal(ruleSort('Nvidia ships a new chip').domain, 'Technology & AI');
  assert.equal(ruleSort('Coral reefs recover').domain, 'Climate, energy & nature');
});

test('only a listed domain survives', () => {
  assert.deepEqual(clean({ domain: 'Science & math', own: true }), { domain: 'Science & math', own: true });
  assert.deepEqual(clean({ domain: 'Science & math', own: 'yes' }), { domain: 'Science & math', own: false });
  assert.equal(clean({ domain: 'AI' }), null);
  assert.equal(clean('Science'), null);
});

const answer = (text: string) => (async () => new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 })) as typeof fetch;

test('classify sorts only what the ledger lacks, once per wording, and keeps it', async () => {
  const ledger: DomainLedger = { [topicKey('Known claim')]: { domain: 'Science & math', own: false } };
  let asked = '';
  const f = (async (url: string, init: RequestInit) => {
    asked = JSON.parse(String(init.body)).messages[0].content;
    return answer('{"1": {"domain": "Society & culture", "own": false}, "2": {"domain": "Made up"}}')(url, init);
  }) as typeof fetch;
  const n = await classify(['Known claim', 'Bond makes $1b', 'Odd one', 'bond  makes $1B'], ledger, 'k', { fetch: f });
  assert.equal(n, 1);
  assert.equal(asked, '1. Bond makes $1b\n2. Odd one');
  assert.deepEqual(sortedFor('Bond makes $1b', ledger), { domain: 'Society & culture', own: false });
  assert.equal(ledger[topicKey('Odd one')], undefined);
});

test('a failed call leaves the rules in place', async () => {
  const ledger: DomainLedger = {};
  const err = console.error; console.error = () => {};
  try { assert.equal(await classify(['Georgia wins the CFP'], ledger, 'k', { fetch: (async () => new Response('no', { status: 500 })) as typeof fetch }), 0); } finally { console.error = err; }
  assert.equal(sortedFor('Georgia wins the CFP', ledger).domain, 'Sports & games');
});
