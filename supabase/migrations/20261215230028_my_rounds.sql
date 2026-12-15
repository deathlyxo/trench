-- The signed-in user's own round trips on one chain, for the Portfolio page (works without a public handle).
-- Same rows as public_profile's 'rounds' (trade_rounds, see profile_rounds).
create function public.my_rounds(p_chain text default 'solana')
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(r order by r.last_at desc), '[]'::jsonb) from (
    select tk.symbol, tk.address, rd.opened_at, rd.closed_at, rd.last_at, rd.buys, rd.sells,
      rd.spent::text as spent_lamports, rd.received::text as received_lamports,
      round(rd.entry_mcap) as entry_mcap, round(rd.exit_mcap) as exit_mcap
    from public.trade_rounds((select auth.uid()), p_chain) rd join public.tokens tk on tk.id = rd.token
    order by rd.last_at desc
    limit 100
  ) r;
$$;
revoke execute on function public.my_rounds(text) from public, anon;
grant execute on function public.my_rounds(text) to authenticated;
