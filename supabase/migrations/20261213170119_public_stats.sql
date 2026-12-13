-- Public, read-only stats for the HQ site: the practice leaderboard and public profiles.
-- Browsers can't read other users' accounts or trades (RLS), so these SECURITY DEFINER functions expose
-- only what a public profile shows: handle, stats and filled trades. Never user ids, never private profiles.

-- P&L = cash − money put in (opening balance + refills + rebuys). Open positions count as 0 until sold:
-- it needs no price feed and can't be gamed by holding losers.
-- shortcut: switch to exit-value equity (docs/05) once the 5-minute valuation job exists.
-- shortcut: scans every practice account per call; materialise it when there are ~10k+ accounts.
create function public.practice_board()
returns table (
  user_id uuid, rank bigint, pnl_lamports numeric, capital_lamports numeric, return_pct numeric,
  trades bigint, wins bigint, closed bigint
)
language sql stable security definer set search_path = '' as $$
  with s as (
    select a.user_id, a.cash - c.capital as pnl, c.capital,
      (select count(*) from public.trades t where t.account_id = a.id and t.status = 'filled') as trades,
      (select count(*) from public.positions p where p.account_id = a.id and p.qty_atoms = 0 and p.realised_lamports > 0) as wins,
      (select count(*) from public.positions p where p.account_id = a.id and p.qty_atoms = 0) as closed
    from public.accounts a
    join public.profiles pr on pr.user_id = a.user_id and pr.is_public
    cross join lateral (
      select coalesce(sum(l.delta), 0) as capital from public.ledger l
      where l.account_id = a.id and l.reason in ('open', 'refill', 'rebuy')
    ) c
    where a.kind = 'practice' and a.chain = 'solana'
  )
  select user_id,
    rank() over (order by pnl / nullif(capital, 0) desc nulls last),
    pnl, capital, round(100 * pnl / nullif(capital, 0), 2), trades, wins, closed
  from s
  where trades > 0;
$$;

create function public.leaderboard(p_limit int default 100)
returns table (
  rank bigint, handle text, avatar_url text, return_pct numeric, pnl_lamports numeric,
  trades bigint, wins bigint, closed bigint
)
language sql stable security definer set search_path = '' as $$
  select b.rank, pr.handle, pr.avatar_url, b.return_pct, b.pnl_lamports, b.trades, b.wins, b.closed
  from public.practice_board() b
  join public.profiles pr on pr.user_id = b.user_id
  order by b.rank, pr.handle
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

-- A public profile, or your own even if private. Null if it doesn't exist or isn't visible to you.
create function public.public_profile(p_handle text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'handle', pr.handle,
    'avatar_url', pr.avatar_url,
    'bio', pr.bio,
    'is_public', pr.is_public,
    'joined_at', pr.created_at,
    'stats', (
      select to_jsonb(b) - 'user_id' from public.practice_board() b where b.user_id = pr.user_id
    ),
    'trades', coalesce((
      select jsonb_agg(t order by t.created_at desc) from (
        select tr.side, tk.symbol, tk.address, tk.decimals, tr.qty_atoms::text as qty_atoms,
          tr.cash_lamports::text as cash_lamports, tr.price_usd, tr.context -> 'mcap_usd' as mcap_usd, tr.created_at
        from public.trades tr
        join public.accounts a on a.id = tr.account_id and a.kind = 'practice'
        join public.tokens tk on tk.id = tr.token_id
        where a.user_id = pr.user_id and tr.status = 'filled'
        order by tr.created_at desc
        limit 25
      ) t
    ), '[]'::jsonb)
  )
  from public.profiles pr
  where lower(pr.handle) = lower(p_handle)
    and (pr.is_public or pr.user_id = (select auth.uid()));
$$;

revoke execute on function public.practice_board() from public, anon, authenticated;
revoke execute on function public.leaderboard(int) from public;
revoke execute on function public.public_profile(text) from public;
grant execute on function public.leaderboard(int) to anon, authenticated;
grant execute on function public.public_profile(text) to anon, authenticated;
