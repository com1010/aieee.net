# aieee.net — AI Tool Yellow Pages & Directory Ranking

Static one-page directory site for **aieee.net**, powered by **Com2000 · 2000x.net**.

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
