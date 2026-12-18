# aieee.net — AI Tool Yellow Pages & Directory Ranking

Data-driven one-page directory site for **aieee.net**, powered by **Com2000 · 2000x.net**.

## Automated directory updates (2026-12)

The directory is now generated from `data/agents.json`. A small Node pipeline fetches each
listed site, extracts structured data, compares it with the previous record, and either
auto-publishes low-risk changes or queues high-risk ones for human review.

```
data/agents.json          # source of truth: 14 listings + structured fields
data/changelog.json       # automated change log shown on the site
data/review-queue.json    # high-risk proposals awaiting approval
scripts/update-directory.mjs  # fetch -> extract -> compare -> publish/review
admin/index.html          # local review helper: approve/reject, download updated JSON
.github/workflows/directory-update.yml  # weekly cron, commits and deploys changes
```

Run locally:

```bash
node scripts/update-directory.mjs
# optional structured extraction with an LLM:
OPENROUTER_API_KEY=sk-or-... OPENROUTER_MODEL=openai/gpt-4o-mini node scripts/update-directory.mjs
```

Behaviour:

- Respects `robots.txt` root disallow, uses a identified User-Agent, and delays requests.
- Checks availability: two consecutive failures or HTTP 404/410 are queued for review.
- Without an API key it only reads page metadata and never overwrites curated descriptions.
- With an API key it asks the LLM for the fixed JSON schema, fills missing fields with `null`.
- High-risk changes (name/domain change, big price jump, major description rewrite, status
  change) go to `data/review-queue.json`; small changes are auto-applied and logged.
- Review at `/admin/`: approve/reject locally, then download and replace `agents.json` and
  `review-queue.json` in the repo. The page has no server-side write and stores no secrets.

GitHub Actions runs every Monday 03:00 UTC and can be triggered manually. Add repository
secrets `OPENROUTER_API_KEY` (optional, for AI extraction), `OPENROUTER_MODEL` (optional),
and `CLOUDFLARE_API_TOKEN` (optional, enables the Cloudflare Pages deploy step).

### Alternative: Cloudflare Worker + D1 + Cron (optional)

A Worker implementation is included under `worker/` for a database-backed version that does
not depend on GitHub Actions. It uses the same fetch / LLM / compare flow, stores records in D1,
and writes high-risk proposals to an `agent_change_log` table for manual approve/reject.
Status values follow the simple lifecycle: `pending -> active -> review_required / unreachable / deprecated`.
Each cron run takes only 3 due records (pending first, then unreachable retries, then records
not crawled in 7 days) to stay inside the Worker execution limit.

```bash
# 1. Create the D1 database and paste its database_id into worker/wrangler.toml
npx wrangler d1 create aieee-directory

# 2. Apply the schema
npx wrangler d1 execute aieee-directory --remote --file=worker/schema.sql

# 3. Store secrets (never commit them)
cd worker
npx wrangler secret put OPENROUTER_KEY
npx wrangler secret put FIRECRAWL_API_KEY   # optional; native fetch used if omitted
npx wrangler secret put CRON_SECRET        # optional; protects /trigger-crawl

# 4. Deploy the Worker (cron runs daily at 06:00 UTC)
npx wrangler deploy
```

Manual trigger: `GET https://<worker-domain>/trigger-crawl` with header
`x-cron-secret: <CRON_SECRET>` when that secret is set. `GET /health` returns `ok`.
The Worker checks up to 3 due records per run, respects `robots.txt`, uses Firecrawl only
when configured, and routes significant pricing/category/price/name/status changes to
`agent_change_log` with `reviewed = 0`. Sites that fail twice are marked `unreachable`.

Choose one path: the GitHub Actions pipeline updates JSON files in this repo; the Worker
keeps state in D1 and would need its own read API/admin page before driving the public site.


Content structure (from `ai_market_leaders_competitors.md`):
1. AI Tool Directories & Listing Platforms (There's An AI For That, Futurepedia, FutureTools, Product Hunt, Supertools)
2. AI Token Routers & API Aggregators (OpenRouter, LiteLLM, Together AI, Groq Cloud, Portkey.ai)
3. Web3 & Self-Hosted Crypto Payment Gateways (NOWPayments, Helio, Coinbase Commerce, Request Finance)

Plus a Com2000/2000x promo section with company facts, submit-listing CTA, and footer.

## Files

```
aieee.net/
├── index.html          # the whole site (single page, pure HTML/CSS)
├── robots.txt
├── sitemap.xml
├── README.md
└── assets/
    ├── com2000-2000x-rocket.png   # Com2000 rocket logo (hero + footer)
    ├── 2000x-logo3trans.png       # 2000x transparent logo (header + footer)
    ├── 2000x-logo-round.png       # 2000x round blue logo (favicon + submit section)
    └── bmining-2000x-web.jpg      # BMining × 2000x board/team banner (About section)
```

## Deploy to GitHub

```bash
cd aieee.net
git init
git add .
git commit -m "aieee.net AI tool yellow pages directory - initial release"
git branch -M main
git remote add origin https://github.com/<YOUR-USERNAME>/aieee.net.git
git push -u origin main
```

Or create the repo first at https://github.com/new (name: `aieee.net`, public), then run the commands above.

## Deploy on Cloudflare Pages

1. Log in to https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select the `aieee.net` GitHub repo.
3. Build settings:
   - Framework preset: **None**
   - Build command: *(leave empty)*
   - Build output directory: `/`
4. **Save and Deploy** — site goes live at `https://aieee-net.pages.dev`.
5. Add custom domain: Pages project → **Custom domains** → add `aieee.net` (and `www.aieee.net`). If the domain is already on Cloudflare DNS, the CNAME is configured automatically.

Done — pushes to `main` will auto-redeploy.
