-- Pour Decisions: sharing the site owner's ElevenLabs voices with parties, with monthly limits.
-- Run this once in Supabase, after 0003 (SQL Editor → New query → paste → Run).
-- Only the site's own server (/api/voice, with the secret key) can use any of this. Phones can't read or change it.

create table public.voice_parties (
  party_id uuid primary key references public.parties (id) on delete cascade,
  shared_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
-- one row: characters a month for each friend, and for all friends together
create table public.voice_config (
  one boolean primary key default true check (one),
  per_person integer not null default 10000 check (per_person between 0 and 1000000),
  total integer not null default 30000 check (total between 0 and 5000000)
);
insert into public.voice_config default values;
create table public.voice_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  month text not null,
  chars integer not null default 0 check (chars >= 0),
  owner boolean not null default false,
  primary key (user_id, month)
);
alter table public.voice_parties enable row level security;
alter table public.voice_config enable row level security;
alter table public.voice_usage enable row level security;

create function private.voice_month() returns text language sql stable set search_path = '' as $$ select to_char(now() at time zone 'utc', 'YYYY-MM') $$;
create function private.voice_used(p_user uuid) returns integer language sql stable set search_path = '' as $$
  select coalesce((select chars from public.voice_usage where user_id = p_user and month = private.voice_month()), 0) $$;
create function private.voice_friends_used() returns integer language sql stable set search_path = '' as $$
  select coalesce(sum(chars), 0)::integer from public.voice_usage where month = private.voice_month() and not owner $$;
-- in a party the voices are shared with, while whoever shared them is still in it
create function private.voice_friend(p_user uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.voice_parties v join public.party_members m on m.party_id = v.party_id and m.user_id = p_user
    join public.party_members o on o.party_id = v.party_id and o.user_id = v.shared_by) $$;

create function public.voice_state(p_user uuid, p_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('allowed', p_owner or private.voice_friend(p_user), 'used', private.voice_used(p_user), 'limit', case when not p_owner then c.per_person end)
    || case when p_owner then jsonb_build_object('per_person', c.per_person, 'total', c.total, 'friends_used', private.voice_friends_used(),
      'parties', (select coalesce(jsonb_agg(party_id), '[]') from public.voice_parties)) else '{}' end
  from public.voice_config c;
$$;

-- Counts characters before they're spent, or gives them back (a negative number) when ElevenLabs didn't answer.
create function public.voice_spend(p_user uuid, p_owner boolean, p_chars integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.voice_config; u integer; why text;
begin
  select * into c from public.voice_config for update; -- one at a time, so two phones can't both take the last of it
  u := private.voice_used(p_user);
  if p_chars > 0 and not p_owner then
    if not private.voice_friend(p_user) then why := 'no';
    elsif u + p_chars > c.per_person then why := 'person';
    elsif private.voice_friends_used() + p_chars > c.total then why := 'total'; end if;
  end if;
  if why is not null then return jsonb_build_object('ok', false, 'why', why, 'used', u); end if;
  insert into public.voice_usage as v (user_id, month, chars, owner) values (p_user, private.voice_month(), greatest(0, p_chars), p_owner)
    on conflict (user_id, month) do update set chars = greatest(0, v.chars + p_chars), owner = p_owner returning chars into u;
  return jsonb_build_object('ok', true, 'used', u);
end $$;

-- What the owner can change: who gets the voices, and the limits. Null leaves a setting as it is.
create function public.voice_share(p_owner uuid, p_party uuid, p_on boolean, p_person integer, p_total integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_party is not null and p_on then
    if not exists (select 1 from public.party_members m join public.parties p on p.id = m.party_id where m.party_id = p_party and m.user_id = p_owner and not p.personal) then
      raise exception 'not in this party' using errcode = '42501'; end if;
    insert into public.voice_parties (party_id, shared_by) values (p_party, p_owner) on conflict (party_id) do update set shared_by = p_owner;
  elsif p_party is not null then delete from public.voice_parties where party_id = p_party; end if;
  update public.voice_config set per_person = coalesce(p_person, per_person), total = coalesce(p_total, total);
end $$;

revoke all on public.voice_parties, public.voice_config, public.voice_usage from anon, authenticated;
revoke all on function private.voice_month(), private.voice_used(uuid), private.voice_friends_used(), private.voice_friend(uuid) from public, anon, authenticated;
revoke all on function public.voice_state(uuid, boolean), public.voice_spend(uuid, boolean, integer), public.voice_share(uuid, uuid, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.voice_state(uuid, boolean), public.voice_spend(uuid, boolean, integer), public.voice_share(uuid, uuid, boolean, integer, integer) to service_role;
