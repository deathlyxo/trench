-- A "trade" is a round trip on one coin, as the extension's Activity shows it: from the buy made while holding none of
-- the coin until the last token is sold. Extra buys (more entries) and partial sells inside it don't add trades; an
-- open round counts. Same rule as trade_rounds (owner decision, 18 Dec 2026). Buys and sells stay available separately.

-- Rounds per coin of one account: the filled buys that found the position flat (the running quantity before them <= 0).
create function public.round_counts(p_account uuid)
returns table (token bigint, rounds bigint)
language sql stable set search_path = '' as $$
  select x.token_id, count(*) filter (where x.qty_atoms > 0 and x.held_before <= 0)
  from (
    select tr.token_id, tr.qty_atoms,
      coalesce(sum(tr.qty_atoms) over (
        partition by tr.token_id
        order by coalesce(tr.settled_at, tr.created_at), tr.created_at, tr.id
        rows between unbounded preceding and 1 preceding
      ), 0) as held_before
    from public.trades tr
    where tr.account_id = p_account and tr.status = 'filled'
  ) x
  group by x.token_id;
$$;

revoke execute on function public.round_counts(uuid) from public, anon, authenticated;

create or replace function public.practice_board(p_chain text default 'solana')
returns table (
  user_id uuid, rank bigint, pnl_lamports numeric, capital_lamports numeric, return_pct numeric,
  trades bigint, wins bigint, closed bigint
)
language sql stable security definer set search_path = '' as $$
  with s as (
    select a.user_id, a.cash - c.capital as pnl, c.capital,
      (select coalesce(sum(r.rounds), 0)::bigint from public.round_counts(a.id) r) as trades,
      (select count(*) from public.positions p where p.account_id = a.id and p.qty_atoms = 0 and p.realised_lamports > 0) as wins,
      (select count(*) from public.positions p where p.account_id = a.id and p.qty_atoms = 0) as closed
    from public.accounts a
    join public.profiles pr on pr.user_id = a.user_id and pr.is_public
    cross join lateral (
      select coalesce(sum(l.delta), 0) as capital from public.ledger l
      where l.account_id = a.id and l.reason in ('open', 'refill', 'rebuy')
    ) c
    where a.kind = 'practice' and a.chain = p_chain
  )
  select user_id,
    rank() over (order by pnl / nullif(capital, 0) desc nulls last),
    pnl, capital, round(100 * pnl / nullif(capital, 0), 2), trades, wins, closed
  from s
  where trades > 0;
$$;

create or replace function public.profile_style(p_handle text, p_chain text default 'solana')
returns jsonb
language sql stable security definer set search_path = '' as $$
  with pr as (
    select p.user_id from public.profiles p
    where lower(p.handle) = lower(p_handle) and (p.is_public or p.user_id = (select auth.uid()))
  ),
  acct as (
    select a.id from public.accounts a join pr on pr.user_id = a.user_id where a.kind = 'practice' and a.chain = p_chain
  ),
  f as (
    select tr.* from public.trades tr join acct on acct.id = tr.account_id where tr.status = 'filled'
  ),
  rc as (
    select r.token, sum(r.rounds)::bigint as rounds from acct, public.round_counts(acct.id) r group by r.token
  ),
  banked as (
    select rs.token, sum(rs.realised) as realised from public.realised_sells((select user_id from pr), p_chain) rs group by rs.token
  )
  select jsonb_build_object(
    'trades', (select coalesce(sum(rounds), 0) from rc),
    'buys', (select count(*) from f where side = 'buy'),
    'sells', (select count(*) from f where side = 'sell'),
    'volume_lamports', (select coalesce(sum(abs(cash_lamports)), 0)::text from f),
    'avg_buy_lamports', (select round(avg(-cash_lamports))::text from f where side = 'buy'),
    'avg_entry_mcap', (
      select round(avg((context ->> 'mcap_usd')::numeric))
      from f where side = 'buy' and jsonb_typeof(context -> 'mcap_usd') = 'number'
    ),
    -- closed positions only: from the buy that opened them to the sell that closed them
    'avg_hold_seconds', (
      select round(avg(extract(epoch from p.updated_at - p.opened_at)))
      from public.positions p join acct on acct.id = p.account_id where p.qty_atoms = 0
    ),
    'most_traded', (
      select jsonb_build_object('symbol', tk.symbol, 'address', tk.address, 'trades', rc.rounds)
      from rc join public.tokens tk on tk.id = rc.token
      order by rc.rounds desc, (select max(f.created_at) from f where f.token_id = rc.token) desc
      limit 1
    ),
    'top_coins', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'symbol', c.symbol, 'address', c.address, 'trades', c.trades,
        'volume_lamports', c.volume::text, 'realised_lamports', c.realised::text
      ) order by c.trades desc, c.last desc), '[]'::jsonb)
      from (
        select tk.symbol, tk.address, max(rc.rounds) as trades, sum(abs(f.cash_lamports)) as volume,
          coalesce(max(b.realised), 0) as realised, max(f.created_at) as last
        from f join public.tokens tk on tk.id = f.token_id
        join rc on rc.token = tk.id
        left join banked b on b.token = tk.id
        group by tk.id, tk.symbol, tk.address
        order by max(rc.rounds) desc, max(f.created_at) desc
        limit 5
      ) c
    )
  )
  from pr;
$$;
