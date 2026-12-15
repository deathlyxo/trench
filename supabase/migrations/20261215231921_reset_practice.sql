-- Resetting the paper wallet in the extension resets the site too: the caller's practice accounts on every chain are
-- deleted, and with them (on delete cascade) their trades, ledger and positions. So the ledger invariants still
-- hold (no account, no ledger) and the profile and leaderboard start over. The next trade opens a fresh account.
-- Ranked (season) accounts are never touched.
create function public.reset_practice()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  delete from public.accounts where user_id = auth.uid() and kind = 'practice';
end $$;
revoke all on function public.reset_practice() from public, anon;
grant execute on function public.reset_practice() to authenticated;
