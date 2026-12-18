# Competitor and learning-product research (19 Dec 2026)

Web research (WebSearch and page reads; Firecrawl was not installed). Vendor claims are from their own listings, not verified.

## The field
- Memecoin paper-trading tools are mostly Chrome overlays: DryFlip, Simora, Ghost Trade, Aped, Reps, DROVO, PaperFun, Meme Paper, TradingFlow. They compete on terminal coverage and order types (TP/SL, limits, presets).
- None pairs a lesson path with practice on the real terminals. Ghost Trade has points, leaderboards and achievements but gates access behind Discord licence keys.
- DryFlip only simulates its own widget, so the terminal's real buy buttons stay live (Pineify).
- Exchange academies (Binance, Coinbase) are articles plus quizzes; paid "learn and earn" drew farmers and Coinbase ended its programme.
- **Trench's gap:** lesson → mission done on the real terminal → verified ranking, in one loop.

## Ideas, ranked (cheap = static site + Supabase free tier)
1. Extension-verified missions after each lesson, checked against `record-trade` rows. Cheap to moderate. The moat.
2. "Rug or Run" replay drills: a real pump.fun chart plays candle by candle, the user picks buy/hold/sell, then sees what happened. Cheap (candles as static JSON).
3. Weekly leagues of about 30 with promotion and demotion, ranked by return with a minimum trade count. Cheap.
4. Streak freezes earned from lessons, plus calm 7/30/100-day milestones. Cheap.
5. Shareable PnL flex card with a PAPER stamp. **Built 19 Dec** (profile "Flex card" button).
6. Answer-streak bonus in quizzes. Partly built (combo badge).
7. Lessons as about 5 short cards, then the quiz. Content work.
8. Post-trade coach debrief: rule-based mistake tags linking to lessons. Cheap once trades flow.
9. Friend duels and private games from an invite link. Moderate.
10. Live paper-trade feed with follow, FOMO style. Moderate (Supabase Realtime).

## Avoid
- Hearts and lockout timers; allow unlimited retries with explanations.
- Real-money or crypto rewards for quizzes.
- Gated onboarding (licence keys, wallet connects).
- Leaving paper mode easy to confuse with the real buy buttons.
- Raw-PnL-only or streak-only incentives.

## Sources
pineify.app/paper-trading/memecoin-paper-trading-extension · whop.com/joined/dryflip · Chrome Web Store listings for Ghost Trade, Aped, Simora · madeonsol.com/blog/paper-trading-solana-memecoins · bankless.com/read/trading-in-public-with-fomo · binance.com support FAQ on Learn and Earn · brilliant.org/resources/choosing-brilliant/how-brilliant-teaches-math · blog.duolingo.com/duolingo-leagues-leaderboards · blog.duolingo.com/friends-quests · medium.com/inside-kahoot (answer streaks) · fool.com Zogo review · cmegroup.com trading simulator · howthemarketworks.com
