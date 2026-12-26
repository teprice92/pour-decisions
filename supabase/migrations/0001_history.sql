-- Pour Decisions: crews and their saved nights.
-- Run this once in Supabase (SQL Editor → New query → paste → Run).
-- Phones can only read their own crew's rows. Every write goes through the functions below, which check membership.

create schema if not exists private;
revoke all on schema private from public;

create table public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My crew' check (char_length(name) between 1 and 60),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.crew_members (
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);
create index crew_members_user on public.crew_members (user_id);

-- One row per past night. rev goes up with every change, so a phone holding an older copy can't overwrite a newer one.
-- Deleting only sets deleted_at, so a night can be brought back.
create table public.nights (
  crew_id uuid not null references public.crews (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  data jsonb not null,
  rev integer not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (crew_id, id),
  constraint night_shape check (jsonb_typeof(data) = 'object' and data ->> 'id' is not distinct from id),
  constraint night_size check (octet_length(data::text) <= 1000000)
);

create function private.is_member(p_crew uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crew_members m where m.crew_id = p_crew and m.user_id = auth.uid());
$$;

alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.nights enable row level security;
create policy "members see their crew" on public.crews for select to authenticated using (private.is_member(id));
create policy "members see who is in their crew" on public.crew_members for select to authenticated using (private.is_member(crew_id));
create policy "members see their crew's nights" on public.nights for select to authenticated using (private.is_member(crew_id));

revoke all on public.crews, public.crew_members, public.nights from anon, authenticated;
grant select on public.crews, public.crew_members, public.nights to authenticated;
grant usage on schema private to authenticated;

-- The signed-in person's crew, made the first time they ask.
create function public.my_crew() returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0)); -- two phones signing in at once still make one crew
  select crew_id into c from public.crew_members where user_id = me order by joined_at, crew_id limit 1;
  if c is null then
    insert into public.crews (created_by) values (me) returning id into c;
    insert into public.crew_members (crew_id, user_id, role) values (c, me, 'owner');
  end if;
  return c;
end $$;

-- Saves a night. p_base is the rev the phone last saw (0 = never saw one). Returns the new rev, or null when
-- someone else changed it first, so the phone knows to read theirs. Saving a deleted night brings it back.
create function public.save_night(p_crew uuid, p_id text, p_data jsonb, p_base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  if not private.is_member(p_crew) then raise exception 'not in this crew' using errcode = '42501'; end if;
  if p_base = 0 then
    if (select count(*) from public.nights where crew_id = p_crew) >= 3000 then raise exception 'too many nights'; end if;
    insert into public.nights (crew_id, id, data, updated_by) values (p_crew, p_id, p_data, auth.uid())
      on conflict (crew_id, id) do nothing returning rev into r;
  else
    update public.nights set data = p_data, rev = rev + 1, deleted_at = null, updated_by = auth.uid(), updated_at = now()
      where crew_id = p_crew and id = p_id and rev = p_base returning rev into r;
  end if;
  return r;
end $$;

create function public.delete_night(p_crew uuid, p_id text, p_base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  if not private.is_member(p_crew) then raise exception 'not in this crew' using errcode = '42501'; end if;
  update public.nights set rev = rev + 1, deleted_at = now(), updated_by = auth.uid(), updated_at = now()
    where crew_id = p_crew and id = p_id and rev = p_base and deleted_at is null returning rev into r;
  return r;
end $$;

-- Asked once a day by /api/keepalive, so a free project isn't paused in a quiet week.
create function public.ping() returns integer language sql stable set search_path = '' as $$ select 1 $$;

revoke all on function private.is_member(uuid), public.my_crew(), public.save_night(uuid, text, jsonb, integer), public.delete_night(uuid, text, integer), public.ping() from public, anon, authenticated;
grant execute on function private.is_member(uuid), public.my_crew(), public.save_night(uuid, text, jsonb, integer), public.delete_night(uuid, text, integer) to authenticated;
grant execute on function public.ping() to anon, authenticated;
