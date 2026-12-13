-- Adds top_coins to profile_style: the 5 coins a trader trades most, with volume and banked profit on each.
create or replace function public.profile_style(p_handle text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with pr as (
    select p.user_id from public.profiles p
    where lower(p.handle) = lower(p_handle) and (p.is_public or p.user_id = (select auth.uid()))
  ),
  acct as (
    select a.id from public.accounts a join pr on pr.user_id = a.user_id where a.kind = 'practice' and a.chain = 'solana'
  ),
  f as (
    select tr.* from public.trades tr join acct on acct.id = tr.account_id where tr.status = 'filled'
  ),
  banked as (
    select rs.token, sum(rs.realised) as realised from public.realised_sells((select user_id from pr)) rs group by rs.token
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

revoke execute on function public.profile_style(text) from public;
grant execute on function public.profile_style(text) to anon, authenticated;
