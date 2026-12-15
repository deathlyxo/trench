-- Round trips for profiles, the way the extension's Activity shows them: one row per coin from the first buy while
-- flat until the position is fully sold, with money put in and taken out and token-weighted average entry and exit
-- market caps. Amounts are 1e9 units of the chain's coin (see the extension_sync migration).

-- shortcut: replays all of a user's trades on the chain per call, like realised_sells; store rounds if it gets slow.
create function public.trade_rounds(p_user uuid, p_chain text default 'solana')
returns table (
  token bigint, opened_at timestamptz, closed_at timestamptz, last_at timestamptz, buys int, sells int,
  spent numeric, received numeric, entry_mcap numeric, exit_mcap numeric
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  t record;
  cur bigint;
  q numeric := 0;
  bm numeric; bq numeric; sm numeric; sq numeric;
begin
  buys := 0;
  for t in
    select tr.token_id, tr.qty_atoms, tr.cash_lamports, coalesce(tr.settled_at, tr.created_at) as at,
      case when jsonb_typeof(tr.context -> 'mcap_usd') = 'number' then (tr.context ->> 'mcap_usd')::numeric end as mcap
    from public.trades tr
    join public.accounts a on a.id = tr.account_id
    where a.user_id = p_user and a.kind = 'practice' and a.chain = p_chain and tr.status = 'filled'
    order by tr.token_id, coalesce(tr.settled_at, tr.created_at), tr.created_at, tr.id
  loop
    if cur is distinct from t.token_id then
      if buys > 0 then -- the previous coin's last round is still open
        closed_at := null;
        entry_mcap := bm / nullif(bq, 0);
        exit_mcap := sm / nullif(sq, 0);
        return next;
      end if;
      cur := t.token_id;
      q := 0;
      buys := 0;
    end if;
    if q <= 0 and t.qty_atoms > 0 then -- a buy while flat opens a round
      token := cur; opened_at := t.at; buys := 0; sells := 0; spent := 0; received := 0;
      bm := 0; bq := 0; sm := 0; sq := 0;
    end if;
    continue when buys = 0 and t.qty_atoms <= 0; -- a sell outside any round: nothing to attach it to
    q := q + t.qty_atoms;
    last_at := t.at;
    if t.qty_atoms > 0 then
      buys := buys + 1;
      spent := spent - t.cash_lamports; -- buys move cash down, fees included
      if t.mcap is not null then bm := bm + t.mcap * t.qty_atoms; bq := bq + t.qty_atoms; end if;
    else
      sells := sells + 1;
      received := received + t.cash_lamports;
      if t.mcap is not null then sm := sm - t.mcap * t.qty_atoms; sq := sq - t.qty_atoms; end if;
    end if;
    if q <= 0 then -- fully sold: the round is closed
      closed_at := t.at;
      entry_mcap := bm / nullif(bq, 0);
      exit_mcap := sm / nullif(sq, 0);
      return next;
      buys := 0;
    end if;
  end loop;
  if buys > 0 then
    closed_at := null;
    entry_mcap := bm / nullif(bq, 0);
    exit_mcap := sm / nullif(sq, 0);
    return next;
  end if;
end;
$$;
revoke execute on function public.trade_rounds(uuid, text) from public, anon, authenticated;

-- public_profile gains 'rounds' (same body as in extension_sync otherwise)
create or replace function public.public_profile(p_handle text, p_chain text default 'solana')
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
    -- round trips, newest first: what the trade history shows (one row per coin, from first buy to full sale)
    'rounds', coalesce((
      select jsonb_agg(r order by r.last_at desc) from (
        select tk.symbol, tk.address, rd.opened_at, rd.closed_at, rd.last_at, rd.buys, rd.sells,
          rd.spent::text as spent_lamports, rd.received::text as received_lamports,
          round(rd.entry_mcap) as entry_mcap, round(rd.exit_mcap) as exit_mcap
        from public.trade_rounds(pr.user_id, p_chain) rd join public.tokens tk on tk.id = rd.token
        order by rd.last_at desc
        limit 50
      ) r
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
