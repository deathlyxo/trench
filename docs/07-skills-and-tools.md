# 07 — Skills, tools & connectors inventory

Checked on 13 Dec 2026 in this Claude Code environment.

## Skills available, mapped to phases

| Discipline | Skill (exact name) | When we use it |
|---|---|---|
| **Security** | `security-review` | Before each release, on engine, auth and billing code |
| | `engineering:code-review`, `ponytail:ponytail-review` | Every non-trivial PR (correctness, safety, load, over-engineering) |
| | `ponytail:ponytail-audit` | Whole-repo audit before launch and before payments go live |
| **Product** | `product-management:write-spec` | One spec per milestone (M1–M5) before building |
| | `product-management:roadmap-update`, `sprint-planning` | Ongoing planning |
| | `product-management:competitive-brief`, `product-brainstorming` | Phase 2/3 scoping (KOL tracker, X monitor) |
| | `product-management:metrics-review` | After launch (signup → first trade, D7/D30, conversion) |
| **UX/UI** | `design-skills:journey-mapping` | Formal version of the [user journey](01-product.md#4-user-journey) |
| | `design-skills:design-systems`, `design:design-system` | Tokens and components in M0 |
| | `frontend-design:frontend-design`, `taste-skill:design-taste-frontend` | Visual direction for the terminal and landing page |
| | `design-skills:interaction-design` | Order flow, pending/latency states, coach overlays |
| | `design:design-critique`, `design-skills:design-critique` | On each finished screen |
| | `design:accessibility-review`, `design-skills:accessibility-audit` | WCAG AA pass in M5 |
| | `design:ux-copy`, `design-skills:ux-writing` | Error messages, coach insights, lesson microcopy |
| | `design-skills:ux-research`, `design:user-research` | Beta usability tests (M5) |
| **Engineering** | `engineering:system-design`, `engineering:architecture` | ADRs for: data provider choice, engine design, payment processor |
| | `engineering:testing-strategy` | Ledger invariants, load tests |
| | `engineering:deploy-checklist`, `engineering:incident-response` | Launch and operations |
| | `engineering:documentation` | Engine runbook, API docs |
| | `run` | Driving the app locally to verify changes |
| **Research** | `anthropic-skills:deep-research` | Data provider bake-off, payment processor due diligence |
| **Data viz** | `dataviz` | Equity curves, P&L calendar, stat tiles |
| **AI** | `claude-api` | Phase 2 AI coach (model choice, prompt caching, cost) |

**"Pony Tail" skills:** these are installed as **`ponytail`** (it's active in this session). It's a *code-minimalism* mode (smallest complete change), not a product or design skill. It's useful for keeping the codebase lean. Its siblings are `ponytail-review` (PR review), `ponytail-audit` (repo audit) and `ponytail-debt` (lists the deliberate `shortcut:` comments as a debt ledger).

**Not relevant here:** Rust CLI, Java/Spring, Minecraft, Blender, Roblox and the media-generation tools.

**How they were used for this plan:** the plan comes from web research (sources below). Two independent reviewers then checked the draft: one from backend and security, one from product and UX. Their findings were folded in: the process topology, idempotency scoping, honeypot and own-impact pricing, rebuy maths, exit-value leaderboards, RLS write rules, billing plan conversion and partial payments, onboarding refills and Discover for beginners. The build skills above (code-review, security-review, design-critique) need code or screens to work on, so they start in M0.

## Connectors

| Connector | Status | Useful? | When |
|---|---|---|---|
| **Supabase** | Available in the registry, not connected | **Yes.** Manage the DB, migrations, auth config and cost. | Connect in M0 |
| **GitHub** (engineering plugin) | Needs authorisation (`/mcp`) | **Yes.** PRs, issues, CI. | M0 |
| **Vercel** | Available, not connected | Yes. Deployments and logs. | When the web app deploys |
| **Cloudflare Developer Platform** | Available, not connected | Yes. DNS, R2, WAF config. | Before launch |
| **Render** | Available, not connected | Only if we pick Render over Fly.io | — |
| Linear / Notion / Asana / ClickUp / Monday | Need authorisation | Optional, for project management. Pick one if you already use it. | Any time |
| Figma (design plugin) | Needs authorisation | Yes, if your designer works in Figma | M0 |
| Amplitude / Pendo | Need authorisation | Product analytics. Free tiers of PostHog or similar also work. | M5 |
| LunarCrush | Available | **Maybe.** Social-sentiment data could be a cheaper alternative or complement to the X API for the Phase 3 monitor. | Phase 3 evaluation |
| CoinMarketCap, Crypto.com | Available | **No.** Centralised-exchange and large-cap data, not memecoin trenches data. | — |
| Google Drive/Docs/Sheets, Gmail, Calendar | Connected | Only to share these docs or the cost model | On request |

**Market data, blockchain data and crypto payments have no connectors.** That's expected: they're integrated in our own code (Codex, Jupiter, Helius, GoPlus, the payment processor), not used by Claude during development.

Nothing was installed or connected while writing this plan.

## Sources

- Robinhood Chain mainnet and memecoin volume: [CryptoTicker guide](https://cryptoticker.io/en/robinhood-chain-memecoins-explained/), [Crypto Briefing](https://cryptobriefing.com/robinhood-chain-dex-volume-500m/), [Robinhood testnet announcement](https://robinhood.com/us/en/newsroom/robinhood-chain-launches-public-testnet)
- Data coverage for Robinhood Chain: [Codex docs](https://docs.codex.io/networks/robinhood), [Bitquery](https://bitquery.io/blockchains/robinhood-chain-api), [Crius comparison](https://crius.sh/compare/)
- Codex: [pricing](https://codex.io/pricing), [Four.meme coverage](https://docs.codex.io/launchpads/four-meme)
- Birdeye: [pricing](https://docs.birdeye.so/docs/pricing), [WebSocket](https://docs.birdeye.so/docs/websocket)
- Jupiter: [get quote](https://dev.jup.ag/docs/swap/get-quote), [updates](https://dev.jup.ag/updates)
- Helius: [plans](https://helius.dev/docs/billing/plans), [pricing](https://helius.dev/pricing)
- GoPlus: [QuickNode listing](https://www.quicknode.com/builders-guide/tools/goplus-security-by-goplus-labs)
- Four.meme vs Pump.fun volume: [CoinStats](https://coinstats.app/news/c4397f6d3b80111decd5b3c583af3df2c35358317a5b558f4bad16b63ca54266_Pumpfun-vs-Fourmeme-Fees-Curves-Buybacks-and-Risks-2026/), [DEXTools](https://www.dextools.io/tutorials/what-is-fourmeme-the-leading-bnb-chain-memecoin-launchpad)
- X API: [official pricing](https://docs.x.com/x-api/getting-started/pricing), [TechCrunch](https://techcrunch.com/2025/10/21/x-is-testing-a-pay-per-use-pricing-model-for-its-api/)
- Supabase: [pricing](https://supabase.com/pricing), [Sign in with Web3](https://supabase.com/docs/guides/auth/auth-web3); [Railway vs Supabase](https://getdeploying.com/railway-vs-supabase)
- Fly.io: [pricing](https://fly.io/docs/about/pricing/), [2026 update](https://fly.io/pricing-update/)
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing)
- Payment processors: [eco.com fee comparison](https://eco.com/support/en/articles/14895614-stablecoin-payment-processor-fees-compared-2026), [NOWPayments stablecoin gateways](https://nowpayments.io/blog/stablecoin-payment-gateway)
- UK FCA: [regime overview](https://www.fca.org.uk/publications/policy-statements/cryptoasset-regime), [DLA Piper summary](https://www.dlapiper.com/en-fr/insights/publications/2026/07/uk-cryptoassets-and-digital-markets-developments-fca-publishes-final-rules-on-cryptoassets), [Latham on first enforcement](https://clsbluesky.law.columbia.edu/2026/03/03/latham-watkins-discusses-fcas-first-enforcement-action-under-uk-crypto-marketing-regime/)
