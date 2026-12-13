# 01 — Product

## 1. Product analysis

### Who it is for

| Segment | Job to be done | What they need from us |
|---|---|---|
| **Curious newcomer** (largest group) | "I keep seeing memecoin wins on X. I want to try without losing money." | A guided first trade in under 5 minutes, plain-language terms, safety lessons |
| **Burned beginner** | "I lost real money. I want to know what I did wrong." | Behavioural feedback, risk management, scam recognition |
| **Active degen** | "I want to test a strategy or a new terminal without paying for it." | A fast, dense terminal, realistic fills, a leaderboard to show skill |
| **Creator / community lead** | "I want my community to compete and learn." | Private leagues, shareable results (Phase 2+) |

### Where the value is

- **Safe practice with real conditions.** It only teaches if the simulation punishes what real markets punish: chasing pumps, buying illiquid tokens, ignoring holder concentration. So **realistic execution is a product feature, not an implementation detail** ([03 §7](03-architecture.md#7-simulation-engine)).
- **Learning from your own mistakes.** We hold every trade with its full market context, which no real terminal can do. That data is the main competitive advantage.
- **Status.** A fair, skill-based leaderboard gives people a reason to come back and share.

### What is missing from the brief

1. **A retention loop.** The brief lists features but no reason to return daily. Proposed loop: *season standing → daily missions → trade → report card → lesson → back to the terminal.*
2. **A reason to buy beyond tools.** Most real terminals are free and earn from trading fees. We have no fees to earn, so subscriptions must sell *insight* (analytics, coaching, tracking), not *access to trading*.
3. **A metric for "competent trader".** Define it early, because it drives the graduation exam and the leaderboard. MVP: **Season Score** (return penalised by drawdown, valued at exit value; defined in [03](03-architecture.md#season-score-and-trench-rating)). Phase 2: **Trench Rating**, a persistent rating across seasons that also weighs position sizing and the share of trades that passed the safety checklist.
4. **Trust and safety for a crypto audience.** Fake "official" accounts, scam DMs to users and phishing via token names. See [06](06-risks.md).
5. **Content operations.** The academy needs an owner and a publishing cadence. Lessons live as MDX files in the repo, so they are reviewed like code. No CMS for now.

### Competitive position

| Product type | Examples | They have | We add |
|---|---|---|---|
| Real trading terminals | Photon, Axiom, BullX, GMGN | Speed, real money, fee revenue | Zero-risk practice, teaching, feedback |
| Launchpads | Pump.fun, Four.meme | Token creation, the curve | Explaining *why* curves behave as they do; simulated launches |
| Screeners | DexScreener, Birdeye | Data | Turning data into decisions with a checklist and a coach |
| Paper-trading apps (stocks/CEX) | Many | Fake money | Memecoin-native realism: bonding curves, rugs, priority fees |

## 2. Feature architecture

Seven modules on one shared core. Each module only talks to the core, so modules can ship in any order.

```
                    ┌──────────────────────────────────────────────┐
                    │                   CORE                        │
                    │  Identity · Accounts & ledger · Market data   │
                    │  Simulation engine · Event log (trades+ctx)   │
                    └──────────────────────────────────────────────┘
        ▲            ▲             ▲             ▲            ▲           ▲
  ┌─────┴────┐ ┌─────┴─────┐ ┌─────┴─────┐ ┌─────┴────┐ ┌─────┴────┐ ┌────┴─────┐
  │ Terminal │ │ Discover  │ │ Academy & │ │ Compete  │ │ Social   │ │ Intel    │
  │ + skins  │ │ (scanner) │ │ Coach     │ │ seasons, │ │ follows, │ │ KOL      │
  │          │ │           │ │           │ │ boards   │ │ feed     │ │ wallets, │
  │          │ │           │ │           │ │          │ │          │ │ X monitor│
  └──────────┘ └───────────┘ └───────────┘ └──────────┘ └──────────┘ └──────────┘
     MVP          MVP           MVP           MVP         Phase 2      Phase 3
                                                    Billing: Phase 2 (gates Pro/Elite features)
```

How they connect:

- **Terminal → Core:** places orders. The engine fills them from live quotes and writes trades **with a context snapshot** (market cap, liquidity, age, recent price change, holder concentration and safety flags at the moment of entry, plus which info panels the user opened).
- **Academy & Coach ← Event log:** rules read trades and context, produce insights, and each insight links to a lesson. Lessons end in **missions** that the engine checks against real trades ("buy a token with liquidity above $20k using at most 5% of your balance").
- **Compete ← Accounts:** seasons create Ranked accounts. A job computes standings from the ledger.
- **Discover → Terminal:** discovery lists are the entry point to token pages. The safety checklist on each token page comes from the same token-risk data.
- **Social (P2)** publishes the event log (opt-in) as feeds and public profiles.
- **Intel (P3)** imports real wallet activity in the same trade shape, so "shadow a KOL" can reuse the simulation engine.
- **Billing (P2)** only toggles entitlements. It never touches virtual balances.

## 3. MVP

**Goal:** a newcomer can sign up, make a guided first trade on a live Solana token, keep trading with realistic fills, get feedback on their trades, finish Boot Camp and appear on a season leaderboard.

### In the MVP

| Area | Scope |
|---|---|
| Auth | Email magic link, Google, X OAuth, Sign in with Solana. No wallet needed. |
| Profile | Handle, avatar, bio, stats card, public/private toggle |
| Accounts | One Practice account (3 instant refills in week 1, then a 24h cooldown) + one Ranked account per monthly season, with rebuys (see [05](05-economy-monetisation.md#1-virtual-economy)) |
| Market data | Solana: new/trending/graduating lists, token page, chart, recent trades, holders summary, safety flags |
| Engine | Market buy/sell, real quote-based fills, fees, priority-fee "speed" setting, simulated latency, slippage limit, failed txs, positions, realised/unrealised P&L, history |
| Terminal | 2 layouts (Lite, Scope), quick-buy presets, ⌘K search, one watchlist |
| Academy | Boot Camp: 8–10 lessons with missions, glossary tooltips, guided first trade |
| Coach | Rule-based report card on each closed trade, weekly summary (see the rules in [03](03-architecture.md#behaviour-engine-rules-mvp)) |
| Stats | Return, win rate, average hold time, max drawdown, best/worst trade, P&L calendar |
| Leaderboard | Season Score on exit value (Ranked). "Clean" board (no rebuys) + "Open" board. Weekly sprint view from each account's start-of-week equity. Minimum 10 closed trades. |
| Emails | Weekly coach summary, season recap (free tier included) |
| Safety | Persistent "PAPER" labelling, disclaimers, 18+ gate, rate limits, Turnstile on signup |

### Not in the MVP, and why

| Deferred | Until | Reason |
|---|---|---|
| BNB, Robinhood Chain | Phase 2 | One EVM milestone covers both |
| Limit orders, take-profit/stop-loss | Phase 2 | Needs a price-watcher worker. Market orders teach the basics. |
| Follows, feed, friends | Phase 2 | Needs a user base first |
| Achievements beyond a few starter badges | Phase 2 | Cosmetic |
| AI coach, replays | Phase 2 | Rules first. Start *recording* replay data in the MVP. |
| Payments, tiers | Phase 2 | Nothing to sell yet |
| KOL wallets, X monitor, alerts | Phase 3 | Expensive data, needs curation |
| Simulated launches | Phase 4 | Nice to have |
| Mobile app | Not planned | Website first, per the brief. The engine API is plain REST + WebSocket, so an app can reuse it later. |

## 4. User journey

| Stage | Moment | What they see/do | Goal metric |
|---|---|---|---|
| 0 Arrive | Landing page / shared trade card | "Trade the trenches with fake money. Real prices." Live ticker of real tokens. | Signup rate |
| 1 Sign up | 30 seconds | Google / X / email / wallet. Confirm 18+. 3-question placement: experience, goal, preferred style | Signup → first trade |
| 2 First trade | Under 5 min, guided | Coach overlay picks 3 live tokens, explains market cap, liquidity and holders in one line each. User buys 0.1 paper SOL, sees the fee and slippage breakdown, sells, gets a first report card. Badge: "First Blood". | % who complete |
| 3 Boot Camp | Days 1–7 | Short lessons, each ending in a live mission. Advanced terminal panels unlock as lessons are completed (or with a "show everything" toggle for experienced users). | Lessons completed per user |
| 4 Ranked entry | After Boot Camp, **or immediately by passing a 5-min placement test** (for experienced traders) | Signs in with Google, X or a wallet if they used email only. Joins the current season with the standard bankroll and appears on this week's sprint board straight away, so a late join is still a fair race. | Ranked participation |
| 5 Daily loop | Ongoing | Discover → safety checklist → trade → report card → suggested lesson → leaderboard check | D7 / D30 retention |
| 6 Weekly | Every Monday | Weekly coach summary: top 3 habits to fix, with numbers | Opens of the summary |
| 7 Season end | Monthly | Recap card (shareable, also emailed), badges, final placement | Shares, re-entry |
| 8 Graduation | After ≥2 seasons | **Trench Licence** exam: practical criteria (positive risk-adjusted return over 2 seasons, drawdown under a set limit, ≥90% of trades passed the safety checklist, all core modules done) + a written quiz. Unlocks a "Before you trade for real" module on wallet security, scams, sizing and tax. | Licence holders |

## 8. Unique features

Ranked by learning value divided by build cost:

1. **Realistic fills** (MVP). Quote-based fills, honeypot sells that fail, rugs that go to zero, a priority-fee setting that changes your fill latency. *"You lost 0.04 SOL to slippage because you bought 6% of the pool."*
2. **Trade report card** (MVP). Every closed trade is graded against the checklist with a one-line why.
3. **Mark value vs. exit value** (MVP). Portfolio shows both "worth at price" and "what you'd actually get selling now". This teaches liquidity better than any article.
4. **"What if" counterfactuals** (P2). "If you'd held 1 more hour: +180%. If you'd sold at your first +100%: +92%." Measures exit quality.
5. **Trench Replays** (P2). Replay curated historical launches at 10× speed, flight-simulator style: famous runners, famous rugs, with known outcomes. These make lessons repeatable and gradeable, which the live market can't. They need tick data recorded from the MVP onward.
6. **Shadow a KOL** (P3). Mirror a public wallet in paper mode *with your realistic latency* and see how much of their edge you would actually have captured.
7. **Duels** (P2). 1v1 on the same token over the same window, best exit wins.
8. **Season Score → Trench Rating and Licence** (MVP score, P2 rating and licence). A skill measure that can't be bought.
9. **Launch Lab** (P4). Launch a token on a simulated bonding curve and watch simulated bots snipe it. Teaches how launches get farmed.

## 9. Roadmap

Assumes 2–3 full-stack developers and 1 designer. Weeks are elapsed time and overlap.

| Milestone | Weeks | Deliverable | Exit criteria |
|---|---|---|---|
| **M0 Foundations** | 1–2 | Monorepo, CI, Supabase project, auth, design tokens, **data provider bake-off** (Codex vs Birdeye on new pump.fun tokens: latency, coverage, cost) | Signed-in user sees a live token price |
| **M1 Market** | 3–6 | Discover lists, token page, chart, trades tape, safety flags, WebSocket price streaming | Page shows a token under 60s old with live price |
| **M2 Engine** | 5–9 | Quotes, fills, fees, latency, ledger, positions, P&L, history, portfolio; replay data recorder | 1,000 concurrent simulated trades with no ledger drift (invariant test) |
| **M3 Academy v1** | 8–11 | Boot Camp lessons and missions, glossary, guided first trade, rule-based coach | A new tester completes the guided first trade unaided |
| **M4 Compete** | 10–13 | Seasons, Ranked/Practice, leaderboard, profiles, stats | Season rollover runs cleanly in staging |
| **M5 Harden & beta** | 13–16 | Load test, security review, legal pages, analytics, closed beta (100–300 users) | No P1 bugs for 2 weeks. Signup → first trade above 60%. |
| **Launch** | ~16 | Public launch | |
| **Phase 2** | Months 5–8 | Robinhood Chain + BNB, limit/TP/SL, follows/feed/public profiles, achievements, counterfactuals, replays, AI weekly coach, **billing + Pro** | First paying users |
| **Phase 3** | Months 8–11 | KOL wallet tracker, rankings, alerts, X monitor (Elite), advanced scanner | Elite tier live |
| **Phase 4** | Month 11+ | Launch Lab, competitions/leagues, more skins, more courses | |

### Dependencies that change the order

- The **coach** needs trade context captured from M2. That is non-negotiable in the MVP.
- **Replays** (P2) need tick recording from M2. Recording is cheap; data you didn't record is gone.
- **Billing** (P2) needs features worth paying for, so it ships alongside Pro analytics, not before.
- **KOL tracking** (P3) needs the EVM work (P2) if you want KOLs on all chains. It can launch Solana-only.
- **Leaderboard integrity** needs seasons. Ship them together (M4), never a leaderboard on refillable accounts.
