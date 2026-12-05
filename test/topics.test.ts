import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, clean, DOMAIN_NAMES, ruleSort, sortedFor, topicKey, type DomainLedger } from '../src/topics.ts';

test('ten domains; rules give one to three, the first match first', () => {
  assert.equal(DOMAIN_NAMES.length, 10);
  assert.ok(DOMAIN_NAMES.includes('Technology'));
  assert.deepEqual(ruleSort('Georgia wins the CFP title'), { domains: ['Sports & games'], own: false });
  assert.deepEqual(ruleSort('I get a haircut by next Friday'), { domains: ['Society & culture'], own: true });
  assert.deepEqual(ruleSort('Something nobody has a rule for').domains, ['Society & culture']);
  assert.deepEqual(ruleSort('Congress passes a bill on gene-editing drugs and AI').domains, ['Politics & geopolitics', 'Health & life sciences', 'Technology']);
  assert.ok(ruleSort('war tariffs drugs wheat oil steel AI proof film').domains.length === 3);
});

test('a model answer keeps listed domains only, at most three, in its order', () => {
  assert.deepEqual(clean({ domains: ['Politics & geopolitics', 'Technology', 'Made up', 'Technology', 'Health & life sciences', 'Science & math'], own: true }),
    { domains: ['Politics & geopolitics', 'Technology', 'Health & life sciences'], own: true });
  assert.deepEqual(clean({ domains: ['Science & math'], own: 'yes' }), { domains: ['Science & math'], own: false });
  assert.equal(clean({ domains: ['Technology & AI'] }), null);
  assert.equal(clean({ domain: 'Technology' }), null);
});

const answer = (text: string) => (async () => new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 })) as typeof fetch;

test('classify sorts only what the ledger lacks, once per wording, and keeps it', async () => {
  const ledger: DomainLedger = { [topicKey('Known claim')]: { domains: ['Science & math'], own: false } };
  let asked = '';
  const f = (async (url: string, init: RequestInit) => {
    asked = JSON.parse(String(init.body)).messages[0].content;
    return answer('{"1": {"domains": ["Society & culture"], "own": false}, "2": {"domains": ["Made up"]}}')(url, init);
  }) as typeof fetch;
  const n = await classify(['Known claim', 'Bond makes $1b', 'Odd one', 'bond  makes $1B'], ledger, 'k', { fetch: f });
  assert.equal(n, 1);
  assert.equal(asked, '1. Bond makes $1b\n2. Odd one');
  assert.deepEqual(sortedFor('Bond makes $1b', ledger), { domains: ['Society & culture'], own: false });
  assert.equal(ledger[topicKey('Odd one')], undefined);
});

test('a failed call leaves the rules in place', async () => {
  const ledger: DomainLedger = {};
  const err = console.error; console.error = () => {};
  try { assert.equal(await classify(['Georgia wins the CFP'], ledger, 'k', { fetch: (async () => new Response('no', { status: 500 })) as typeof fetch }), 0); } finally { console.error = err; }
  assert.deepEqual(sortedFor('Georgia wins the CFP', ledger).domains, ['Sports & games']);
});
