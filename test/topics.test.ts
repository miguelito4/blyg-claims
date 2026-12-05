import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, clean, ruleTopics, topicKey, topicsFor, type TopicLedger } from '../src/topics.ts';

test('keyword rules: a first pass, at most two, Personal when nothing fits', () => {
  assert.deepEqual(ruleTopics('Georgia wins the CFP title'), ['Sports']);
  assert.deepEqual(ruleTopics('The next Bond movie makes over $1b at the box office'), ['Culture & media']);
  assert.deepEqual(ruleTopics('I get a haircut by next Friday'), ['Personal']);
  assert.ok(ruleTopics('AI coding brings normies to the terminal, says a hackathon blyg').length <= 2);
});

test('only listed topics survive, at most two', () => {
  assert.deepEqual(clean(['Sports', 'Made up', 'Sports', 'Health', 'Economy']), ['Sports', 'Health']);
  assert.equal(clean(['Nope']), null);
  assert.equal(clean('Sports'), null);
});

const reply = (text: string) => (async () => new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 })) as typeof fetch;

test('classify sorts only what the ledger lacks, and keeps it', async () => {
  const ledger: TopicLedger = { [topicKey('Known claim')]: ['Economy'] };
  let asked = '';
  const f = (async (_url: string, init: RequestInit) => {
    asked = JSON.parse(String(init.body)).messages[0].content;
    return reply('Sure: {"1": ["Culture & media"], "2": ["Bogus"]}')(_url, init);
  }) as typeof fetch;
  const n = await classify(['Known claim', 'Bond makes $1b', 'Odd one', 'Bond makes $1b'], ledger, 'k', { fetch: f });
  assert.equal(n, 1);
  assert.equal(asked, '1. Bond makes $1b\n2. Odd one');
  assert.deepEqual(topicsFor('bond  makes $1B', ledger), ['Culture & media']);
  assert.deepEqual(topicsFor('Odd one', ledger), ['Personal']);
});

test('a failed call leaves the rules in place', async () => {
  const ledger: TopicLedger = {};
  const f = (async () => new Response('no', { status: 500 })) as typeof fetch;
  const err = console.error; console.error = () => {};
  try { assert.equal(await classify(['Georgia wins the CFP'], ledger, 'k', { fetch: f }), 0); } finally { console.error = err; }
  assert.deepEqual(topicsFor('Georgia wins the CFP', ledger), ['Sports']);
});
