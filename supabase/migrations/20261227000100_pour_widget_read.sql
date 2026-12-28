-- ============================================================================
-- NOT APPLIED. Reconciled against the deployed schema (migrations 0001-0005) on the widget-bridge
-- worktree: party nights already announce themselves in public.live and parties come from
-- my_parties(), so the widget finds party nights without this file. This migration adds personal
-- (non-party) night links, the device registry, and the player-link tables Part 2 builds on.
-- pd_parties / pd_publish_parties / pd_my_parties are kept for compatibility but the widget no
-- longer needs them. Review before running; test project first.
-- Part 1: signed-in read for the Pour Decisions widget.
--
-- Additive only: every object here is new and prefixed pd_. Nothing that already
-- exists (live_get, live_save, parties, saved nights...) is altered or called.
-- The creates have no "if not exists" on purpose: a name clash stops the
-- migration instead of silently reusing somebody else's table.
-- ============================================================================
begin;

-- ---------- Tables ----------

-- One row per signed-in place (a phone's app, the widget). A device is tied to one
-- Supabase auth session, so a different session can't act as it.
create table public.pd_devices (
  id           uuid primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  session_id   text not null unique,
  kind         text not null check (kind in ('app', 'widget')),
  label        text not null default '' check (char_length(label) <= 60),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz
);
create index pd_devices_user on public.pd_devices (user_id);

-- The user's party list, copied here by the app, so the widget never depends on the existing parties table.
create table public.pd_parties (
  user_id    uuid not null references auth.users (id) on delete cascade,
  party_id   text not null check (char_length(party_id) between 1 and 80),
  name       text not null default '' check (char_length(name) <= 80),
  updated_at timestamptz not null default now(),
  primary key (user_id, party_id)
);

-- "This night is live in this room." code is the night's join code, which is also its encryption key:
-- only members can read it (see the policies), but it is readable by whoever runs the database.
create table public.pd_live_links (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references auth.users (id) on delete cascade,
  room           text not null,
  night_id       text not null check (char_length(night_id) between 1 and 80),
  code           text not null check (code ~ '^[A-Z2-9]{7}4$'),
  party_id       text check (char_length(party_id) <= 80),
  party_name     text check (char_length(party_name) <= 80),
  started_at     timestamptz,
  ended_at       timestamptz,
  created_at     timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  head_seq       bigint not null default 0,   -- last event number; stays 0 until Part 2 is on
  unique (room, night_id)
);
create index pd_live_links_owner on public.pd_live_links (owner_id);

create table public.pd_live_members (
  link_id   uuid not null references public.pd_live_links (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (link_id, user_id)
);
create index pd_live_members_user on public.pd_live_members (user_id);

-- "In this night, this account is this player." Player ids are new every night.
create table public.pd_player_links (
  link_id   uuid not null references public.pd_live_links (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  player_id text not null check (char_length(player_id) between 1 and 80),
  primary key (link_id, user_id),
  unique (link_id, player_id)
);

-- "I usually play under this name" (trimmed, lowercase, like nameKey in index.html): the default for a new night.
create table public.pd_player_aliases (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  name_key text not null check (char_length(name_key) between 1 and 80)
);

-- ---------- Row level security: members read, nobody writes directly ----------

alter table public.pd_devices        enable row level security;
alter table public.pd_parties        enable row level security;
alter table public.pd_live_links     enable row level security;
alter table public.pd_live_members   enable row level security;
alter table public.pd_player_links   enable row level security;
alter table public.pd_player_aliases enable row level security;

-- Supabase's default privileges hand new tables to anon and authenticated, so take that back first.
revoke all on public.pd_devices, public.pd_parties, public.pd_live_links, public.pd_live_members,
  public.pd_player_links, public.pd_player_aliases from public, anon, authenticated;
grant select on public.pd_devices, public.pd_parties, public.pd_live_links, public.pd_live_members,
  public.pd_player_links, public.pd_player_aliases to authenticated;

-- security definer so the policies below don't recurse into pd_live_members' own policy
create function public.pd_is_member(p_link uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.pd_live_members m where m.link_id = p_link and m.user_id = auth.uid());
$$;

create policy pd_devices_own   on public.pd_devices        for select to authenticated using (user_id = (select auth.uid()));
create policy pd_parties_own   on public.pd_parties        for select to authenticated using (user_id = (select auth.uid()));
create policy pd_links_member  on public.pd_live_links     for select to authenticated using (public.pd_is_member(id));
create policy pd_members_same  on public.pd_live_members   for select to authenticated using (public.pd_is_member(link_id));
create policy pd_players_same  on public.pd_player_links   for select to authenticated using (public.pd_is_member(link_id));
create policy pd_aliases_own   on public.pd_player_aliases for select to authenticated using (user_id = (select auth.uid()));

-- ---------- Functions: this session's device ----------

create function public.pd_register_device(p_device uuid, p_kind text, p_label text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_session text := auth.jwt() ->> 'session_id';
  d public.pd_devices;
begin
  if v_user is null or v_session is null then raise exception 'pd:signed_out' using errcode = '42501'; end if;

  -- one session is one device: a widget session can't also register itself as an app
  select * into d from public.pd_devices where session_id = v_session for update;
  if not found then
    select * into d from public.pd_devices where id = p_device for update;
  end if;

  if d.id is null then
    insert into public.pd_devices (id, user_id, session_id, kind, label)
    values (p_device, v_user, v_session, p_kind, left(coalesce(p_label, ''), 60)) returning * into d;
  else
    if d.user_id <> v_user or d.kind <> p_kind then raise exception 'pd:device_mismatch' using errcode = '42501'; end if;
    if d.revoked_at is not null then raise exception 'pd:device_revoked' using errcode = '42501'; end if;
    -- after a new sign-in session_id changes, and Part 2's write grants, which name the session, stop matching
    update public.pd_devices set session_id = v_session, label = left(coalesce(p_label, ''), 60), last_seen_at = now()
    where id = d.id returning * into d;
  end if;
  return jsonb_build_object('id', d.id, 'kind', d.kind, 'label', d.label);
end $$;

create function public.pd_revoke_device(p_device uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pd_devices set revoked_at = now() where id = p_device and user_id = auth.uid();
$$;

-- ---------- Functions: what the widget reads (run as the caller, so the policies above apply) ----------

create function public.pd_my_parties() returns table (party_id text, name text, updated_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select p.party_id, p.name, p.updated_at from public.pd_parties p order by p.updated_at desc limit 200;
$$;

create function public.pd_my_live_nights() returns table (
  id uuid, room text, night_id text, code text, party_id text, party_name text, started_at timestamptz,
  ended_at timestamptz, last_active_at timestamptz, head_seq bigint, is_owner boolean,
  my_player_id text, my_name_key text)
language sql stable security invoker set search_path = '' as $$
  select l.id, l.room, l.night_id, l.code, l.party_id, l.party_name, l.started_at,
         l.ended_at, l.last_active_at, l.head_seq, l.owner_id = auth.uid(),
         (select p.player_id from public.pd_player_links p where p.link_id = l.id and p.user_id = auth.uid()),
         (select a.name_key from public.pd_player_aliases a where a.user_id = auth.uid())
  from public.pd_live_links l
  where l.last_active_at > now() - interval '30 days'
  order by l.last_active_at desc limit 50;
$$;

-- ---------- Functions: what the app publishes (the widget never calls these) ----------

-- Replaces the caller's party list. p_parties: [{"id": "...", "name": "..."}]
create function public.pd_publish_parties(p_parties jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'pd:signed_out' using errcode = '42501'; end if;
  if jsonb_typeof(p_parties) is distinct from 'array' or jsonb_array_length(p_parties) > 200 then
    raise exception 'pd:bad_input' using errcode = '22023';
  end if;
  delete from public.pd_parties where user_id = v_user;
  insert into public.pd_parties (user_id, party_id, name)
  select distinct on (x ->> 'id') v_user, x ->> 'id', left(coalesce(x ->> 'name', ''), 80)
  from jsonb_array_elements(p_parties) x where x ->> 'id' is not null;
end $$;

-- Announces a live night. Knowing the code is what proves you're in the night, so the room is worked out from it here,
-- and a second account that publishes the same night joins the existing row.
create function public.pd_publish_live(
  p_code text, p_night_id text, p_party_id text default null, p_party_name text default null,
  p_started_at timestamptz default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_room text;
  v_id uuid;
begin
  if v_user is null then raise exception 'pd:signed_out' using errcode = '42501'; end if;
  if p_code is null or p_code !~ '^[A-Z2-9]{7}4$' then raise exception 'pd:bad_code' using errcode = '22023'; end if;
  v_room := left(encode(sha256(convert_to('pour-decisions room ' || p_code, 'UTF8')), 'hex'), 24);

  insert into public.pd_live_links as l (owner_id, room, night_id, code, party_id, party_name, started_at)
  values (v_user, v_room, p_night_id, p_code, p_party_id, left(p_party_name, 80), p_started_at)
  on conflict (room, night_id) do update set
    last_active_at = now(),
    started_at = coalesce(l.started_at, excluded.started_at),
    party_id   = case when l.owner_id = v_user then coalesce(excluded.party_id, l.party_id) else l.party_id end,
    party_name = case when l.owner_id = v_user then coalesce(excluded.party_name, l.party_name) else l.party_name end
  returning l.id into v_id;

  insert into public.pd_live_members (link_id, user_id) values (v_id, v_user) on conflict do nothing;
  return v_id;
end $$;

create function public.pd_end_live(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.pd_is_member(p_link) then raise exception 'pd:not_member' using errcode = '42501'; end if;
  update public.pd_live_links set ended_at = coalesce(ended_at, now()) where id = p_link;
end $$;

-- ---------- Who may call what: signed-in users only ----------

revoke all on function
  public.pd_is_member(uuid), public.pd_register_device(uuid, text, text), public.pd_revoke_device(uuid),
  public.pd_my_parties(), public.pd_my_live_nights(), public.pd_publish_parties(jsonb),
  public.pd_publish_live(text, text, text, text, timestamptz), public.pd_end_live(uuid)
from public, anon, authenticated;
grant execute on function
  public.pd_is_member(uuid), public.pd_register_device(uuid, text, text), public.pd_revoke_device(uuid),
  public.pd_my_parties(), public.pd_my_live_nights(), public.pd_publish_parties(jsonb),
  public.pd_publish_live(text, text, text, text, timestamptz), public.pd_end_live(uuid)
to authenticated;

commit;
