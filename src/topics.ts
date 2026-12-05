// Topics for the explorer, without asking anyone to tag.
//
// Domains are the systems of the world a reader browses by (energy, food,
// health, technology …), plus the arenas outside the economy (politics,
// culture, sport, pure science). The domains don't overlap; a claim carries
// one to three of them, because a claim can sit across systems (gene-editing
// policy is Politics, Technology and Health). The first is its main domain,
// found by tests taken in a fixed order, the first that applies winning:
//   1. A competition's outcome: Sports & games.
//   2. Decided by an election, legislature, court, war or diplomacy:
//      Politics & geopolitics. (A sector regulator approving something stays
//      with its system: a drug approval is Health & life sciences.)
//   3. An economy-wide or financial-system figure (GDP, inflation, rates,
//      indices, currencies, crypto, banks): Economy & finance.
//   4. The state of one system, including any company in it (its revenue,
//      its CEO, its product): that system. Nvidia's CEO and CoreWeave's
//      revenue are Technology.
//   5. A research result outside those systems (proofs, physics, astronomy,
//      space exploration): Science & math.
//   6. Everything else (people's behavior, media, the arts, everyday life):
//      Society & culture.
//
// Whose life the claim is about is a second, independent facet: the world at
// large, or the forecaster's own life or work. Own claims still get a domain.
//
// A model answers both, once per claim; the answer is kept in the ledger
// (domains.json on the ledger branch), keyed by the claim's words, so it is
// public, never recomputed, and the same claim reads the same way on every
// scan. With no API key, or before the model has seen a claim, keyword rules
// give a first pass.

/** Bumped when the domains change, so every claim is sorted again. */
export const TAXONOMY = 3;

export const DOMAINS = {
  'Politics & geopolitics': 'Elections, legislatures, courts, governments, diplomacy, war and security.',
  'Economy & finance': 'Economy-wide figures and the financial system: GDP, inflation, jobs data, interest rates, stock indices, currencies, crypto, banks.',
  'Technology': 'Compute, software, AI, connectivity, consumer electronics, protocols, and the companies that make them.',
  'Climate, energy & nature': 'Energy supply and power, emissions, climate and weather, oceans, ecosystems and biodiversity, and the companies in them.',
  'Food & agriculture': 'Farming, crops, livestock, food prices and supply, and the companies in them.',
  'Health & life sciences': 'Disease, medicine, drugs and their approval, biotech, public health, and the companies in them.',
  'Industry & infrastructure': 'Manufacturing, materials, mining, construction, transport, shipping and aviation, and the companies in them.',
  'Science & math': 'Research results, proofs, physics, astronomy and space exploration.',
  'Society & culture': 'Media, film, books, the arts, social trends, education, religion, everyday life, and the companies in them.',
  'Sports & games': 'Matches, tournaments, leagues, athletes, competitive gaming.',
} as const;
export type Domain = keyof typeof DOMAINS;
export const DOMAIN_NAMES = Object.keys(DOMAINS) as Domain[];

export interface Sorted {
  /** One to three, the main domain first. */
  domains: Domain[];
  /** About the forecaster's own life or work, not the world at large. */
  own: boolean;
}
export type DomainLedger = Record<string, Sorted>;

const RULES: [Domain, RegExp][] = [
  ['Sports & games', /\b(bowl|league|cup|championship|cfp|nfl|nba|mlb|nhl|premier|cricket|football|soccer|rugby|tennis|olympics?|playoffs?|world series|grand prix|formula 1|f1|ashes|wimbledon|super bowl|ncaa|heisman|chess)\b/i],
  ['Politics & geopolitics', /\b(elections?|president|prime minister|parliament|congress|senate|votes?|referendum|bill|legislation|supreme court|war|ceasefire|treaty|sanctions|invasion|nato)\b/i],
  ['Economy & finance', /\b(market caps?|nasdaq|s&p|dow|bitcoin|btc|crypto|bond yields?|inflation|cpi|gdp|recession|unemployment|wages?|earnings|interest rates?|fed|central bank|tariffs?|currenc(y|ies)|dollar)\b/i],
  ['Health & life sciences', /\b(vaccines?|disease|polio|malaria|cancer|clinical trials?|fda|ema|life expectancy|pandemic|drugs?|measles|obesity|glp-1|biotech)\b/i],
  ['Food & agriculture', /\b(crops?|wheat|corn|maize|rice|soy|harvest|farm(s|ing)?|livestock|cattle|food prices?|fertili[sz]er)\b/i],
  ['Climate, energy & nature', /\b(renewables?|solar|wind power|emissions|co2|carbon|climate|temperatures?|electricity|coal|natural gas|oil|nuclear power|batter(y|ies)|warming|hurricanes?|weather|oceans?|species|biodiversity|coral|forests?)\b/i],
  ['Industry & infrastructure', /\b(steel|cement|mining|lithium|copper|factor(y|ies)|manufacturing|railways?|ports?|shipping|airlines?|aviation|bridges?|highways?|evs?|cars?)\b/i],
  ['Technology', /\b(ai|llms?|gpt[-\w]*|claude|gemini|open[- ]weights?|agi|models?|software|apps?|terminal|coding|protocol|blygs?|blygger|nvidia|chips?|semiconductors?|data cent(er|re)s?)\b/i],
  ['Science & math', /\b(proofs?|hypothesis|theorem|conjecture|physics|fusion|moon|mars|space|nasa|quantum|telescope|particle|genome|sun)\b/i],
  ['Society & culture', /\b(movies?|films?|box office|album|novel|books?|think-?pieces?|magazine|tv|netflix|oscars?|pets?|haircut)\b/i],
];
const OWN = /\b(I|I'm|I'll|my|we|our)\b/;

export function ruleSort(text: string): Sorted {
  const hits = RULES.filter(([, re]) => re.test(text)).map(([d]) => d).slice(0, 3);
  return { domains: hits.length ? hits : ['Society & culture'], own: OWN.test(text) };
}

/** The ledger's key for a claim: its words, normalized. */
export const topicKey = (claim: string) => claim.trim().replace(/\s+/g, ' ').toLowerCase();

/** A model's answer, if it names a listed domain. */
export function clean(value: unknown): Sorted | null {
  if (!value || typeof value !== 'object') return null;
  const { domains, own } = value as Record<string, unknown>;
  if (!Array.isArray(domains)) return null;
  const listed = [...new Set(domains.filter((d): d is Domain => typeof d === 'string' && d in DOMAINS))].slice(0, 3);
  return listed.length ? { domains: listed, own: own === true } : null;
}

const PROMPT = `You sort forecasts for a public index of predictions.

For each forecast give:
- "domains": one to three of the domains below, the main one first. Add a second or third only when the forecast genuinely turns on that system too (gene-editing policy: Politics & geopolitics, Health & life sciences, Technology). Most forecasts have one.
  Choose the main domain by these tests in order; the first that applies decides.
  1. The outcome of a competition: Sports & games.
  2. Decided by an election, legislature, court, war or diplomacy: Politics & geopolitics. A sector regulator approving something stays with its system (a drug approval is Health & life sciences).
  3. An economy-wide or financial-system figure (GDP, inflation, jobs data, interest rates, stock indices, currencies, crypto, banks): Economy & finance.
  4. The state of one system, including any company in it (its revenue, its leadership, its product): that system. Nvidia's CEO or CoreWeave's revenue: Technology. A film's box office: Society & culture.
  5. A research result outside those systems (a proof, physics, astronomy, space exploration): Science & math.
  6. Anything else (people's behavior, media, the arts, everyday life): Society & culture.
- "own": true only if the forecast is about the forecaster's own life, work or project (their haircut, their product launch); false if about the world at large.

Domains:
${Object.entries(DOMAINS).map(([d, what]) => `- ${d}: ${what}`).join('\n')}

Answer with JSON only: {"<number>": {"domains": ["..."], "own": false}, ...}, one entry per forecast, domain names spelled exactly.`;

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
