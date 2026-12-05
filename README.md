# blyg-claims

Public track records for forecasts. Write a claim anyone can check, post it wherever you write (a blog, a newsletter, a gist), and Blyggi scores it from public files. On a [Blygger](https://blygger.org) blyg it goes further: published in one click, pinned with a content hash, and resolved as a new version.

**Judgment without money.** Provenance is the stake, and readers are the witnesses. No oracle, no token, no market. A blyg already publishes timestamped, versioned and pinnable items, which is everything a prediction journal needs. This repo adds a shape for claims and a scorer that reads it.

> Status: built during the [Blygger Hackathon 2026](https://protocol-institute.org/events/blygger-hackathon-2026/) (November 20–27). **Live at https://blyggi.com** (make a claim: https://blyggi.com/new/; any blyg's track record: https://blyggi.com/record/?blyg=caseyjr.org/blyg). Design notes in [PLAN.md](PLAN.md).

## The composer

A page that asks plain questions and builds a checkable claim from the answers:

1. **What kind of claim is this?** Yes or no · From a list (pick the winner, pick who makes it, put them in order) · How much · Just record it.
2. **What do you think will happen?**
3. **How will we know?** Blygger shows it · A published statistic · An official record shows it · A number on a web page · Someone decides.
4. **By when?**
5. **How sure are you?**
6. **Anything that would cancel it?**

Before you publish it catches the mistakes that look fine on the surface: a claim that is already true, data that won't be published by your date, a number that has to be exactly equal, vague words, percentages that don't add up. Then it publishes the claim to your own blyg and pins it (Blygger Studio, through OAuth; the page keeps nothing), or you copy the block into any blyg.

## The shape

A **claim** is an item, usually a fragment, whose Markdown carries a fenced `claim` block:

````markdown
Open-weights models will catch the frontier of December 2025 within 18 months.

```claim
{
  "probability": 0.85,
  "resolves_by": "2027-06-19",
  "criteria": "An open-weights model matches the best closed model of Dec 2025 on …",
  "provenance": "https://bits.caseyjr.org/…"
}
```
````

A **resolution** is a later version of the same item that adds a `resolution` block:

````markdown
```resolution
{ "outcome": true, "resolved_at": "2027-06-02", "evidence": ["https://…"] }
```
````

`outcome` is `true` or `false` for a yes-or-no claim, a label (or labels) for a list, a number for "how much", or `"void"` when the claim can't be decided. The claim's text and its `claim` block stay as they were. Only the resolution is added.

The protocol needs nothing new for this. Readers ignore what they don't understand, and the blocks render as code on any client. The same blocks work off Blygger too: in any blog post, feed or web page, as an HTML code block.

**The full format is in [FORMAT.md](FORMAT.md)**, dedicated to the public domain (CC0): every claim shape, `voids_if`, checks, pinning, evidence tiers, first-seen dating and scoring, complete enough to write your own reader or scorer. If Blyggi disappears, the claims and the rules for scoring them don't.

## What makes a claim count

The scorer reads only public files (`blyg.json`, `items/index.json`, `items/{id}.json`, pins; or a feed or page) and is strict about dating:

- **Pin the claim version.** Unpinned history is withheld by the protocol (spec §8), so a reader can't prove what the claim said before it was edited. The claim that counts is the one in the earliest pinned version that carries a claim block, and the pin's `content_hash` is checked.
- **Edits are visible.** If a later version changes the claim (its statement, numbers, date, check or voids-if), the pinned original is scored and the edit is shown.
- **Unpinned claims are dated by first sight.** A claim that isn't pinned, or isn't on a blyg at all, is dated by when the scan first saw it, never by a date its author gives. Each scan commits that ledger to the public [`ledger`](https://github.com/miguelito4/blyg-claims/tree/ledger) branch, so git history is the witness.
- **Nothing disappears.** A claim past `resolves_by` with no resolution stays listed as due. Withdrawing a claim doesn't hide it: its pins are forever, and it is listed as withdrawn.

## Scores

Probabilities, rankings and ranges are scored separately:

- **Brier score** over every yes-or-no forecast, and every outcome of a list with percentages: the mean of (p − outcome)². Lower is better; always guessing 50% scores 0.250. With a calibration table in ten bins.
- **Ranking accuracy** for lists without percentages: the share of predicted places that came true.
- **Range hit rate** for "how much" claims, beside the confidence the writer stated.

Void claims and "just record it" claims are never scored.

## Score anything from the command line

```sh
git clone https://github.com/miguelito4/blyg-claims && cd blyg-claims
npx blyg-claims score https://caseyjr.org/blyg/          # a blyg
npx blyg-claims score https://example.com/feed.xml       # an RSS or Atom feed
npx blyg-claims score https://example.com/posts/my-bet   # a single page
```

Or without cloning: `npx github:miguelito4/blyg-claims score <url>`. Node 22.18 or later, no dependencies. It prints each claim's status and outcome, and the track record. `--json` for the full report; `--seen <file or url>` to date unpinned claims from a first-seen ledger (for Blyggi's, `https://raw.githubusercontent.com/miguelito4/blyg-claims/ledger/seen.json`). It reads public sources only and uses the same code as the blyggi.com scan.

## Run your own Blyggi

Everything blyggi.com shows comes from public sources and the public ledger. To run your own copy, see [RUN-YOUR-OWN.md](RUN-YOUR-OWN.md).

## Parts

| Part | What it is |
| --- | --- |
| [`FORMAT.md`](FORMAT.md) | The claim format and scoring rules (CC0) |
| `schema/` | JSON Schemas for `claim` and `resolution` blocks |
| `extension/ui/core/` | Parser, shapes, checks, scoring: pure TypeScript shared by everything below |
| `src/` | Fetcher, scan and the `blyg-claims` command (TypeScript, Node 22, no runtime dependencies) |
| `scripts/claims.ts` | The scan: every 6 hours, writes `claims.json` and commits the ledger |
| `web/` | blyggi.com: the composer, explorer and track-record pages (static) |
| `extension/` | **Claims**, a browser-only Blygger Studio extension: a claim bar in the editor, a badge on posts with claims, pinning and resolving, and a Claims page with your score. **Merged into Studio** ([#165](https://github.com/blygger/blygger-studio/pull/165)); see [`extension/README.md`](extension/README.md) |

## Prior discussion

- [blygger-spec#10](https://github.com/blygger/blygger-spec/issues/10): the brainstorm thread where this shape was first proposed, including commit-reveal (post a hash now, reveal later) and fork-a-challenge tournaments.
- Live claims on [caseyjr.org/blyg](https://caseyjr.org/blyg/), in the Claims hopper.

## License

Code: MIT. [FORMAT.md](FORMAT.md) and the JSON Schemas in `schema/`: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
