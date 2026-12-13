# 08 — Lean plan v2: browser extension + social HQ

**Status: current plan (13 Dec 2026).** This replaces the built-in terminal, the real-time data stack and the hosting setup in [02](02-ux.md), [03](03-architecture.md) and [04](04-infrastructure.md). The economy (seasons, Ranked/Practice, rebuys), academy, coach rules, risks and the payment design for later still apply.

## The idea

Users browse real terminals and token pages (GMGN, Axiom, Pump.fun, DexScreener). Our **browser extension** opens a side panel that reads which token they're looking at and lets them **paper buy and sell** it. Every paper trade is executed and recorded **on our server**, and it shows up on our website (**HQ**): profile, P&L, leaderboard, feed, crews, academy and coach.

We stop building charts, discovery lists, live price streaming and terminal skins. The real sites already do that for free.

## The honest catch: the extension already exists

A search on 13 Dec 2026 found at least six free extensions doing exactly this: **[DryFlip](https://dryflip.com/)** (14+ terminals, DexScreener prices), **[Simora](https://chromewebstore.google.com/detail/simora-paper-trader/chjhmhbpnnohcdafkdjklconpielhcld?hl=en)** (fills with delay, slippage, fees), **[MockApe](https://chromewebstore.google.com/detail/mockape/kmlclnidhjffjaeoakjabekpcodimlcn?hl=en)**, **[papertra.de](https://www.papertra.de/)** (stores balances in the browser), **[Klux](https://klux.app/)** (journal) and **[Reckon Trades](https://chromewebstore.google.com/detail/lncohkklejghcbbpccicnijcgjddjgec)**. I took these features from their listings and didn't test the extensions.

That's good news and bad news:
- **Good:** the approach is proven. People use it, and DexScreener's free data is enough to run it.
- **Bad:** "paper trade on Axiom" is a commodity. **Nobody switches extensions for the extension.** They switch for what's behind it.

So **the extension is the free on-ramp. The HQ is the product.** What we have that they mostly don't:

| Our edge | Why the others can't easily copy it |
|---|---|
| **Server-verified trades** | Extensions that keep balances in the browser can be edited, so their P&L and any leaderboard can't be trusted. Ours can. |
| **Fair competition** | Seasons, equal bankrolls, exit-value scoring, Clean/Open boards ([05](05-economy-monetisation.md#1-virtual-economy)) |
| **Coach** | Feedback on each trade, shown in the side panel *at the moment of the trade* and in a weekly report |
| **Academy with missions** | Lessons you complete by trading through the extension |
| **Social layer** | Crews, verifiable calls, a feed, trade cards. This is what brings people back. |

## What changes

| | v1 | v2 |
|---|---|---|
| Trading UI | Our own terminal + skins | **Side panel extension** on the real sites |
| Market data | Codex streaming (~$350+/mo) | **DexScreener free API** + Jupiter free key + Helius free RPC. Fetched at trade time plus a 5-min valuation job. |
| Engine | Long-running Node service, WebSockets, Redis | **Supabase Edge Function** + one Postgres function. No servers to run. |
| Website hosting | Vercel + Fly.io | **Cloudflare Pages** (free, commercial use allowed) |
| Chains | Solana first, EVM in Phase 2 | DexScreener covers Solana, BNB and Robinhood Chain the same way, so **multi-chain is nearly free**. Launch with Solana, add the others when parsers and fees are tested. |
| Focus | Terminal realism | **Social + learning** |
| Monthly cost | $570–810 at launch | **~$1–2 in beta, ~$26 at launch** |

## How the extension works

- **Chrome Manifest V3, Side Panel API.** The panel reads the active tab's URL and pulls out the token or pair address with a per-site pattern. For example `gmgn.ai/sol/token/<mint>`; Axiom URLs carry a pair address, which we resolve to the token through DexScreener's pairs endpoint. Exact URL formats get checked in week 1.
- **We don't inject anything into the real sites at launch.** Reading the URL only means far less breakage when those sites change their layout. It also means no paper button ever sits next to a real Buy button, so nobody clicks the wrong one. An inline quick-buy can come later, styled so it can't be mistaken for the real button.
- **Site patterns live in a remote JSON config** (data, not code). When GMGN changes its URLs, we update a file instead of waiting on store review. Chrome policy forbids remote *code*, not remote config.
- **Permissions:** only the host patterns we support, plus `sidePanel` and `storage`. Fewer permissions mean faster store approval and more user trust.
- **Sign-in:** the user logs in on our site, and the site passes the Supabase session to the extension through `externally_connectable` messaging limited to our domain. Everything is stored in `chrome.storage.local`.
- **Panel contents:** token name, price, liquidity and market cap; safety flags; Buy and Sell presets; slippage and speed; the open position with mark and exit value; a coach tip ("Your 1 SOL is 9% of this pool, so expect roughly 9% price impact"); the current mission.
- **Browsers:** Chrome first. Edge, Brave and Arc run Chrome extensions as-is. Firefox needs a small port. Extensions are **desktop only**; the HQ site works on phones for the social and academy parts.
- **Start with public pages:** support **GMGN, Pump.fun and DexScreener first**, because beginners can browse them with no account. Add Axiom and others once the core works.

## Order flow (no long-running server)

```
side panel ── POST /functions/v1/place-order {account_id, chain, token, side, amount, max_slippage_bps, speed, idempotency_key}
  Edge Function (Deno):
   1. verify JWT; rate limit (per user, using a counter row)
   2. claim idempotency key: insert trades(status='pending') — unique (account_id, idempotency_key)
   3. wait the simulated latency (waiting doesn't consume CPU time)
   4. fetch DexScreener pair data (price, liquidity, mcap, age, 5m/1h change, buys/sells) — cached 2 s per token
      Solana: Jupiter quote with a free key while under its rate limit; otherwise constant-product maths from liquidity
      safety: cached mint check (Helius free RPC) + GoPlus free API
   5. compute the fill: own-impact, 10% pool cap, slippage limit, honeypot → fail, fees
   6. rpc fill_order(...)  ← Postgres function, SECURITY DEFINER: row lock, ledger, positions, context snapshot, all in one transaction
```

**The page's displayed price is never trusted.** The extension is untrusted, like any client. The server fetches the price itself.

Valuing held positions: `pg_cron` runs every 5 minutes, calls a function that batch-fetches DexScreener for every held token (up to 30 addresses per call), updates prices and writes equity snapshots for leaderboards.

The schema, ledger, invariants and coach rules stay as in [03](03-architecture.md#database-schema-mvp). Delete only the parts about WebSockets, Redis and the engine service.

## HQ: the site people come back to

Next.js with **static export**, hosted on Cloudflare Pages. All data comes from Supabase directly in the browser, with RLS read policies; writes only go through functions. Academy lessons are MDX and pre-rendered, which keeps them good for search. Profiles use client-side routes (`/u/<handle>` rewritten to one page).

### The retention loop

```
daily mission + streak ─► trade via extension ─► instant coach tip in panel
        ▲                                              │
        │                                              ▼
 crew battle / weekly sprint ◄── feed: trade card, reactions ◄── report card + lesson link
```

### Social features (all cheap: they're just Postgres tables + RLS)

| Feature | What it is | Why it brings people back |
|---|---|---|
| **Profiles** | Season Score, P&L calendar, badges, best trades | Identity, something to show off |
| **Follow + feed** | Opt-in auto-posts of your trades ("aped 0.5 SOL into $X at $80k mc"), with reactions | Watching friends trade |
| **Trade cards** | A shareable image of a closed trade (rendered in the browser, so no server cost) | Free marketing on X and Telegram |
| **Calls** | Post a token call *before* you buy. Performance is tracked automatically from real prices, so you get a verifiable record. | Teaches conviction and timing. Reproduces how real KOL culture works, but honestly. |
| **Crews** | Teams of 3–10 with a crew leaderboard and weekly crew battles | Social obligation is the strongest retention mechanic there is |
| **Weekly sprint** | A fresh weekly board with a theme ("max 5 trades", "no tokens under 1h old") | A new reason to come back every Monday |
| **Missions + streaks** | 3 daily tasks tied to lessons ("check holders before buying") | Turns learning into a daily habit |
| **Email digest** | Weekly coach report + crew results (Resend free tier) | Wins back people who drifted away |

## Cost

| Item | Beta | Public launch | Note |
|---|---|---|---|
| Supabase | $0 (Free) | **$25 (Pro)** | Free: 500 MB DB (~400k trades with context), pauses after 7 days idle, **no backups**. Go Pro at public launch for backups. |
| Cloudflare Pages + DNS | $0 | $0 | |
| Domain | ~$1/mo | ~$1/mo | |
| Chrome Web Store developer account | $5 once | — | |
| DexScreener, Jupiter key, Helius, GoPlus | $0 | $0 | Free tiers. Watch the rate limits (below). |
| Email (Resend) | $0 | $0–20 | Free tier ~3k emails/mo |
| **Total** | **~$1–2/mo** | **~$26–46/mo** | |

**Where the free tiers break first:**
1. **DexScreener: about 300 requests/min** (third-party figure) shared by all users. A 2 s cache per token and batched valuation get you to roughly 2–3 orders/second sustained. Past that, consider paid data.
2. **Jupiter free key, 1 RPS.** The fallback is constant-product maths, which is less accurate on bonding-curve tokens. A paid key is the first upgrade worth buying.
3. **Supabase 500 MB.** Already covered by Pro at launch.

Treat "the free tier broke" as a good sign: it means people are using it.

## Build plan (small team, no budget)

| Weeks | Deliverable |
|---|---|
| 1–2 | Supabase schema, `fill_order` Postgres function with ledger invariant tests, `place-order` Edge Function, URL parsers for GMGN, Pump.fun and DexScreener |
| 3–5 | Extension side panel (buy/sell, position, coach tip), sign-in linking; HQ portfolio, trade history, profile |
| 5–7 | Seasons + Clean/Open boards + weekly sprint; Boot Camp lessons with missions; coach rules v1 + report card |
| 7–9 | Follow/feed/reactions, trade cards, calls, crews, daily missions + streaks, email digest |
| 9–10 | Chrome Web Store submission (allow 1–2 weeks for review), closed beta, security review |
| ~11 | Public launch |
| Later, when there's money or traction | Axiom + more sites, BNB/Robinhood Chain, Pro tier (AI coach, advanced analytics), payments ([05](05-economy-monetisation.md#4-crypto-payments)), KOL wallets |

## New risks with this approach

| Risk | Mitigation |
|---|---|
| **Crowded market** (6+ free competitors) | Compete on HQ: trusted leaderboards, coach, crews and calls. Don't compete on extension features. |
| **Terminals change URLs or block extensions** | Read URLs only (no page injection) with remote config. Support several sites, so no single site can kill us. |
| **Trademarks** | Don't put "GMGN" or "Axiom" in the extension's name or logo. "Works on…" in the description only, which is common practice; confirm with a lawyer. |
| **Users confuse paper and real money** while sitting on a real trading site | Panel always labelled "PAPER" with its own colour. Never inject near the real Buy button. Onboarding says plainly: "You never need to deposit anywhere to use this." |
| **We send beginners to real trading sites** | Start with public, account-free pages (DexScreener, Pump.fun). No affiliate links. Risk warnings in the academy. Same compliance position as [06](06-risks.md). |
| **Chrome Web Store rejection or delisting** | Minimal permissions, a clear single purpose, a privacy policy, and no remote code. Firefox listing as a backup channel. |
| **Data from free APIs can be wrong or stale** | Reject orders when data is stale. Show the data source and time in the panel. |
