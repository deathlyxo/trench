# 04 — Infrastructure, hosting & cost

> **Superseded in part by [08 — Lean plan v2](08-lean-plan.md)** (13 Dec 2026): the extension replaces our own terminal, streaming data stack and hosting. Kept here for when funding allows.


## Verdict

**Use a combination of providers, not a single cloud.** Cloudflare at the edge, Vercel for the web app, one container platform (Fly.io, or Railway/Render) for the engine, and Supabase for Postgres and auth. Every piece runs on portable technology (Docker, Postgres, Next.js), so moving to AWS later is a migration, not a rewrite. **Don't use AWS on day one.** You would pay for its operational overhead (VPCs, NAT gateways, IAM, load balancers) with no users to justify it.

## Provider comparison

| | **Cloudflare** | **AWS** | **GCP** | **PaaS combo** (Vercel + Fly/Railway/Render + Supabase/Neon) |
|---|---|---|---|---|
| Frontend delivery | Excellent (global edge, free tier) | Good (CloudFront + S3/Amplify), more setup | Good (Cloud CDN) | Excellent (Vercel edge) |
| DDoS / WAF | **Best-in-class**, unmetered DDoS on every plan | Shield Standard free; WAF is extra per rule and per request | Cloud Armor (extra) | Put Cloudflare in front of anything |
| Long-running WebSocket service | Durable Objects with WebSocket Hibernation: cheap, but a very different programming model; holding an *outbound* upstream feed is awkward | ECS/Fargate or EC2 + ALB: solid, more ops | Cloud Run: WebSocket support with a 60-min request limit, billed while connected | **Fly/Railway/Render: plain containers, simplest** |
| Postgres | D1 is SQLite, not a fit for the ledger. Hyperdrive connects to external Postgres. | RDS/Aurora: excellent, ~$15+/mo minimum, plus backups and Multi-AZ | Cloud SQL: excellent | **Supabase (auth included) or Neon** |
| Background jobs | Queues + Cron Triggers | SQS + Lambda/ECS, EventBridge | Cloud Tasks / Scheduler | pg-boss in our own worker. Platform cron. |
| Cost at small scale | Lowest ($5 Workers Paid) | Highest fixed floor (NAT ~$32/mo, ALB ~$16/mo before compute) | Medium | Low |
| Cost at large scale | Low | Lowest *per unit* with reserved capacity, but needs a dedicated infra engineer | Low–medium | Medium. PaaS markup appears past ~$3–5k/mo of compute. |
| Ease of maintenance | High for static/edge, lower for stateful work | **Lowest** (you run everything) | Medium | **Highest** |
| Lock-in | High if you build on Durable Objects/D1/KV | Medium–high (IAM, managed services) | Medium | **Low**: Docker + Postgres + Next.js all move |
| Migration difficulty | Hard for DO-based code | Medium | Medium | Easy |

## Recommended architecture

```
                 users (browsers)
                        │
              ┌─────────▼──────────┐
              │ Cloudflare         │  DNS · CDN · WAF · DDoS · Turnstile (bot check on signup) · R2 (avatars, replay ticks)
              └───┬────────────┬───┘
                  │            │ wss://rt.domain, https://api.domain
        ┌─────────▼───┐   ┌────▼──────────────────────────────────────┐
        │ Vercel      │   │ Fly.io (or Railway/Render)                 │
        │ Next.js web │   │  engine:api  ×1→N  (orders, REST, ws gw)   │
        │ SSR academy │   │  engine:worker ×1  (ingest, jobs, coach)   │
        └──────┬──────┘   │  [Redis — only when api N>1]               │
               │          └────┬───────────────────────┬──────────────┘
               │               │                       │
        ┌──────▼───────────────▼──────┐      ┌─────────▼────────────────────┐
        │ Supabase                    │      │ External data                 │
        │ Postgres · Auth · backups   │      │ Codex · Jupiter · Helius ·    │
        └─────────────────────────────┘      │ GoPlus · (P3: X API)          │
                                             └───────────────────────────────┘
```

| Question from the brief | Answer |
|---|---|
| Where does the frontend live? | Vercel (Next.js), behind Cloudflare DNS. *Alternative:* Cloudflare Workers via OpenNext at about $5/mo, with more friction on Next.js features. |
| Where does the backend run? | One Docker image on Fly.io: `api` and `worker` process groups, in the region closest to the data provider and the database (likely US-East). |
| Where is the main database? | Supabase Postgres, same region as the engine. Daily backups at launch. Add point-in-time recovery (~$100/mo) when billing goes live. |
| How do real-time connections work? | Browser → Cloudflare → engine `api` WebSocket. The engine holds the upstream data subscriptions and fans updates out. |
| How are background jobs handled? | pg-boss queues in Postgres, run by `engine:worker`: standings, equity snapshots, counterfactuals, coach rules, season rollover. |
| How is market data collected and distributed? | The worker subscribes upstream only to tokens being viewed or held (with per-user and global caps), polls shared discovery lists once for everyone, and writes prices and pool reserves to Redis. `api` replicas read Redis for fills and push ≤1 update/s per token. In dev, one `ROLE=all` process keeps this in memory. |
| How does each part scale? | **Web:** automatic (Vercel). **api:** add machines (Redis is already in place from launch). **worker:** split by role (ingest vs. jobs) once one is CPU-bound. **DB:** bigger compute, then a read replica for leaderboard and profile reads, then partition `trades` by month past ~100M rows. |

## Cost estimates (USD/month)

**These are estimates.** Prices come from public pages and third-party summaries checked 13 Dec 2026. Several conflicted, and the data-provider figures especially need a sales quote.

### Stage 1 — Development (2–3 devs, staging only, under 50 testers)

| Item | Fixed | Usage | Note |
|---|---|---|---|
| Supabase | $0 (Free) → $25 (Pro) | — | Free projects pause when idle. Go Pro when staging must stay up. |
| Vercel | $0 (Hobby) | — | Hobby is non-commercial. Fine for dev; switch to Pro before launch. |
| Fly.io engine (1 small machine) | ~$5–10 | ~$0 | shared-cpu, 1 GB |
| Cloudflare | $0 | — | |
| Market data | $0 (free tiers + DexScreener/GeckoTerminal) | — | **+~$350** once real-time streaming is needed (Codex Growth, third-party figure) |
| Jupiter, Helius, GoPlus | $0 (free keys) | — | |
| Domain, email | ~$2 | — | |
| **Total** | **~$10–40** (no paid data) · **~$400** (with streaming data) | | |

### Stage 2 — Initial launch
Assumptions: 5k registered, 500 daily actives, 150 peak concurrent, ~20k trades/day, Solana only.

| Item | Fixed | Usage |
|---|---|---|
| Supabase Pro + small compute (daily backups; PITR comes with billing) | ~$40–60 | storage/egress ~$0–20 |
| Vercel Pro (2 seats) | $40 | bandwidth ~$0–20 |
| Fly.io: 2× api (HA) + 1× worker, 2 GB each | ~$45–60 | egress ~$5–20 |
| Redis (small managed instance: shared price cache + pub/sub) | ~$10–20 | — |
| Cloudflare (Free is fine; Pro adds managed WAF rules) | $0–25 | — |
| **Codex Growth** (verify) | ~$350 | overage |
| Jupiter paid tier (verify; ~10 RPS) | ~$0–100 | — |
| Helius Developer | $49 | credits |
| Error tracking (Sentry Team) | ~$26 | — |
| Transactional email | ~$0–20 | — |
| **Total** | **~$560–750** | **~$10–60** |

**About 60% of this is market data.** Negotiate it, or cut it with smarter subscriptions.

### Stage 3 — Growth
Assumptions: 50k registered, 8k daily actives, 2k peak concurrent, ~300k trades/day, 3 chains, 500 tracked KOL wallets, 300 monitored X accounts, weekly AI coach for actives.

| Item | Fixed | Usage |
|---|---|---|
| Supabase: larger compute + PITR + 1 read replica | ~$250–450 | ~$20–80 |
| Fly.io: 3–4 api + 2 workers + Redis | ~$200–350 | ~$30–100 |
| Vercel Pro | ~$60 | ~$40–200 |
| Cloudflare Pro/Business | $25–250 | — |
| Market data (enterprise tier, 3 chains) | **~$1,000–3,000 (quote)** | |
| Jupiter higher tier | ~$100–500 (verify) | |
| Helius Business (wallet webhooks) | $499 | credits |
| X API (pay-per-use, curated shared lists) | — | **~$900–2,000** (~$0.005/post read; 300 accounts ≈ 180k posts/mo) |
| LLM for coach summaries (small model) | — | ~$200–500 |
| Observability | ~$100–200 | |
| Crypto payment processor | — | 0.5–1% of revenue |
| **Total** | **~$2,200–5,300** | **~$1,200–2,900** → **≈ $3.4k–8.2k** |

Break-even check: at **$19/mo Pro**, about 180–430 paying users cover Stage 3.

## Final infrastructure recommendation

1. **Providers:** Cloudflare (edge) + Vercel (web) + Fly.io (engine) + Supabase (DB/auth) + Codex (data, pending the bake-off).
2. **Server architecture:** a modular monolith. One TypeScript engine image with `api` and `worker` roles, a stateless web tier and one Postgres.
3. **Database:** Postgres on Supabase.
4. **Initial monthly cost:** about $10–40 in development without paid data, about $400 with it. **About $570–810 at launch.**
5. **At scale:** **about $3.4k–8.2k/month**, dominated by data and X.
6. **Start with exactly:** Cloudflare Free, Vercel Hobby → Pro at launch, Fly.io pay-as-you-go (1 machine, `ROLE=all`), Supabase Free → Pro, free keys for Jupiter, Helius and GoPlus, DexScreener/GeckoTerminal free endpoints for M0, then Codex Growth when M1 needs streaming. GitHub Actions for CI.
7. **Don't pay for these until a number forces it:** AWS, Kubernetes, Kafka, Redis during development (the single dev machine doesn't need it), ClickHouse/Timescale (Postgres is fine past 100M trades with partitioning), multi-region DB, Datadog, Cloudflare Business/Enterprise, Helius Business (wait for wallet tracking), the X API (wait for Phase 3), dedicated RPC nodes, a headless CMS, Auth0/Clerk (Supabase Auth covers it), two market-data providers at once (one plus free fallbacks).

### When to revisit
- PaaS compute above ~$3k/mo → price out AWS ECS/RDS with reserved capacity.
- WebSocket fan-out above ~20k concurrent → consider Cloudflare Durable Objects (with hibernation) as the fan-out layer, keeping ingestion in the engine.
- Enterprise or compliance customers → SOC 2-friendly hosting.
