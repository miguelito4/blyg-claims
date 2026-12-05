# api.blyggi.com

The "Add a link" service behind blyggi.com/add/ and the composer's last step. Someone pastes the link to a post (their blog, a newsletter, a gist), the service reads the page, shows the forecast it found, and on "Put it on the record" adds the address to `sources.json` with one commit. That push runs the site's workflow, so the claim is on Explore within minutes, dated by the scan as always.

No accounts and no storage: its only write is that commit. Every rule it applies (what counts as a public address, how a claim is found, how the entry is written) is in `src/submit.ts`, tested in `test/submit.test.ts` with the web and GitHub faked.

If the service is missing or down, the site falls back to the GitHub issue form (`.github/ISSUE_TEMPLATE/add-claim.yml`), so Blyggi never depends on it.

## Deploy (once)

1. **A GitHub token, for this one repository only.** github.com → Settings → Developer settings → Fine-grained personal access tokens → Generate new token.
   - Resource owner: you. Repository access: **Only select repositories → blyg-claims**.
   - Permissions: **Contents: Read and write**. Nothing else.
   - Expiration: a year; put a reminder in your calendar to rotate it.
2. **Deploy**, from this folder:
   ```sh
   cd worker
   npx wrangler login
   npx wrangler secret put GITHUB_TOKEN      # paste the token
   npx wrangler deploy
   ```
   `wrangler.jsonc` puts the service on `api.blyggi.com` as a custom domain; Cloudflare creates the DNS record itself, since blyggi.com's DNS is already on Cloudflare. Nothing about blyggi.com itself changes.
3. **Check it:** `curl https://api.blyggi.com/` answers with one line of JSON. Then try blyggi.com/add/ with a real post.

## Running your own

In `wrangler.jsonc`, change `REPO`, `ORIGINS`, `SITE` and the route to your own, and build your site with `SUBMIT_API=https://your-api.example` (the pages workflow passes it through). Without `SUBMIT_API`, a fork's site uses its own repository's issue form instead.

## Limits

- Public https pages only: no IP addresses, ports or local names.
- Pages up to 3 MB; 15 seconds to answer.
- 8 checks or adds a minute per visitor (the `LIMITER` binding).
- Nothing is added unless the page actually has a claim block in it.
