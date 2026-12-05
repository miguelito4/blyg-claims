# Run your own Blyggi

Blyggi is a static site, a scheduled scan and a public ledger. There is no server, no database and no account. Everything the site shows comes from public sources (blygs, feeds and pages) plus the ledger branch of its own repository. If blyggi.com goes away, anyone can stand up the same thing in about fifteen minutes, and the claims themselves never depended on it: they live on their authors' blygs and pages. The rules for reading and scoring them are in [FORMAT.md](FORMAT.md).

## What you need

- A GitHub account. Pages and Actions are free for public repositories.
- Optionally, an Anthropic API key, to sort claims into topics with a model. Without one, keyword rules do it.

## Steps

1. **Fork** [miguelito4/blyg-claims](https://github.com/miguelito4/blyg-claims). Keep it public: the ledger is only a witness if anyone can read its history.

2. **Enable Actions.** In your fork, open the Actions tab and enable workflows: forks start with them off. (The workflows ask for the write access they need themselves: the scan commits the ledger, and the monthly snapshot publishes a release.)

3. **Enable Pages.** Settings → Pages → Build and deployment → Source: **GitHub Actions**. Your site will be at `https://<you>.github.io/blyg-claims/`. The build reads that address from Pages, so links work under the `/blyg-claims/` path with no changes. A custom domain works too: set it on the same page.

4. **Optional: the API key.** Settings → Secrets and variables → Actions → New repository secret, named `ANTHROPIC_API_KEY`. Each new claim is sorted once by a small model (Claude Haiku) and the answer is kept in the ledger, so the cost is a fraction of a cent per claim.

5. **Choose what to read.** Edit `sources.json`:

   ```json
   {
     "directory": "https://blygger.com/blygs.json",
     "sources": [
       { "url": "https://caseyjr.org/blyg/", "kind": "blyg" },
       { "url": "https://example.com/feed.xml", "kind": "feed" },
       { "url": "https://example.com/posts/my-bet", "kind": "page", "by": "Sam Example" }
     ]
   }
   ```

   - `directory`: a list of blygs to scan in full (Blygger's own directory by default). Set it to `null` to scan only what you list.
   - `sources`: blygs (`blyg`), RSS or Atom feeds (`feed`), and single pages (`page`). `by` names whose forecast a page is, when the page doesn't say.

   Commit the change. The push runs the scan and deploys the site.

6. **Check it.** Actions → **pages** should finish green. Your fork now has a `ledger` branch with `seen.json`, `domains.json` and `claims.json`, and the site shows the claims it found. After that, the scan runs every six hours by itself.

## Keeping the dates

A forecast that isn't pinned on a blyg is dated by when a scan first saw it (FORMAT.md §8). A new fork has an empty ledger, so its first scan dates every unpinned claim to that day. To keep the dates Blyggi has already witnessed, start your ledger from Blyggi's before the first scan (if you forked with all branches, not just `main`, you have it already):

```sh
git clone https://github.com/<you>/blyg-claims && cd blyg-claims
git fetch https://github.com/miguelito4/blyg-claims ledger:ledger
git push origin ledger
```

The history comes with it, so each date is still backed by the commit that first recorded it. The monthly releases on the original repository (`ledger-YYYY-MM-DD`) are another copy of the same files, with checksums.

Pinned claims don't need any of this: their dates come from the pins on the authors' blygs.

## Where state lives

Nothing is kept anywhere you can't see:

| What | Where | Public |
| --- | --- | --- |
| Claims and resolutions | the authors' blygs, feeds and pages | yes |
| What to scan | `sources.json`, and the directory it names | yes |
| First-seen dates | `seen.json` on the `ledger` branch, one commit per scan | yes |
| Topics | `domains.json` on the `ledger` branch | yes |
| The explorer's data | `claims.json` on the `ledger` branch and on the site | yes |
| Monthly copies | GitHub Releases named `ledger-YYYY-MM-DD` | yes |
| A fetch cache | the Actions cache; only saves downloads, never changes a result | n/a |
| A sign-in to your Studio, when you publish from the composer | your browser: the token in session storage for an hour, and the app's registration with your Studio in local storage | yours only |

The composer (`/new/`) publishes to the writer's own blyg through Blygger Studio's sign-in, straight from the browser. The site stores nothing about it.

## Optional

- **Submissions.** The "Add a claim or a feed" issue form (`.github/ISSUE_TEMPLATE/add-claim.yml`) lets anyone suggest a link. A workflow checks that the link carries a claim block and adds it to `sources.json`. Forks start with Issues off: turn them on under Settings → General → Features, and create the label `source` (Issues → Labels → New label).
- **Your name on it.** The site is branded Blyggi. Titles and descriptions are in `scripts/build.mjs` (`PAGES`) and the pages in `web/`; the submission replies are in `scripts/add-source.ts`.
- **Locally.** `npm test`, then `npm run serve` to build and serve the site at http://localhost:8000 (put a `claims.json` from the ledger branch in `_site/` to see data). `node scripts/claims.ts _site/claims.json` runs a scan.
- **No site at all.** `npx github:miguelito4/blyg-claims score <url>` scores a blyg, a feed or a page from the command line.

## Optional: the "Add a link" service

blyggi.com lets anyone add a post by pasting its link, with no account. That's a small Cloudflare Worker in [`worker/`](worker/README.md). It is optional: without it, your site's "Add a link" sends people to your repository's issue form, which does the same job for anyone with a GitHub account.

