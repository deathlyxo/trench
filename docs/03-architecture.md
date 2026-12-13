# 03 — Technical architecture & simulation engine

> **Superseded in part by [08 — Lean plan v2](08-lean-plan.md)** (13 Dec 2026): the extension replaces our own terminal, streaming data stack and hosting. Kept here for when funding allows.


## 6. Stack

**One language (TypeScript) everywhere, one database (Postgres), one long-running service.** Add pieces only when a measured limit is hit.

| Layer | Choice | Why |
|---|---|---|
| Web app | **Next.js (App Router) + TypeScript** | Server-rendered academy and marketing pages (SEO is a growth channel), client-rendered terminal |
| UI | Tailwind, shadcn/ui, TanStack Query, TanStack Virtual, Zustand (live price store only), Lightweight Charts | Mature and accessible. Virtualised lists keep feeds fast. |
| Engine service | **Node 22 + Fastify + `ws`**, one container image. **Dev/beta: one process does everything (`ROLE=all`).** **Launch: `worker` (ingestion + jobs) writes prices to Redis; 2+ `api` replicas (orders, REST, WebSocket gateway) read from Redis.** | Fills must read the same live prices the ingester writes. Separate machines can't share memory, so Redis arrives exactly when there's more than one machine. A WebSocket gateway needs a long-running process, which serverless can't provide. |
| DB | **Postgres (Supabase)**, Drizzle ORM | Money needs ACID transactions. Supabase adds auth, storage and backups. |
| Auth | **Supabase Auth**: email, Google, X OAuth, Sign in with Solana/Ethereum | Built in, including Web3 sign-in. The engine verifies Supabase JWTs. |
| Jobs | **pg-boss** (job queue stored in Postgres) | No Redis needed until scale-out |
| Pub/sub + price cache | In-process while `ROLE=all`. **Redis** (pub/sub + a hash of latest prices) from the first multi-machine deploy, which is launch. | Don't run infrastructure before a second machine needs it |
| Content | Academy lessons as **MDX in the repo** | Versioned, reviewed in PRs, no CMS cost |
| Validation | **zod** schemas in a shared package used by web and engine | One definition of every payload |
| Tests | Vitest. Property tests for ledger invariants. | Money code must be tested |

### Repo layout

```
apps/web        Next.js site + terminal
apps/engine     Fastify api + ws gateway + worker (same image, ROLE=api|worker)
packages/shared zod schemas, types, fee/slippage maths (pure functions, unit-tested)
content/academy MDX lessons + mission definitions
docs/           this plan
```

A later mobile app would call the same engine REST/WebSocket API with the same Supabase auth. Nothing in this design needs to change for that.

## Market data providers

The data provider is the most important external choice and the biggest cost. **Run a one-week bake-off in M0** before committing.

| Provider | Chains we need | Real-time | Notes | Price (verify) |
|---|---|---|---|---|
| **Codex** (codex.io) | Solana, BNB, **Robinhood Chain** (official docs) | GraphQL subscriptions, webhooks | Covers 16 launchpads including Pump.fun and Four.meme; holders, wallets. **Leading candidate: one provider for all three chains.** | Third-party listings: free tier ~10k req/mo; Growth from ~$350/mo with WebSockets |
| **Birdeye** | Solana strong; BNB yes; Robinhood unconfirmed | WebSocket (prices, txs, OHLCV, wallets) | Usage priced in compute units. Third-party sources say WebSocket needs the Business tier. | Contact sales for WebSocket pricing |
| **GeckoTerminal** (CoinGecko) | All three (network id `robinhood`) | No streaming on free tier | OHLCV, pools. Good fallback. | Free tier rate-limited; paid via CoinGecko API plans |
| **DexScreener** | All three | No | Pairs only. Doesn't list curve-stage launchpad tokens on Robinhood. | Free, rate-limited |
| **Helius** (Solana RPC) | Solana | WebSocket/LaserStream, webhooks | For our own on-chain reads (pump.fun curve state, payment verification) and P3 wallet webhooks | Free / $49 / $499 / $999 per month |
| **Jupiter Swap API** | Solana | — | **Execution quotes** (routes through Pump.fun curve and AMM) | Free key 1 RPS; paid tiers 10–150 RPS |
| **GoPlus** | Solana (beta), BSC, EVM | — | Token security: honeypot, mint and tax flags | Free tier available |

**Licensing check:** before choosing, confirm in writing that the plan allows **displaying data to end users** (redistribution). Several data APIs forbid it on lower tiers.

### How data flows (cost control is built in)

```
Codex WS ──► worker: ingest ─┬─► price + pool-reserve cache (memory; Redis from launch) ──► api: fills, exit values
 (only tokens someone        ├─► api ws gateway ──► browsers (coalesced to ≤1 msg/s per token)
  is viewing or holding)     ├─► Postgres: tokens, safety flags, 1-min candles for held tokens
                             └─► replay recorder: tick data for curated tokens (object storage)
Discovery lists ◄── polled every 2–5 s and shared across all users (one call, not per user)
Jupiter quote  ◄── called ONLY at order time (fills). Previews and exit values use local maths.
```

- **Reference-counted subscriptions:** subscribe upstream to a token only while at least one user has it open or holds it. Drop the subscription 60 seconds after the last viewer leaves.
- **Caps:** a maximum number of subscribed tokens per socket, sockets per user and sockets per IP, plus a **global cap on upstream subscriptions** with LRU eviction of view-only tokens. This stops one user from driving the paid data bill.
- **Exit values and quote previews are computed locally** from pool reserves (constant-product AMM) or bonding-curve state, not with Jupiter calls. 5k open positions refreshed every 30–60 s would be ~100+ quote requests a second.
- **Positions held while nobody is online** get a 1-minute poll so P&L and rug detection stay current.
- **Dev data budget:** Codex's free tier (~10k requests/month) can't sustain discovery polling. In M0 use DexScreener and GeckoTerminal free endpoints plus Helius free RPC for development, and move to a paid Codex plan when M1 starts real-time work.

## Database schema (MVP)

All money values are `numeric(38,0)` in **base units** (lamports, token atoms). Never floats.

```sql
-- identity
profiles(user_id uuid pk → auth.users, handle citext unique, avatar_url, bio, is_public bool, created_at)

-- seasons & accounts
seasons(id, starts_at, ends_at, starting_lamports, max_rebuys)
accounts(id, user_id, chain text, kind text check (kind in ('practice','ranked')),
         season_id null, cash numeric(38,0) not null check (cash >= 0),
         rebuys int default 0, refill_available_at, created_at,
         unique nulls not distinct (user_id, chain, kind, season_id))  -- Practice has NULL season; without this, duplicates slip in

-- append-only ledger; accounts.cash is a cache of sum(delta)
ledger(id bigserial, account_id, delta numeric(38,0), reason text  -- 'trade','fee','refill','rebuy','season_start'
       , trade_id null, created_at)

-- market
tokens(id, chain, address, symbol, name, decimals, launchpad, created_on_chain_at,
       safety jsonb, safety_checked_at, unique(chain,address))

-- trading
trades(id uuid pk, account_id, token_id, side text, idempotency_key text, unique(account_id, idempotency_key),
       qty_atoms numeric, native_lamports numeric, fee_lamports numeric, priority_fee_lamports numeric,
       price_usd numeric, slippage_bps int, latency_ms int, status text,  -- 'pending','filled','failed_slippage','failed_honeypot','failed_stale'
       quote jsonb,         -- provider quote snapshot used for the fill (audit)
       context jsonb,       -- mcap, liq, age_s, chg_5m, chg_1h, top10_pct, safety flags, panels_viewed[]
       created_at)
positions(account_id, token_id, qty_atoms, cost_lamports, realised_lamports, opened_at, updated_at,
          primary key(account_id, token_id))

-- academy & coach
lesson_progress(user_id, lesson_slug, status, quiz_score, completed_at, primary key(user_id, lesson_slug))
mission_progress(user_id, mission_id, status, trade_id null, completed_at)
insights(id, user_id, rule_id, trade_id null, severity, payload jsonb, created_at, dismissed_at)

-- compete
standings(season_id, account_id, return_bps, max_drawdown_bps, trades, rebuys, rating, rank, computed_at)
equity_snapshots(account_id, at, equity_lamports)   -- hourly; feeds drawdown and charts

watchlist(user_id, token_id, primary key(user_id, token_id))
```

**Row-level security: deny all client writes on every table by default.** Browsers may *read* their own rows (and public profiles and standings) directly through Supabase. **Every write goes through the engine** using the service role. That includes `lesson_progress`, `mission_progress`, `insights` and `equity_snapshots`: quizzes and missions are graded server-side, because passing Boot Camp is what unlocks Ranked. The one exception is a narrow update policy on the user's own `profiles` row, limited to handle, avatar, bio and `is_public`. A CI test tries forbidden writes with a user JWT and must fail on every one.

Phase 2+ tables: `follows`, `achievements`, `user_achievements`, `subscriptions`, `invoices`, `payments` (in a separate `billing` schema), `tracked_wallets`, `wallet_events`, `x_accounts`, `x_posts`.

## 7. Simulation engine

### Order lifecycle

```
client ── POST /orders {account_id, token, side, amount, max_slippage_bps, speed, idempotency_key}
  1. auth: JWT → user owns account; rate limit (e.g. 5 orders/10 s/user)
     INSERT trades(status='pending') ON CONFLICT (account_id, idempotency_key) → return that row, stop
       -- key is scoped to the account, and claimed BEFORE the wait, so a retry never quotes twice
  2. validate (zod); token tradable? (known token, not delisted, price feed fresh < 5 s, else 'failed_stale')
     mint check (cached per token, re-read on chain at first trade): freeze authority, Token-2022 transfer hook,
       permanent delegate, transfer fee → flags. Ranked: refuse buys of flagged tokens.
  3. simulated latency: wait L = base(speed) + jitter   // Normal ≈ 800–1500 ms, Fast ≈ 300–600 ms, Turbo ≈ 100–250 ms
  4. quote at T+L for the exact size: Jupiter quote (Solana); EVM: pool reserves (Uniswap v2/v3/v4) — Phase 2
     fallback: constant-product estimate from live reserves
     **own-impact adjustment:** price the order as if this account's existing paper position were already in the pool
       (buy cost = curve_cost(position + amount) − curve_cost(position); sells mirror it), so splitting orders can't dodge impact
  5. checks:
       - resulting position > 10% of pool liquidity → reject
       - out < min_out (from max_slippage_bps vs the preview quote) → 'failed_slippage', charge priority fee only (as on chain)
       - sell on a honeypot / frozen / transfer-hooked token → 'failed_honeypot'
       - apply token transfer fee if flagged
  6. fill = quote.out − platform fee (1%, mirrors typical terminal fees) − network fee − priority fee(speed)
  7. one DB transaction:
       SELECT … FROM accounts WHERE id=$1 FOR UPDATE     -- serialises orders per account
       check cash / position sufficient
       UPDATE trades SET status='filled', quote, context … WHERE id = pending row
       INSERT ledger rows; UPDATE accounts.cash; UPSERT positions (avg-cost basis)
  8. emit 'trade' event → ws push to user, coach rules job
```

Charging fees and priority fees, letting transactions fail and making speed cost money **teaches real behaviour**. Users learn why a 1% slippage setting fails on a pump, and why priority fees exist.

### Pricing and valuation

- **Mark value** = qty × live price.
- **Exit value** = what selling the full position would return, computed locally from live pool reserves or curve state (refreshed every 30–60 s for held tokens). Tokens flagged as honeypot, frozen or transfer-hooked are valued at **0**. The UI shows both mark and exit value; the gap between them *is* the lesson about liquidity. **Leaderboards use exit value only.**
- **Season close:** at the season's fixed end time, every open Ranked position is valued at exit value and the standings freeze.
- **Realised P&L** uses average cost: on a sell, `realised += proceeds − cost × (qty_sold / qty_held)`.
- **Rugs**: when liquidity is pulled, quotes return about zero and exit value collapses. No special case is needed.
- **Pump.fun curve tokens**: Jupiter routes the bonding curve. For a fallback, compute from the curve's virtual reserves read through RPC.

### Known limit (be honest about it)

Paper orders don't move the real market. The own-impact adjustment makes *you* pay for your own size, but other traders don't react to your buys. Mitigations: **cap total position at 10% of pool liquidity**, cap Ranked positions at 25% of equity, and exclude tokens below a liquidity and age floor from Ranked. Tell users about this limit in the academy.

### Behaviour engine rules (MVP)

These run when a trade closes and in a nightly batch. Each produces an insight with a severity, evidence numbers and a linked lesson.

| Rule | Trigger (tunable) | Lesson |
|---|---|---|
| FOMO entry | Bought after the token rose >100% in the prior 1h, or within 10% of its 1h high | Entries & timing |
| Oversized | Position >20% of account equity | Position sizing |
| Skipped checks | Bought without opening Holders/Info, or with liquidity <$10k | Reading a token |
| Risky token | Bought with a red safety flag (mint authority on, top-10 >50%, dev sold) | Scams & rugs |
| Paper hands | Sold a winner that rose a further 100% within 1h of the exit (nightly counterfactual) | Exits |
| Bag holding | Held a position down more than 50% for more than 24h | Cutting losses |
| Churn | More than 8 different tokens traded in 1h | Overtrading |
| Revenge | Next trade within 5 min of a loss, sized at more than 1.5× the losing trade | Psychology |
| Slippage leak | Total fees and slippage above 15% of gross P&L this week | Execution costs |

The weekly summary aggregates them: "3 FOMO entries cost you 1.8 SOL this week; your median entry was +140% from the 1h low."

### Season Score and Trench Rating

- **Ranked equity** = cash + Σ exit value of positions, where a failed sell quote counts as 0. The worker snapshots it hourly into `equity_snapshots`, and every 10 minutes for the top 500 accounts.
- **Season return** `R = (equity − capital_in) / capital_in`, where `capital_in = bankroll × (1 + rebuys)`
- **Max drawdown** `D` = largest peak-to-trough fall in equity snapshots this season (0–1)
- **Season Score** = `R − 0.5 × D`. This is the leaderboard sort key. It is deliberately simple so users can understand and reproduce it. Tune the weight after beta.
- **Eligibility:** at least 10 closed trades, Ranked identity checks passed, no flags open in the abuse review queue.
- **Trench Rating** (Phase 2): an Elo-style number carried across seasons, updated from season percentile. Rebuys and the abuse queue apply penalties. It isn't shown until it's built.

### Integrity invariants (tested)

1. `accounts.cash = Σ ledger.delta` for every account (nightly check plus property tests).
2. `cash ≥ 0` and `positions.qty ≥ 0` (CHECK constraints).
3. Concurrent orders on one account never double-spend (test: 50 parallel buys against a balance that covers 10).
4. Every filled trade has a stored quote snapshot.
5. Prices come only from the server. No client-supplied price is ever accepted.
6. No trade stays `pending` for more than 30 s. A sweeper marks stuck rows `failed_stale` (covers crashes during the latency wait).

## Real-time

- **Browser ↔ engine WebSocket**, authenticated by sending the Supabase JWT in the first message. The server pushes: price ticks (coalesced to 1/s per token), the user's own fills, mission progress, notifications.
- One `api` instance handles about 5–10k idle sockets. Past one instance, put Redis pub/sub between the worker and the gateways and use sticky-free fan-out (every gateway subscribes to the channels its clients need).
- **Why not Supabase Realtime for prices?** Its pricing is per message delivered. 1,000 concurrent users × 1 tick/s × 8 h/day ≈ 860M messages a month, which is far beyond the included quota. A $30 machine handles that load. Use Supabase Realtime only for low-volume events if at all.
