// Topics for the explorer, without asking anyone to tag.
//
// The taxonomy is built from one rule, so it stays mutually exclusive and
// covers everything: a claim belongs to the domain of what will be observed
// to decide it, not to why the forecaster cares. "An AI proof of the Riemann
// hypothesis checks out" is decided by mathematicians checking a proof, so it
// is Science; "an open-weights model matches the best closed one" is decided
// by benchmarks of products, so it is Technology; "an AI bill passes" is
// decided by a legislature, so it is Politics. Each claim gets exactly one.
//
// Whose life the claim is about is a second, independent question (facet):
// the world at large, or the forecaster's own life or work (a haircut, a
// launch of their own product). Their own claims still get a domain.
//
// A model answers both, once per claim; the answer is kept in the ledger
// (domains.json on the ledger branch), keyed by the claim's words, so it is
// public, never recomputed, and the same claim reads the same way on every
// scan. With no API key, or before the model has seen a claim, keyword rules
// give a first pass.

export const DOMAINS = {
  'Politics & world affairs': 'Elections, laws, courts, government decisions, diplomacy, war and security.',
  'Economy & business': 'Macro data, markets and prices, companies, products selling, deals, jobs and wages.',
  'Technology': 'Products, systems and their capabilities and adoption, including AI models, software and protocols.',
  'Science': 'Research results, proofs, discoveries, space and natural phenomena.',
  'Health': 'Disease, medicine, treatments, public health, life expectancy.',
  'Environment & energy': 'Climate, weather, ecosystems, emissions and energy supply.',
  'Society & culture': 'Media, arts, entertainment, social trends, education, religion, everyday life.',
  'Sports & games': 'Games, matches, tournaments, athletes, competitive gaming.',
} as const;
export type Domain = keyof typeof DOMAINS;
export const DOMAIN_NAMES = Object.keys(DOMAINS) as Domain[];

export interface Sorted {
  domain: Domain;
  /** About the forecaster's own life or work, not the world at large. */
  own: boolean;
}
export type DomainLedger = Record<string, Sorted>;

const RULES: [Domain, RegExp][] = [
  ['Sports & games', /\b(bowl|league|cup|championship|cfp|nfl|nba|mlb|nhl|premier|cricket|football|soccer|rugby|tennis|olympics?|playoffs?|world series|grand prix|formula 1|f1|ashes|wimbledon|super bowl|ncaa|heisman|chess)\b/i],
  ['Politics & world affairs', /\b(elections?|president|prime minister|parliament|congress|senate|votes?|referendum|bill|legislation|supreme court|war|ceasefire|treaty|sanctions|invasion|nato)\b/i],
  ['Health', /\b(vaccines?|disease|polio|malaria|cancer|clinical trials?|fda|ema|life expectancy|pandemic|drugs?|measles|obesity|glp-1)\b/i],
  ['Environment & energy', /\b(renewables?|solar|wind power|emissions|co2|carbon|climate|temperatures?|electricity|coal|natural gas|nuclear power|batter(y|ies)|evs?|warming|hurricanes?|weather)\b/i],
  ['Science', /\b(proofs?|hypothesis|theorem|conjecture|physics|fusion|moon|mars|space|nasa|quantum|telescope|particle|genome|sun)\b/i],
  ['Economy & business', /\b(stocks?|market caps?|nasdaq|s&p|dow|bitcoin|btc|crypto|ipo|valuation|share price|bond yields?|inflation|cpi|gdp|recession|unemployment|wages?|earnings|interest rates?|fed|tariffs?|revenue|startups?|customers?|pricing|sells?[- ]out|box office)\b/i],
  ['Technology', /\b(ai|llms?|gpt[-\w]*|claude|gemini|open[- ]weights?|agi|models?|software|apps?|terminal|coding|protocol|blygs?|blygger)\b/i],
  ['Society & culture', /\b(movies?|films?|album|novel|books?|think-?pieces?|magazine|tv|netflix|oscars?|pets?|haircut)\b/i],
];
const OWN = /\b(I|I'm|I'll|my|we|our)\b/;

export function ruleSort(text: string): Sorted {
  const hit = RULES.find(([, re]) => re.test(text));
  return { domain: hit ? hit[0] : 'Society & culture', own: OWN.test(text) };
}

/** The ledger's key for a claim: its words, normalized. */
export const topicKey = (claim: string) => claim.trim().replace(/\s+/g, ' ').toLowerCase();

/** A model's answer, if it names a listed domain. */
export function clean(value: unknown): Sorted | null {
  if (!value || typeof value !== 'object') return null;
  const { domain, own } = value as Record<string, unknown>;
  if (typeof domain !== 'string' || !(domain in DOMAINS)) return null;
  return { domain: domain as Domain, own: own === true };
}

const PROMPT = `You sort forecasts for a public index of predictions.

For each forecast give:
- "domain": exactly one of the domains below. Choose by what will be observed to decide the forecast, not by why someone cares about it. An AI system proving a theorem is decided by checking the proof: Science. An AI model's benchmark score: Technology. An AI law passing: Politics & world affairs. A film's box office: Economy & business. Whether people adopt a habit or read think-pieces about it: Society & culture.
- "own": true only if the forecast is about the forecaster's own life, work or project (their haircut, their product launch); false if about the world at large.

Domains:
${Object.entries(DOMAINS).map(([d, what]) => `- ${d}: ${what}`).join('\n')}

Answer with JSON only: {"<number>": {"domain": "...", "own": false}, ...}, one entry per forecast, domain names spelled exactly.`;

/**
 * Sorts claims the ledger doesn't know yet, in batches, with Claude. Errors
 * leave those claims to the keyword rules this scan; they are tried again next
 * scan. Returns how many were added.
 */
export async function classify(claims: string[], ledger: DomainLedger, key: string, opts: { model?: string; fetch?: typeof fetch } = {}): Promise<number> {
  const todo: string[] = [];
  const seen = new Set<string>();
  for (const c of claims) if (!ledger[topicKey(c)] && !seen.has(topicKey(c))) { seen.add(topicKey(c)); todo.push(c); }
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
          max_tokens: 3000,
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
        const s = clean(json[String(n + 1)]);
        if (s) { ledger[topicKey(c)] = s; added++; }
      });
    } catch (e) {
      console.error(`topics: ${e instanceof Error ? e.message : e}`);
    }
  }
  return added;
}

export const sortedFor = (claim: string, ledger: DomainLedger): Sorted => ledger[topicKey(claim)] ?? ruleSort(claim);
