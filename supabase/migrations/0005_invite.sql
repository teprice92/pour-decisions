-- Pour Decisions: a new invite link for a party whenever its owner wants one. The old link stops working; members stay.
-- Run this once in Supabase, after 0004 (SQL Editor → New query → paste → Run).

create function public.new_invite(p_party uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_owner(p_party);
  if (select personal from public.parties where id = p_party) then raise exception 'not a shared party'; end if;
  update public.parties set invite = private.new_code() where id = p_party;
end $$;

revoke all on function public.new_invite(uuid) from public, anon, authenticated;
grant execute on function public.new_invite(uuid) to authenticated;
