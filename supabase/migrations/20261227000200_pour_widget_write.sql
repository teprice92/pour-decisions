-- ============================================================================
-- NOT APPLIED. Needs 20261227000100_pour_widget_read.sql first.
-- Part 2: writing from signed-in devices, and linking accounts to players.
--
-- Applying this does NOT turn writing on. A write needs all of:
--   1. pd_write_config.enabled = true   (off here; only the SQL editor can change it)
--   2. an unexpired pd_write_grants row for this night, this device and its current sign-in
--   3. the client's own `enabled: true`
-- Additive only: it never calls or alters live_save, live_extra, live_open or any existing table.
-- ============================================================================
begin;

create table public.pd_write_config (
  only_row boolean primary key default true check (only_row),
  enabled  boolean not null default false
);
insert into public.pd_write_config default values;

create table public.pd_write_grants (
  link_id    uuid not null references public.pd_live_links (id) on delete cascade,
  device_id  uuid not null references public.pd_devices (id) on delete cascade,
  session_id text not null,   -- the device's sign-in when it was granted; a new sign-in needs a new grant
  granted_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (link_id, device_id)
);

-- Append-only log. body is encrypted with the night's code, so the server orders events without reading them.
create table public.pd_live_events (
  link_id    uuid not null references public.pd_live_links (id) on delete cascade,
  seq        bigint not null,
  idem_key   uuid not null,
  device_id  uuid not null,   -- no foreign key: the log outlives a deleted device
  user_id    uuid not null,
  body       text not null check (char_length(body) between 40 and 16384 and body ~ '^[A-Za-z0-9_-]+$'),
  created_at timestamptz not null default now(),
  primary key (link_id, seq),
  unique (link_id, idem_key)
);

alter table public.pd_write_config enable row level security;   -- no policy: invisible to clients
alter table public.pd_write_grants enable row level security;
alter table public.pd_live_events  enable row level security;
revoke all on public.pd_write_config, public.pd_write_grants, public.pd_live_events from public, anon, authenticated;
grant select on public.pd_write_grants, public.pd_live_events to authenticated;
create policy pd_grants_member on public.pd_write_grants for select to authenticated using (public.pd_is_member(link_id));
create policy pd_events_member on public.pd_live_events  for select to authenticated using (public.pd_is_member(link_id));

create function public.pd_write_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.pd_write_config), false);
$$;

-- ---------- Turning writing on for one device on one night ----------

-- Only the night's owner, and only from a session registered as an app: a widget can't grant itself access.
create function public.pd_grant_write(p_link uuid, p_device uuid, p_hours int default 18) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_session text; v_until timestamptz;
begin
  if not public.pd_write_enabled() then raise exception 'pd:write_disabled' using errcode = '42501'; end if;
  if not exists (select 1 from public.pd_live_links where id = p_link and owner_id = auth.uid() and ended_at is null) then
    raise exception 'pd:not_owner' using errcode = '42501';
  end if;
  if not exists (select 1 from public.pd_devices where user_id = auth.uid() and kind = 'app' and revoked_at is null
                 and session_id = auth.jwt() ->> 'session_id') then
    raise exception 'pd:grant_from_app' using errcode = '42501';
  end if;
  select d.session_id into v_session from public.pd_devices d
    join public.pd_live_members m on m.user_id = d.user_id and m.link_id = p_link
    where d.id = p_device and d.revoked_at is null;
  if v_session is null then raise exception 'pd:device_not_in_night' using errcode = '42501'; end if;

  v_until := now() + make_interval(hours => least(greatest(coalesce(p_hours, 18), 1), 48));
  insert into public.pd_write_grants (link_id, device_id, session_id, granted_by, expires_at)
  values (p_link, p_device, v_session, auth.uid(), v_until)
  on conflict (link_id, device_id) do update set
    session_id = excluded.session_id, granted_by = excluded.granted_by, created_at = now(), expires_at = excluded.expires_at;
  return v_until;
end $$;

create function public.pd_revoke_write(p_link uuid, p_device uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pd_live_links where id = p_link and owner_id = auth.uid()) then
    raise exception 'pd:not_owner' using errcode = '42501';
  end if;
  delete from public.pd_write_grants where link_id = p_link and device_id = p_device;
end $$;

-- Devices the owner can choose from: those of every account in the night.
create function public.pd_night_devices(p_link uuid) returns table (
  id uuid, kind text, label text, is_mine boolean, last_seen_at timestamptz, write_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, d.kind, d.label, d.user_id = auth.uid(), d.last_seen_at,
         (select g.expires_at from public.pd_write_grants g
          where g.link_id = p_link and g.device_id = d.id and g.session_id = d.session_id and g.expires_at > now())
  from public.pd_devices d
  join public.pd_live_members m on m.user_id = d.user_id and m.link_id = p_link
  where d.revoked_at is null
    and exists (select 1 from public.pd_live_links l where l.id = p_link and l.owner_id = auth.uid())
  order by d.last_seen_at desc;
$$;

-- ---------- Linking an account to a player ----------

-- You can only link yourself, and a player can only belong to one account a night. A null player unlinks.
create function public.pd_claim_player(p_link uuid, p_player_id text, p_name_key text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.pd_write_enabled() then raise exception 'pd:write_disabled' using errcode = '42501'; end if;
  if not public.pd_is_member(p_link) then raise exception 'pd:not_member' using errcode = '42501'; end if;
  if p_player_id is null then
    delete from public.pd_player_links where link_id = p_link and user_id = auth.uid();
    return;
  end if;
  begin
    insert into public.pd_player_links (link_id, user_id, player_id) values (p_link, auth.uid(), p_player_id)
    on conflict (link_id, user_id) do update set player_id = excluded.player_id;
  exception when unique_violation then
    raise exception 'pd:player_taken' using errcode = '23505';
  end;
  if p_name_key is not null then
    insert into public.pd_player_aliases (user_id, name_key) values (auth.uid(), lower(trim(p_name_key)))
    on conflict (user_id) do update set name_key = excluded.name_key;
  end if;
end $$;

-- ---------- The log ----------

create function public.pd_events_since(p_link uuid, p_after bigint default 0) returns table (
  seq bigint, idem_key uuid, device_id uuid, body text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select e.seq, e.idem_key, e.device_id, e.body, e.created_at from public.pd_live_events e
  where e.link_id = p_link and e.seq > p_after order by e.seq limit 200;
$$;

-- Adds one event if the caller has seen every event before it.
--   {"status":"ok","seq":n,"duplicate":false}  added
--   {"status":"ok","seq":n,"duplicate":true}   this idempotency key was already added; nothing changed
--   {"status":"stale","head":n}                someone else wrote first; read their events, then try again
create function public.pd_append_event(p_link uuid, p_device uuid, p_expected_seq bigint, p_key uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_session text := auth.jwt() ->> 'session_id';
  l public.pd_live_links;
  e public.pd_live_events;
begin
  if v_user is null then raise exception 'pd:signed_out' using errcode = '42501'; end if;
  if p_key is null or p_expected_seq is null then raise exception 'pd:bad_input' using errcode = '22023'; end if;
  if not public.pd_is_member(p_link) then raise exception 'pd:not_member' using errcode = '42501'; end if;
  if not exists (select 1 from public.pd_devices where id = p_device and user_id = v_user
                 and session_id = v_session and revoked_at is null) then
    raise exception 'pd:not_this_device' using errcode = '42501';
  end if;

  -- the row lock makes writers to one night take turns, so numbers never repeat or skip
  select * into l from public.pd_live_links where id = p_link for update;

  -- before the write checks: a retry of something already saved should succeed even if access has since ended
  select * into e from public.pd_live_events where link_id = p_link and idem_key = p_key;
  if found then
    if e.device_id <> p_device then raise exception 'pd:key_reused' using errcode = '22023'; end if;
    return jsonb_build_object('status', 'ok', 'seq', e.seq, 'duplicate', true);
  end if;

  if not public.pd_write_enabled() then raise exception 'pd:write_disabled' using errcode = '42501'; end if;
  if not exists (select 1 from public.pd_write_grants where link_id = p_link and device_id = p_device
                 and session_id = v_session and expires_at > now()) then
    raise exception 'pd:not_granted' using errcode = '42501';
  end if;
  if l.ended_at is not null then raise exception 'pd:night_ended' using errcode = '22023'; end if;
  if p_expected_seq <> l.head_seq then return jsonb_build_object('status', 'stale', 'head', l.head_seq); end if;

  insert into public.pd_live_events (link_id, seq, idem_key, device_id, user_id, body)
  values (p_link, l.head_seq + 1, p_key, p_device, v_user, p_body);
  update public.pd_live_links set head_seq = l.head_seq + 1, last_active_at = now() where id = p_link;
  return jsonb_build_object('status', 'ok', 'seq', l.head_seq + 1, 'duplicate', false);
end $$;

revoke all on function
  public.pd_write_enabled(), public.pd_grant_write(uuid, uuid, int), public.pd_revoke_write(uuid, uuid),
  public.pd_night_devices(uuid), public.pd_claim_player(uuid, text, text), public.pd_events_since(uuid, bigint),
  public.pd_append_event(uuid, uuid, bigint, uuid, text)
from public, anon, authenticated;
grant execute on function
  public.pd_grant_write(uuid, uuid, int), public.pd_revoke_write(uuid, uuid),
  public.pd_night_devices(uuid), public.pd_claim_player(uuid, text, text), public.pd_events_since(uuid, bigint),
  public.pd_append_event(uuid, uuid, bigint, uuid, text)
to authenticated;

commit;
