-- How a trader trades, for their profile: volume, buy and sell counts, typical buy size, the market cap they
-- usually buy at, how long they hold, and the coin they trade most. Same visibility rule as public_profile.
create function public.profile_style(p_handle text)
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
    )
  )
  from pr;
$$;

revoke execute on function public.profile_style(text) from public;
grant execute on function public.profile_style(text) to anon, authenticated;
