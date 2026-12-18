-- Win rate the way the extension counts it: per closed trade (round trip, docs/00 #12), and a trade that ended within
-- ±5% of what was put in is breakeven, neither a win nor a loss (the extension's BREAKEVEN). Before, the site counted
-- per coin position (realised > 0), so a +3% round was a win on the site and breakeven in the panel.
-- `closed` is now wins + losses, so wins / closed is the win rate both show.

create or replace function public.practice_board(p_chain text default 'solana')
returns table (
  user_id uuid, rank bigint, pnl_lamports numeric, capital_lamports numeric, return_pct numeric,
  trades bigint, wins bigint, closed bigint
)
language sql stable security definer set search_path = '' as $$
  with s as (
    select a.user_id, a.cash - c.capital as pnl, c.capital,
      (select coalesce(sum(r.rounds), 0)::bigint from public.round_counts(a.id) r) as trades,
      w.wins, w.wins + w.losses as closed
    from public.accounts a
    join public.profiles pr on pr.user_id = a.user_id and pr.is_public
    cross join lateral (
      select coalesce(sum(l.delta), 0) as capital from public.ledger l
      where l.account_id = a.id and l.reason in ('open', 'refill', 'rebuy')
    ) c
    cross join lateral (
      select
        count(*) filter (where tr.received > tr.spent * 1.05) as wins,
        count(*) filter (where tr.received < tr.spent * 0.95) as losses
      from public.trade_rounds(a.user_id, p_chain) tr
      where tr.closed_at is not null and tr.spent > 0
    ) w
    where a.kind = 'practice' and a.chain = p_chain
  )
  select user_id,
    rank() over (order by pnl / nullif(capital, 0) desc nulls last),
    pnl, capital, round(100 * pnl / nullif(capital, 0), 2), trades, wins, closed
  from s
  where trades > 0;
$$;
