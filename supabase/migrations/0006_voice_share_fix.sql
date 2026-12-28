-- Pour Decisions: fixes sharing voices with a party and changing the limits, which Supabase refused.
-- It doesn't let an app run an update without a "where" (its safeupdate setting), and the one in 0004 had none.
-- Run this once in Supabase, after 0005 (SQL Editor → New query → paste → Run).

create or replace function public.voice_share(p_owner uuid, p_party uuid, p_on boolean, p_person integer, p_total integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_party is not null and p_on then
    if not exists (select 1 from public.party_members m join public.parties p on p.id = m.party_id where m.party_id = p_party and m.user_id = p_owner and not p.personal) then
      raise exception 'not in this party' using errcode = '42501'; end if;
    insert into public.voice_parties (party_id, shared_by) values (p_party, p_owner) on conflict (party_id) do update set shared_by = p_owner;
  elsif p_party is not null then delete from public.voice_parties where party_id = p_party; end if;
  update public.voice_config set per_person = coalesce(p_person, per_person), total = coalesce(p_total, total) where one;
end $$;
