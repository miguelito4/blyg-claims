# The claim format

Version 1 · December 2026 · [CC0 1.0](#license): no rights reserved.

This document defines how a forecast is written down, found, dated and scored, completely enough to build a compatible reader or scorer without reading any code. It describes what the reference implementation ([blyg-claims](https://github.com/miguelito4/blyg-claims), which runs [blyggi.com](https://blyggi.com)) does today. Where this document and the code disagree, the code has a bug or this document does; either way, open an issue.

Nothing here changes the [Blygger protocol](https://github.com/blygger/blygger-spec). A claim is an ordinary item whose Markdown carries a fenced block of JSON. Readers that don't know the format show it as code.

The keywords MUST, SHOULD and MAY are used as in RFC 2119.

## Contents

1. [Blocks in a document](#1-blocks-in-a-document)
2. [The claim block](#2-the-claim-block)
3. [Claim shapes](#3-claim-shapes)
4. [`voids_if`](#4-voids_if)
5. [Checks: how a claim resolves](#5-checks-how-a-claim-resolves)
6. [The resolution block](#6-the-resolution-block)
7. [Which version counts: pinning](#7-which-version-counts-pinning)
8. [Evidence tiers and first-seen dating](#8-evidence-tiers-and-first-seen-dating)
9. [Status](#9-status)
10. [Scoring](#10-scoring)
11. [Forks: forecasts on someone else's claim](#11-forks-forecasts-on-someone-elses-claim)
12. [Conformance checklist](#12-conformance-checklist)

---

## 1. Blocks in a document

### 1.1 Markdown (blyg items, gists, `.md` files)

Blocks are found in fenced code blocks, recognized the CommonMark way:

- An opening fence is three or more backticks or three or more tildes, indented at most three spaces. A backtick fence's info string MUST NOT contain a backtick (such a line is not a fence).
- The fence closes at the first later line, indented at most three spaces, made only of the same character, at least as many of it, and optional trailing whitespace.
- An unclosed fence runs to the end of the document. A reader SHOULD warn about it and MAY still read the block.
- The fence's **label** is the first whitespace-separated word of the info string, lowercased. An unlabeled fence has the label `""`.
- Line endings `\r\n` and `\r` are treated as `\n`.

Which fences count:

| Label | Counts as | Invalid JSON |
| --- | --- | --- |
| `claim` | a claim block, always | an error |
| `resolution` | a resolution block, always | an error |
| `json` or none | a **claim** if the JSON is an object with `resolves_by` and either `probability` or `shape`; otherwise a **resolution** if it is an object with `outcome` and no `probability`; otherwise ordinary code | ignored (ordinary code) |
| anything else | ordinary code | ignored |

New writing SHOULD use the `claim` and `resolution` labels. The loose rule exists because some early claims, and many editors, use `json` or no label.

A block whose JSON parses but fails validation (§2, §3, §5, §6) is an error, and the block does not count.

**One claim per document.** A document SHOULD carry at most one claim block and at most one resolution block. A reader MUST report a second one as an error and MUST use the first, in document order.

**Prose is not the source of truth.** If the prose outside any fence states a probability (`probability: 0.85`, `probability = 85%`, case-insensitive) that differs from the block's `probability`, a reader SHOULD warn. The block wins.

### 1.2 HTML (feeds and web pages)

On an HTML page, or in a feed entry's HTML, blocks are found in `<pre><code>…</code></pre>` elements:

- `<code class="language-claim">` or `class="language-resolution"`: the block, by its label.
- `<code>` with no `language-` class, or `language-json`: sniffed. A JSON object with `resolves_by` is a claim; otherwise one with `outcome` is a resolution.
- The text is the element's content with all tags stripped (syntax highlighters wrap tokens in spans) and HTML entities decoded once.

These are then read with the rules of §1.1, as if each were a fenced block with that label. A document is treated as HTML if it contains a `<pre`, `<code`, `<p`, `<div`, `<article`, `<html` or `<body` tag; otherwise it is read as Markdown or plain text.

### 1.3 Feeds

RSS 2.0 and Atom are read. Each entry is one document: its HTML is `content:encoded`, else `description` (RSS), or `content`, else `summary` (Atom). Its address is `link` (RSS), or the `link` with no `rel` or `rel="alternate"` (Atom). Entries without a link are skipped. A feed's own publication dates are self-asserted and MUST NOT be used to date a forecast (§8).

## 2. The claim block

A JSON object. Unknown members MUST be ignored, so the format can grow.

| Member | Type | Required | Meaning |
| --- | --- | --- | --- |
| `resolves_by` | string, `YYYY-MM-DD` | yes | The last day (UTC) on which the claim can resolve. MUST be a real calendar date. |
| `shape` | `"binary"`, `"choice"`, `"quantity"` or `"record"` | no | See §3. Absent means binary, and then `probability` is required. |
| `claim` | non-empty string | recommended | The statement, in one sentence. Blyggi lists only claims that have it. |
| `criteria` | non-empty string | recommended | How the outcome is decided, specific enough for a stranger to apply. |
| `check` | object | recommended | A machine-readable version of the criteria (§5). |
| `voids_if` | non-empty string | no | What would cancel the claim (§4). |
| `provenance` | non-empty string | no | Where the claim comes from: a URL or a short note. |
| `discussion` | non-empty string | no | Where it is being argued (a URL). |
| `tags` | array of non-empty strings | no | Free tags. |
| `commit` | `sha256:` + 64 lowercase hex digits | no | Reserved for commit-reveal. Validated for form only; the reference implementation does not yet verify a `reveal` against it. |

Plus the shape's own members (§3).

A reader SHOULD warn, without rejecting the block, when `claim` is missing, when `criteria` is missing (except for `record`), and when `check` is missing (except for `record`).

Example:

````markdown
Open-weights models will catch the frontier of December 2025 within 18 months.

```claim
{
  "claim": "An open-weights model matches the best closed model of Dec 2025 on LMArena text by 2027-06-19",
  "probability": 0.85,
  "resolves_by": "2027-06-19",
  "criteria": "An open-weights model's LMArena text score is at least the Dec 2025 leader's.",
  "check": { "oracle": "judgment", "by": "author", "evidence": "https://lmarena.ai/leaderboard/text" }
}
```
````

## 3. Claim shapes

Structure is the price of being scored. The writer chooses how much to pay on each claim.

### 3.1 `binary`: yes or no

| Member | Rule |
| --- | --- |
| `probability` | A number strictly between 0 and 1: the writer's chance that the claim resolves true. |

```claim
{ "claim": "Georgia wins the CFP title", "probability": 0.3, "resolves_by": "2027-01-20" }
```

### 3.2 `choice`: from a list

| Member | Rule |
| --- | --- |
| `pick` | `"one"` (the winner), `"set"` (which ones make it) or `"order"` (the top ones, in order). |
| `outcomes` | At least two objects, each with a non-empty `label`, in the writer's order (most likely first). Labels MUST be unique, compared case-insensitively after trimming. |
| `outcomes[].probability` | Optional. Either every outcome has one or none does. Each is between 0 and 1 inclusive. |
| `size` | For `set` and `order`: an integer ≥ 1 and smaller than the number of outcomes; how many make it, or how many are ranked. |

With percentages it is a **forecast**:

- `one`: the probabilities MUST add up to 1 (within 0.005).
- `set`: each is the chance that outcome makes it, and they MUST add up to `size` (within 0.005).
- `order`: MUST NOT have percentages. An order is always a ranking.

Without percentages it is a **ranking**: only the order of `outcomes` is scored.

For `pick: "one"`, a writer SHOULD include an outcome labeled `Something else`, so the claim can resolve whatever happens. A reader SHOULD warn when it is missing.

```claim
{
  "claim": "Who wins the 2026 World Cup",
  "shape": "choice", "pick": "one",
  "outcomes": [
    { "label": "Spain", "probability": 0.2 },
    { "label": "France", "probability": 0.18 },
    { "label": "Something else", "probability": 0.62 }
  ],
  "resolves_by": "2026-07-20"
}
```

### 3.3 `quantity`: how much

| Member | Rule |
| --- | --- |
| `range` | `[low, high]`, two finite numbers, `low < high`. |
| `confidence` | A number strictly between 0 and 1: the writer's chance that the true value lands in the range, ends included. |
| `unit` | Optional string, for display. |

```claim
{ "claim": "US unemployment in October 2027", "shape": "quantity", "range": [3.9, 4.6], "confidence": 0.8, "unit": "%", "resolves_by": "2027-11-30" }
```

### 3.4 `record`: just record it

Any statement, published and pinned, never scored. No shape-specific members. `criteria` and `check` are not expected.

## 4. `voids_if`

Any shape MAY carry `voids_if`: a non-empty string, written before the outcome is known, naming what would cancel the claim ("the tournament is cancelled"). Uncertainty nobody can price belongs here, not in the probability.

If it happens, the claim resolves `"void"` (§6). A void claim is never scored. Because `voids_if` is part of the claim that counts (§7), a writer can't add an escape hatch after the fact without that edit being visible.

## 5. Checks: how a claim resolves

`check` says where the answer comes from. The claim carries the whole specification, so resolving it never depends on a catalog, a service, or this implementation.

There are five kinds of source (`oracle`), mutually exclusive by where trust in the answer comes from:

| `oracle` | Trust comes from | Decided |
| --- | --- | --- |
| `blyg` | the protocol: items, pins, content hashes | automatically |
| `data_series` | a publisher's versioned statistics, read at a fixed vintage | automatically |
| `web_data` | an unversioned document on the web, archived when read | automatically |
| `record` | the authority that keeps a record (a legislature, a court, a registry) | by reading the record |
| `judgment` | people, named in the claim | by judgment |

A provider (FRED, the World Bank) is a parameter of a kind, never a kind of its own.

### 5.1 Comparisons

`blyg`, `data_series` and `web_data` produce a value. With a comparison, the value becomes yes or no:

| Member | Rule |
| --- | --- |
| `op` | One of `>`, `>=`, `<`, `<=`, `==`, `!=`. |
| `threshold` | A number, boolean or string. Required with `op`. |
| `fallback` | Optional. Another check (any kind, validated by the same rules), used when this one cannot produce a value. Fallbacks may nest. |

`==` and `!=` compare value and type exactly. The four ordering operators need numbers on both sides; anything else is an error. Without `op`, the value itself is the outcome (a `quantity` claim).

### 5.2 `blyg`

| Member | Rule |
| --- | --- |
| `metric` | `"blygs_with_claims"`: how many blygs have at least one item carrying a valid claim block, created on or before the cutoff. `"item_exists"`: whether an item is published and not withdrawn. |
| `among` | Optional. `"directory"` (every blyg in `https://blygger.com/blygs.json`, the default) or a list of blyg URLs. |
| `exclude` | Optional list of blyg URLs not to count. |
| `item` | For `item_exists`: the item's URL. |

### 5.3 `data_series`

| Member | Rule |
| --- | --- |
| `provider` | One of `owid`, `worldbank`, `un`, `imf`, `oecd`, `bis`, `ecb`, `eurostat`, `ons`, `fred`, `who`, `ilo`, `fao`, `unhcr`, `noaa`, `copernicus`, `ember`, `other`. |
| `value` | An expression naming at least one `SERIES@YYYY-MM-DD` (the observation for that date). Also allowed: `mean(SERIES@START..END)`, and `+ - * /` with parentheses. Series IDs are the provider's own. |
| `as_of` | `YYYY-MM-DD`: the data vintage. Read the series as it was published on this date, so every reader sees the same numbers, whatever later revisions say. |

### 5.4 `web_data`

| Member | Rule |
| --- | --- |
| `url` | An `http` or `https` URL of a JSON document. |
| `pointer` | An RFC 6901 JSON Pointer (`""` or starting with `/`), e.g. `/data/0/value`. |

The publisher doesn't version the document, so a resolver SHOULD archive what it read and cite the archive as evidence.

### 5.5 `record`

| Member | Rule |
| --- | --- |
| `registry` | One of `eurlex`, `legislation_uk`, `uk_bills`, `congress`, `companies_house`, `sec`, `doi`, `arxiv`, `pubmed`, `who_ictrp`, `clinicaltrials`, `ema`, `fda`, `espacenet`, `wipo`, `uspto`, `icj`, `curia`, `bailii`, `courtlistener`, `github`, `other`. |
| `id` | The record's own identifier or URL (`119/hr/1`, an arXiv ID, a DOI). |
| `event` | What has to appear in the record ("became law", "granted"). |

`record` takes no comparison or fallback.

### 5.6 `judgment`

| Member | Rule |
| --- | --- |
| `by` | `"author"`, or a list of blyg URLs whose resolutions count. |
| `evidence` | Optional: where to look, e.g. a URL to archive on the date. |

`judgment` takes no comparison or fallback.

### 5.7 Who decides

For display and filtering, every claim falls in one of four groups: **author** (no `check`, or `judgment` with `by: "author"`), **judgment** (`judgment` by named blygs), **record**, and **automatic** (`blyg`, `data_series`, `web_data`).

## 6. The resolution block

A resolution is published as a **new version of the claim's own item** (on a blyg), or in the same post or page as the claim (anywhere else). The claim block itself MUST NOT be changed; only the resolution is added.

| Member | Type | Required | Meaning |
| --- | --- | --- | --- |
| `outcome` | see below | yes | What happened. |
| `resolved_at` | `YYYY-MM-DD` | no | When the outcome became known. Defaults to the version's date. |
| `evidence` | array of non-empty strings | recommended | URLs or citations. A reader SHOULD warn when it is missing, unless the outcome is `"void"`. |
| `note` | non-empty string | no | Anything else; for a void, why. |
| `reveal` | `{ "salt": string, "text": string }` | no | Reserved for commit-reveal. |

`outcome` by shape:

| Shape | `outcome` |
| --- | --- |
| any | `"void"`: the claim can't be decided, or its `voids_if` happened |
| `binary` | `true` or `false` |
| `choice`, `pick: "one"` | the winning outcome's label (a string) |
| `choice`, `set` or `order` | an array of labels: the ones that made it, or the actual top `size` in order |
| `quantity` | the true value (a finite number) |

A string `outcome` other than `"void"` is a label. Labels are matched exactly. An outcome of the wrong type for the claim's shape is not scored.

```resolution
{ "outcome": true, "resolved_at": "2027-06-02", "evidence": ["https://lmarena.ai/leaderboard/text"] }
```

**Whose resolution counts.** The reference implementation scores only the resolution in the claim's own item (or own post). Resolutions published elsewhere, including by the blygs named in a `judgment` check, are not yet read. A compatible reader MAY show them but SHOULD NOT score them until this document says how.

## 7. Which version counts: pinning

On a blyg, an item has versions. The protocol publishes the latest version at `items/{id}.json`, with a changelog listing every version and whether it is pinned. A **pin** is a version the blyg has committed to serve forever at `items/{id}/v{n}.json` (protocol §8), with `content_hash` = `sha256:` followed by the lowercase hex SHA-256 of the version's `content_md` in UTF-8. Unpinned old versions are withheld, so nobody can prove what they said.

**The claim that counts is the claim block in the earliest pinned version that carries one.** A reader MUST:

1. List the item's pinned versions from its changelog, oldest first.
2. Fetch each pin and parse its `content_md` (§1.1). The first that carries a valid claim block gives the claim that counts. Its `at` is when the forecast was made.
3. Check the pin's `content_hash` against its `content_md`. A mismatch MUST be shown; the claim is not trusted.
4. If no pinned version carries a claim, the claim in the current version is used, and it is dated by first sight instead (§8).

Why the earliest: a forecast is only worth something if it was made before the answer was known, and only the earliest pinned version proves both what was said and when. Scoring a later version would let a writer move the forecast as the evidence arrives.

**Edits are visible, never silent.** If the current version's claim block differs from the claim that counts in any of `claim`, `shape`, `probability`, `pick`, `outcomes`, `size`, `range`, `confidence`, `resolves_by`, `check` or `voids_if` (compared as JSON), a reader MUST show that the claim changed, and MUST still score the claim that counts. Edits to the prose, links, or other members are not changes to the claim.

The resolution is read from the **current** version, since it is added later.

**Withdrawn items.** A withdrawn item (kind `withdrawn`, protocol §9) keeps its pins. A reader SHOULD look through every withdrawn item's pins, and an item whose pins ever carried a claim stays on the record as withdrawn. Withdrawing a claim doesn't hide it.

## 8. Evidence tiers and first-seen dating

Claims can come from anywhere. How much a claim's date can be trusted depends on where it was found:

| Tier | Where | Dated by |
| --- | --- | --- |
| `pinned` | a blyg item with a pinned version carrying the claim | the pin's `at` (§7) |
| `published` | a blyg item with no such pin, or a post in a feed | when it was first seen |
| `linked` | a single web page someone submitted | when it was first seen |

Stronger evidence sorts first: `pinned`, then `published`, then `linked`. If the same address is reached twice (a blyg's own feed listed as a source as well), the strongest reading is kept.

**First-seen dating.** A date the author writes, or a feed's `pubDate`, is self-asserted and MUST NOT date a forecast. Instead, the scanner keeps a ledger: a JSON object mapping each forecast's key to the ISO time a scan first saw it. The key is

```
{address} + "#" + JSON.stringify([claim, shape, probability, pick, outcomes, size, range, confidence, resolves_by])
```

where each member is the claim block's value or `null` when absent, and `{address}` is the item's page or the post's URL. Changing any of those members makes a new key, so **an edit is a new forecast** with a new date. Entries are only ever added.

The ledger is published after every scan as a commit to a public git branch (`ledger` in the reference repository: `seen.json`, plus `claims.json` and `domains.json`). The commit history is the witness: anyone can check that a date was recorded when it says it was, and that it has not been changed since. Monthly snapshots are also published as releases.

A scorer with no ledger (a one-off command-line run, say) SHOULD label unpinned forecasts as dated by that run, not by when they were made.

## 9. Status

On a given UTC date `today`, in this order:

| Status | When |
| --- | --- |
| `withdrawn` | the item is withdrawn |
| `void` | it has a resolution with outcome `"void"` |
| `resolved` | it has any other resolution |
| `record` | its shape is `record` |
| `due` | `resolves_by` ≤ `today` (string comparison of ISO dates) |
| `open` | otherwise |

A claim past `resolves_by` with no resolution stays `due` until someone resolves it. It is listed, never dropped and never silently scored.

## 10. Scoring

Only `resolved` claims are scored. `void`, `withdrawn`, `record`, `open` and `due` claims contribute nothing. Probability forecasts, rankings and ranges answer different questions and are scored separately; they are never combined into one number.

### 10.1 Probability forecasts: Brier score

A resolved claim contributes **forecasts**, each a pair (p, hit):

- `binary` with a boolean outcome: one forecast, (`probability`, `outcome`).
- `choice` (`one` or `set`) where every outcome has a probability: one forecast per outcome, (its `probability`, whether its label is among the resolved label or labels). A list with percentages is a bundle of yes/no forecasts, as prediction markets run them.

The **Brier score** of a set of forecasts is the mean of (p − h)², where h is 1 for a hit and 0 otherwise. It runs from 0 (perfect) to 1. **Lower is better; always guessing 50% scores 0.250.** A track record's Brier score is the mean over all its forecasts, not the mean of per-claim means, so a ten-outcome list weighs ten times a yes/no claim. A single claim's own Brier score is the mean over its forecasts.

For display only, the reference implementation reads a score as: below 0.1 "sharp and well calibrated"; below 0.2 "better than a coin flip"; up to 0.25 "about as good as always saying 50%"; above 0.25 "worse than always saying 50%".

**Calibration.** Forecasts are put in ten bins by stated probability: bin = min(9, ⌊10p⌋). For each non-empty bin: the mean stated p, the share that happened, and the count.

### 10.2 Rankings

A resolved `choice` claim without probabilities, or any `order` claim, contributes one **ranking score** between 0 and 1. Let k be 1 for `one`, else `size`; let *predicted* be the first k labels of `outcomes`, and *actual* the first k labels of the outcome (a single label counts as a list of one).

- `one` and `set`: the share of *predicted* that appears in *actual*.
- `order`: the share of positions i where *predicted*[i] equals *actual*[i].

**Ranking accuracy** is the mean of these scores. Higher is better.

### 10.3 Ranges

A resolved `quantity` claim with a numeric outcome contributes (hit, confidence), where hit means `low ≤ outcome ≤ high`. A track record reports the **hit rate** (share of hits) beside the **mean stated confidence**. A well-calibrated writer's hit rate matches their stated confidence; a hit rate well below it means ranges that are too narrow.

### 10.4 A track record

For a blyg, a feed, a page, or any set of them, a scorer reports:

- counts of claims, pinned claims, and resolved claims (`resolved` plus `void`);
- forecasts scored and the Brier score (or none);
- calibration bins;
- rankings scored and ranking accuracy;
- ranges scored, hit rate and mean stated confidence.

`null` (or "none") means nothing was scored; it is not zero.

## 11. Forks: forecasts on someone else's claim

To forecast on a claim already published, a writer forks its item (protocol §5.6, `forked_from`) and changes only the numbers. The claim block SHOULD otherwise be copied exactly from the claim that counts. A claim and all its forks, however deep the chain, form one **group**, keyed by the address (`origin` + `id`) of the item the chain starts from, even if that item could not be read.

## 12. Conformance checklist

A compatible **reader**:

- finds blocks by §1, including the loose `json`/unlabeled rule and HTML code blocks;
- validates by §2–§6 and ignores unknown members;
- picks the claim that counts by §7, checks the content hash, and shows edits;
- dates by §7 and §8, never from a self-asserted date.

A compatible **scorer**, in addition:

- computes status by §9;
- scores by §10, keeping probabilities, rankings and ranges separate;
- labels each claim with its evidence tier.

The reference implementation's tests (`npm test` in the repository) cover each rule above with fixtures taken from live blygs.

## License

This document is dedicated to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). Copy it, change it, implement it, without asking. The JSON Schemas in `schema/` are released the same way.
