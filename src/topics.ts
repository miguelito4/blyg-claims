// Topics for the explorer, without asking anyone to tag. A model sorts each
// claim into one or two topics from a fixed list, once: the answer is kept in
// the ledger (topics.json on the ledger branch), keyed by the claim's words,
// so it is public, never recomputed, and the same claim reads the same way on
// every scan. With no API key, or for a claim the model hasn't sorted yet, the
// keyword rules give a first pass.

export const TOPICS = [
  'Sports',
  'AI & tech',
  'Markets & finance',
  'Economy',
  'Business',
  'Politics & policy',
  'World & conflict',
  'Science & space',
  'Health',
  'Climate & energy',
  'Culture & media',
  'Personal',
  'Blygger',
] as const;
export type Topic = (typeof TOPICS)[number];

const RULES: [Topic, RegExp][] = [
  ['Sports', /\b(bowl|league|cup|championship|cfp|nfl|nba|mlb|nhl|premier|cricket|football|soccer|rugby|tennis|olympics?|playoffs?|world series|grand prix|formula 1|f1|ashes|wimbledon|super bowl|ncaa|heisman)\b/i],
  ['AI & tech', /\b(ai|a\.i\.|llms?|gpt[-\w]*|claude|gemini|open[- ]weights?|agi|lmarena|machine learning|neural|frontier models?|language models?|software|apps?|terminal|coding)\b/i],
  ['Markets & finance', /\b(stocks?|market caps?|nasdaq|s&p|dow|bitcoin|btc|ether(eum)?|crypto|ipo|valuation|share price|bond yields?|treasur(y|ies)|oil price)\b/i],
  ['Economy', /\b(inflation|cpi|gdp|recession|unemployment|wages?|earnings|jobs|poverty|interest rates?|fed|central bank|tariffs?|trade deficit|productivity)\b/i],
  ['Business', /\b(revenue|startups?|founders?|customers?|subscriptions?|pricing|sells?[- ]out|launch(es)?|ships?)\b/i],
  ['Science & space', /\b(proofs?|hypothesis|theorem|conjecture|physics|fusion|moon|mars|space|nasa|spacex|quantum|telescope|particle|genome|sun)\b/i],
  ['Health', /\b(vaccines?|disease|polio|malaria|cancer|clinical trials?|fda|ema|who|life expectancy|pandemic|drugs?|health|measles|obesity|glp-1)\b/i],
  ['Climate & energy', /\b(renewables?|solar|wind power|emissions|co2|carbon|climate|temperatures?|electricity|coal|natural gas|nuclear power|batter(y|ies)|evs?|warming)\b/i],
  ['Politics & policy', /\b(elections?|president|prime minister|parliament|congress|senate|votes?|referendum|bill|legislation|supreme court)\b/i],
  ['World & conflict', /\b(war|ceasefire|treaty|sanctions|invasion|nato|un security council)\b/i],
  ['Culture & media', /\b(movies?|films?|box office|bond|album|novel|books?|think-?pieces?|atlantic|magazine|tv|netflix|oscars?|grammys?)\b/i],
  ['Blygger', /\b(blygs?|blygger|hackathon|protocol institute|dormouse)\b/i],
];

export function ruleTopics(text: string): Topic[] {
  const t = RULES.filter(([, re]) => re.test(text)).map(([name]) => name).slice(0, 2);
  return t.length ? t : ['Personal'];
}

/** The ledger's key for a claim: its words, normalized. */
export const topicKey = (claim: string) => claim.trim().replace(/\s+/g, ' ').toLowerCase();

export type TopicLedger = Record<string, Topic[]>;

/** Keeps only topics from the list, at most two; null if none survive. */
export function clean(value: unknown): Topic[] | null {
  if (!Array.isArray(value)) return null;
  const t = [...new Set(value.filter((v): v is Topic => (TOPICS as readonly string[]).includes(v as string)))].slice(0, 2);
  return t.length ? t : null;
}

const PROMPT = `You sort forecasts into topics for a public index of predictions.
Topics: ${TOPICS.join(' | ')}.
"Personal" is for forecasts about the forecaster's own life or work (a haircut, a side project) that fit nothing else.
"Blygger" is for forecasts about the Blygger writing protocol and its community.
Give each forecast one topic, or two when it plainly belongs to both. Use only the topic names above, spelled exactly.
Answer with JSON only: {"<number>": ["Topic", ...], ...}, one entry per forecast.`;

/**
 * Sorts claims the ledger doesn't know yet, in batches, with Claude. Errors
 * leave those claims to the keyword rules this scan; they are tried again next
 * scan. Returns how many were added.
 */
export async function classify(claims: string[], ledger: TopicLedger, key: string, opts: { model?: string; fetch?: typeof fetch } = {}): Promise<number> {
  const todo = [...new Set(claims.filter((c) => !ledger[topicKey(c)]))];
  const f = opts.fetch ?? fetch;
  let added = 0;
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40);
    try {
      const res = await f('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: opts.model ?? 'claude-haiku-5-5',
          max_tokens: 2000,
          system: PROMPT,
          messages: [{ role: 'user', content: batch.map((c, n) => `${n + 1}. ${c.slice(0, 500)}`).join('\n') }],
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { content?: { type: string; text?: string }[] };
      const text = body.content?.find((b) => b.type === 'text')?.text ?? '';
      const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>;
      batch.forEach((c, n) => {
        const t = clean(json[String(n + 1)]);
        if (t) { ledger[topicKey(c)] = t; added++; }
      });
    } catch (e) {
      console.error(`topics: ${e instanceof Error ? e.message : e}`);
    }
  }
  return added;
}

export const topicsFor = (claim: string, ledger: TopicLedger): Topic[] => ledger[topicKey(claim)] ?? ruleTopics(claim);
