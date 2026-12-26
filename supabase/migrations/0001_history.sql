-- Pour Decisions: parties and their saved nights.
-- Run this once in Supabase (SQL Editor → New query → paste → Run).
-- Phones can only read rows of parties they're in. Every write goes through the functions below, which check that.

create schema if not exists private;
revoke all on schema private from public;

-- Everyone has one personal "party" that only they are in, for nights that aren't in a shared one.
create table public.parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  personal boolean not null default false,
  invite text unique,
  rules jsonb check (rules is null or (jsonb_typeof(rules) = 'array' and octet_length(rules::text) <= 20000)),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint personal_has_no_invite check (personal = (invite is null))
);
create unique index parties_one_personal on public.parties (created_by) where personal;

-- names: the player names in this party's nights that are this person; the first is the one shown.
create table public.party_members (
  party_id uuid not null references public.parties (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  display_name text not null default 'Player' check (char_length(display_name) between 1 and 40),
  names text[] not null default '{}',
  joined_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index party_members_user on public.party_members (user_id);

-- One row per past night. rev goes up with every change, so a phone holding an older copy can't overwrite a newer one.
-- Deleting only sets deleted_at, so a night can be brought back.
create table public.nights (
  party_id uuid not null references public.parties (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  data jsonb not null,
  rev integer not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (party_id, id),
  constraint night_shape check (jsonb_typeof(data) = 'object' and data ->> 'id' is not distinct from id),
  constraint night_size check (octet_length(data::text) <= 1000000)
);

create function private.is_member(p_party uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = auth.uid());
$$;
create function private.need_member(p_party uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_member(p_party) then raise exception 'not in this party' using errcode = '42501'; end if;
end $$;
create function private.need_owner(p_party uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.party_members where party_id = p_party and user_id = auth.uid() and role = 'owner') then
    raise exception 'only the owner can do that' using errcode = '42501'; end if;
end $$;
create function private.new_code() returns text
language sql volatile set search_path = '' as $$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)) $$;
create function private.short(t text, fallback text) returns text
language sql immutable set search_path = '' as $$ select coalesce(nullif(btrim(left(btrim(t), 40)), ''), fallback) $$;

alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.nights enable row level security;
create policy "members see their party" on public.parties for select to authenticated using (private.is_member(id));
create policy "members see who is in their party" on public.party_members for select to authenticated using (private.is_member(party_id));
create policy "members see their party's nights" on public.nights for select to authenticated using (private.is_member(party_id));

-- ---------- Parties ----------
-- Every party the signed-in person is in, with its members. Makes their personal one the first time.
create function public.my_parties() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if not exists (select 1 from public.parties where created_by = me and personal) then
    insert into public.parties (name, personal, created_by) values ('Just me', true, me)
      on conflict (created_by) where personal do nothing returning id into p; -- two phones signing in at once still make one
    if p is not null then insert into public.party_members (party_id, user_id, role) values (p, me, 'owner'); end if;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'personal', x.personal, 'invite', x.invite, 'rules', x.rules,
      'members', (select jsonb_agg(jsonb_build_object('uid', m.user_id, 'name', m.display_name, 'names', m.names, 'owner', m.role = 'owner') order by m.joined_at, m.user_id)
        from public.party_members m where m.party_id = x.id)) order by x.personal desc, x.created_at, x.id), '[]')
    from public.parties x where private.is_member(x.id));
end $$;

create function public.create_party(p_name text, p_me text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if (select count(*) from public.party_members where user_id = me) >= 30 then raise exception 'too many parties'; end if;
  insert into public.parties (name, invite, created_by) values (private.short(p_name, 'Party'), private.new_code(), me) returning id into p;
  insert into public.party_members (party_id, user_id, role, display_name) values (p, me, 'owner', private.short(p_me, 'Player'));
  return p;
end $$;

-- What an invite link shows before joining. Whoever has the code can join, so they can see the name too.
create function public.peek_party(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', x.name, 'members', (select count(*) from public.party_members m where m.party_id = x.id), 'mine', private.is_member(x.id))
  from public.parties x where x.invite = upper(p_code);
$$;

create function public.join_party(p_code text, p_me text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select id into p from public.parties where invite = upper(p_code) for update;
  if p is null then return null; end if;
  if private.is_member(p) then return p; end if;
  if (select count(*) from public.party_members where party_id = p) >= 50 then raise exception 'this party is full'; end if;
  if (select count(*) from public.party_members where user_id = me) >= 30 then raise exception 'too many parties'; end if;
  insert into public.party_members (party_id, user_id, display_name) values (p, me, private.short(p_me, 'Player'));
  return p;
end $$;

create function public.rename_party(p_party uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_owner(p_party);
  update public.parties set name = private.short(p_name, name) where id = p_party and not personal;
end $$;

create function public.set_party_rules(p_party uuid, p_rules jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_member(p_party);
  update public.parties set rules = p_rules where id = p_party and not personal;
end $$;

-- Which player names are me. A name can only belong to one member.
create function public.set_my_names(p_party uuid, p_names text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare n text[];
begin
  perform private.need_member(p_party);
  perform 1 from public.parties where id = p_party for update; -- two people claiming at once take turns
  select coalesce(array_agg(left(btrim(x), 60) order by i), '{}') into n from unnest(p_names) with ordinality u (x, i) where btrim(x) <> '';
  if cardinality(n) > 12 then raise exception 'too many names'; end if;
  if exists (select 1 from public.party_members m, unnest(m.names) a, unnest(n) b
      where m.party_id = p_party and m.user_id <> auth.uid() and lower(a) = lower(b)) then raise exception 'someone else is that player' using errcode = '23505'; end if;
  update public.party_members set names = n where party_id = p_party and user_id = auth.uid();
end $$;

-- Leave a party (p_user null), or, as the owner, take someone out. Taking someone out also changes the invite code.
create function public.leave_party(p_party uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare who uuid := coalesce(p_user, auth.uid());
begin
  perform 1 from public.parties where id = p_party for update;
  if who = auth.uid() then perform private.need_member(p_party); else perform private.need_owner(p_party); end if;
  if (select personal from public.parties where id = p_party) then raise exception 'not a shared party'; end if;
  delete from public.party_members where party_id = p_party and user_id = who;
  if who <> auth.uid() then update public.parties set invite = private.new_code() where id = p_party; end if;
  if not exists (select 1 from public.party_members where party_id = p_party) then delete from public.parties where id = p_party;
  elsif not exists (select 1 from public.party_members where party_id = p_party and role = 'owner') then
    update public.party_members set role = 'owner' where party_id = p_party
      and user_id = (select user_id from public.party_members where party_id = p_party order by joined_at, user_id limit 1);
  end if;
end $$;

-- ---------- Nights ----------
-- Saves a night. p_base is the rev the phone last saw (0 = never saw one). Returns the new rev, or null when
-- someone else changed it first, so the phone knows to read theirs. Saving a deleted night brings it back.
create function public.save_night(p_party uuid, p_id text, p_data jsonb, p_base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  perform private.need_member(p_party);
  if p_base = 0 then
    if (select count(*) from public.nights where party_id = p_party) >= 3000 then raise exception 'too many nights'; end if;
    insert into public.nights (party_id, id, data, updated_by) values (p_party, p_id, p_data, auth.uid())
      on conflict (party_id, id) do nothing returning rev into r;
  else
    update public.nights set data = p_data, rev = rev + 1, deleted_at = null, updated_by = auth.uid(), updated_at = now()
      where party_id = p_party and id = p_id and rev = p_base returning rev into r;
  end if;
  return r;
end $$;

create function public.delete_night(p_party uuid, p_id text, p_base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  perform private.need_member(p_party);
  update public.nights set rev = rev + 1, deleted_at = now(), updated_by = auth.uid(), updated_at = now()
    where party_id = p_party and id = p_id and rev = p_base and deleted_at is null returning rev into r;
  return r;
end $$;

-- Moves a night to another of the person's parties, in one step so it's never lost in between. If the other party
-- already has it, that copy is kept. False when someone changed the night first.
create function public.move_night(p_from uuid, p_to uuid, p_id text, p_base integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare d jsonb;
begin
  perform private.need_member(p_from); perform private.need_member(p_to);
  if p_from = p_to then return true; end if;
  update public.nights set rev = rev + 1, deleted_at = now(), updated_by = auth.uid(), updated_at = now()
    where party_id = p_from and id = p_id and rev = p_base and deleted_at is null returning data into d;
  if d is null then return false; end if;
  if (select personal from public.parties where id = p_to) then d := d - 'party'; else d := jsonb_set(d, '{party}', to_jsonb(p_to::text)); end if;
  insert into public.nights as n (party_id, id, data, updated_by) values (p_to, p_id, d, auth.uid())
    on conflict (party_id, id) do update set data = excluded.data, rev = n.rev + 1, deleted_at = null, updated_by = auth.uid(), updated_at = now()
    where n.deleted_at is not null;
  return true;
end $$;

-- Asked once a day by /api/keepalive, so a free project isn't paused in a quiet week.
create function public.ping() returns integer language sql stable set search_path = '' as $$ select 1 $$;

-- ---------- Who may use what ----------
revoke all on public.parties, public.party_members, public.nights from anon, authenticated;
grant select on public.parties, public.party_members, public.nights to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid) to authenticated; -- the policies above run as the reader
revoke all on function public.my_parties(), public.create_party(text, text), public.peek_party(text), public.join_party(text, text), public.rename_party(uuid, text),
  public.set_party_rules(uuid, jsonb), public.set_my_names(uuid, text[]), public.leave_party(uuid, uuid), public.save_night(uuid, text, jsonb, integer),
  public.delete_night(uuid, text, integer), public.move_night(uuid, uuid, text, integer), public.ping() from public, anon, authenticated;
grant execute on function public.my_parties(), public.create_party(text, text), public.peek_party(text), public.join_party(text, text), public.rename_party(uuid, text),
  public.set_party_rules(uuid, jsonb), public.set_my_names(uuid, text[]), public.leave_party(uuid, uuid), public.save_night(uuid, text, jsonb, integer),
  public.delete_night(uuid, text, integer), public.move_night(uuid, uuid, text, integer), public.ping() to authenticated;
grant execute on function public.ping(), public.peek_party(text) to anon;
