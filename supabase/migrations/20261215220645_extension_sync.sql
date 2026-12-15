-- Extension sync: trades filled by the extension on SOL, BSC and RH are sent to the record-trade Edge Function,
-- which checks each one against its own market data and records it with claim_order + settle_order (unchanged).
--
-- Units: cash amounts (accounts.cash, ledger, trades.cash_lamports, positions.*_lamports) are 1e9 units of the
-- account's chain coin on every chain: lamports on SOL, nano-BNB on BSC, nano-ETH on RH. The profile maths and
-- the site's formatting then work the same on every chain.

-- Robinhood Chain accounts
alter table public.accounts drop constraint accounts_chain_check;
alter table public.accounts add constraint accounts_chain_check check (chain in ('solana', 'bsc', 'robinhood'));

-- Starting balances match the extension's paper wallet: 10 SOL, 1.5 BNB, 0.4 ETH.
create or replace function public.open_practice_account(p_chain text default 'solana')
returns public.accounts
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_acct public.accounts;
  v_cash numeric := case p_chain when 'solana' then 10000000000 when 'bsc' then 1500000000 when 'robinhood' then 400000000 end;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if v_cash is null then raise exception 'unsupported_chain' using errcode = '22023'; end if;

  insert into public.accounts (user_id, chain, kind, cash)
  values (v_uid, p_chain, 'practice', v_cash)
  on conflict do nothing
  returning * into v_acct;

  if v_acct.id is null then
    select * into v_acct from public.accounts
    where user_id = v_uid and chain = p_chain and kind = 'practice';
    return v_acct;
  end if;

  insert into public.ledger (account_id, delta, reason) values (v_acct.id, v_acct.cash, 'open');
  return v_acct;
end $$;

-- The extension's wallet can be topped up (paper money). A synced buy the server balance can't cover tops the
-- server account up by the difference first, so balances never block a verified trade; the leaderboard ranks
-- return on money put in, and refills count as money put in.
create function public.add_refill(p_account uuid, p_amount numeric)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not (p_amount > 0) then raise exception 'bad_amount' using errcode = '22023'; end if;
  insert into public.ledger (account_id, delta, reason) values (p_account, p_amount, 'refill');
  update public.accounts set cash = cash + p_amount where id = p_account;
end $$;
revoke all on function public.add_refill(uuid, numeric) from public, anon, authenticated;
grant execute on function public.add_refill(uuid, numeric) to service_role;

-- Profiles and the leaderboard per chain. Same bodies as before, with the chain as a parameter (default SOL, so
-- existing callers are unchanged).
drop function public.leaderboard(int);
drop function public.practice_board();
drop function public.public_profile(text);
drop function public.profile_style(text);
drop function public.realised_sells(uuid);

create function public.practice_board(p_chain text default 'solana')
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
    where a.kind = 'practice' and a.chain = p_chain
  )
  select user_id,
    rank() over (order by pnl / nullif(capital, 0) desc nulls last),
    pnl, capital, round(100 * pnl / nullif(capital, 0), 2), trades, wins, closed
  from s
  where trades > 0;
$$;

create function public.leaderboard(p_limit int default 100, p_chain text default 'solana')
returns table (
  rank bigint, handle text, avatar_url text, return_pct numeric, pnl_lamports numeric,
  trades bigint, wins bigint, closed bigint
)
language sql stable security definer set search_path = '' as $$
  select b.rank, pr.handle, pr.avatar_url, b.return_pct, b.pnl_lamports, b.trades, b.wins, b.closed
  from public.practice_board(p_chain) b
  join public.profiles pr on pr.user_id = b.user_id
  order by b.rank, pr.handle
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

create function public.realised_sells(p_user uuid, p_chain text default 'solana')
returns table (sold_at timestamptz, token bigint, realised numeric, cost_out numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  t record;
  q numeric;
  c numeric;
  co numeric;
  st jsonb := '{}';
begin
  for t in
    select tr.token_id, tr.qty_atoms, tr.cash_lamports, coalesce(tr.settled_at, tr.created_at) as at
    from public.trades tr
    join public.accounts a on a.id = tr.account_id
    where a.user_id = p_user and a.kind = 'practice' and a.chain = p_chain and tr.status = 'filled'
    order by coalesce(tr.settled_at, tr.created_at), tr.created_at, tr.id
  loop
    q := coalesce((st -> t.token_id::text ->> 'q')::numeric, 0);
    c := coalesce((st -> t.token_id::text ->> 'c')::numeric, 0);
    if t.qty_atoms > 0 then
      q := q + t.qty_atoms;
      c := c - t.cash_lamports; -- buys cost -cash, fees included
    elsif t.qty_atoms < 0 and q > 0 then
      co := trunc(c * (-t.qty_atoms) / q);
      q := q + t.qty_atoms;
      c := c - co;
      sold_at := t.at; token := t.token_id; realised := t.cash_lamports - co; cost_out := co;
      return next;
    end if;
    st := st || jsonb_build_object(t.token_id::text, jsonb_build_object('q', q, 'c', c));
  end loop;
end;
$$;

create function public.public_profile(p_handle text, p_chain text default 'solana')
returns jsonb
language sql stable security definer set search_path = '' as $$
  with pr as (
    select * from public.profiles p
    where lower(p.handle) = lower(p_handle) and (p.is_public or p.user_id = (select auth.uid()))
  ),
  acct as (
    select a.id from public.accounts a, pr where a.user_id = pr.user_id and a.kind = 'practice' and a.chain = p_chain
  ),
  rs as (select r.* from pr, public.realised_sells(pr.user_id, p_chain) r),
  per_token as (
    select r.token, sum(r.realised) as realised, sum(r.cost_out) as cost, max(r.sold_at) as sold_at
    from rs r group by r.token
  ),
  closes as (
    select tk.symbol, tk.address, pt.realised::text as realised_lamports,
      round(100 * pt.realised / nullif(pt.cost, 0), 1) as return_pct, pt.sold_at, pt.realised as sort_key
    from per_token pt join public.tokens tk on tk.id = pt.token
  )
  select jsonb_build_object(
    'handle', pr.handle,
    'chain', p_chain,
    'avatar_url', pr.avatar_url,
    'banner_url', pr.banner_url,
    'bio', pr.bio,
    'is_public', pr.is_public,
    'is_me', coalesce(pr.user_id = (select auth.uid()), false),
    'joined_at', pr.created_at,
    'stats', (select to_jsonb(b) - 'user_id' from public.practice_board(p_chain) b where b.user_id = pr.user_id),
    'realised_lamports', (select coalesce(sum(realised), 0)::text from rs),
    'sold_cost_lamports', (select coalesce(sum(cost_out), 0)::text from rs),
    -- cumulative realised P&L at the end of each day something was sold
    'pnl_series', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'pnl', pnl::text) order by d)
      from (
        select d, sum(day_pnl) over (order by d) as pnl
        from (select (r.sold_at at time zone 'utc')::date as d, sum(r.realised) as day_pnl from rs r group by 1) days
      ) cum
    ), '[]'::jsonb),
    'best', coalesce((
      select jsonb_agg(to_jsonb(c) - 'sort_key' order by c.sort_key desc)
      from (select * from closes where sort_key > 0 order by sort_key desc limit 3) c
    ), '[]'::jsonb),
    'worst', coalesce((
      select jsonb_agg(to_jsonb(c) - 'sort_key' order by c.sort_key)
      from (select * from closes where sort_key < 0 order by sort_key limit 3) c
    ), '[]'::jsonb),
    'holdings', coalesce((
      select jsonb_agg(h order by h.opened_at desc) from (
        select tk.symbol, tk.address, tk.decimals, p.qty_atoms::text as qty_atoms, p.cost_lamports::text as cost_lamports, p.opened_at
        from public.positions p join acct on acct.id = p.account_id join public.tokens tk on tk.id = p.token_id
        where p.qty_atoms > 0
      ) h
    ), '[]'::jsonb),
    -- filled trades per day over the last 26 weeks, for the activity grid
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'n', n) order by d) from (
        select (tr.created_at at time zone 'utc')::date as d, count(*) as n
        from public.trades tr join acct on acct.id = tr.account_id
        where tr.status = 'filled' and tr.created_at > now() - interval '182 days'
        group by 1
      ) a
    ), '[]'::jsonb),
    'trades', coalesce((
      select jsonb_agg(t order by t.created_at desc) from (
        select tr.side, tk.symbol, tk.address, tk.decimals, tr.qty_atoms::text as qty_atoms,
          tr.cash_lamports::text as cash_lamports, tr.price_usd, tr.context -> 'mcap_usd' as mcap_usd, tr.created_at
        from public.trades tr join acct on acct.id = tr.account_id join public.tokens tk on tk.id = tr.token_id
        where tr.status = 'filled'
        order by tr.created_at desc
        limit 25
      ) t
    ), '[]'::jsonb)
  )
  from pr;
$$;

create function public.profile_style(p_handle text, p_chain text default 'solana')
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
  banked as (
    select rs.token, sum(rs.realised) as realised from public.realised_sells((select user_id from pr), p_chain) rs group by rs.token
  )
  select jsonb_build_object(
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
      select jsonb_build_object('symbol', tk.symbol, 'address', tk.address, 'trades', count(*))
      from f join public.tokens tk on tk.id = f.token_id
      group by tk.id, tk.symbol, tk.address
      order by count(*) desc, max(f.created_at) desc
      limit 1
    ),
    'top_coins', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'symbol', c.symbol, 'address', c.address, 'trades', c.trades,
        'volume_lamports', c.volume::text, 'realised_lamports', c.realised::text
      ) order by c.trades desc, c.last desc), '[]'::jsonb)
      from (
        select tk.symbol, tk.address, count(*) as trades, sum(abs(f.cash_lamports)) as volume,
          coalesce(max(b.realised), 0) as realised, max(f.created_at) as last
        from f join public.tokens tk on tk.id = f.token_id left join banked b on b.token = tk.id
        group by tk.id, tk.symbol, tk.address
        order by count(*) desc, max(f.created_at) desc
        limit 5
      ) c
    )
  )
  from pr;
$$;

revoke execute on function public.practice_board(text) from public, anon, authenticated;
revoke execute on function public.realised_sells(uuid, text) from public, anon, authenticated;
revoke execute on function public.leaderboard(int, text) from public;
revoke execute on function public.public_profile(text, text) from public;
revoke execute on function public.profile_style(text, text) from public;
grant execute on function public.leaderboard(int, text) to anon, authenticated;
grant execute on function public.public_profile(text, text) to anon, authenticated;
grant execute on function public.profile_style(text, text) to anon, authenticated;
