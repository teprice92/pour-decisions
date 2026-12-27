-- Pour Decisions: tonight's game, live on several phones.
-- Run this once in Supabase, after 0002 (SQL Editor → New query → paste → Run).
-- A room holds one shared night. Its id is made from the code people join with, and the night is encrypted with that
-- code, so whoever has the code can read and change it, signed in or not. Only a party's room also keeps its code
-- here, where the party's members can see it: that's how the app finds tonight's game for them.

create table public.live (
  room text primary key check (room ~ '^[0-9a-f]{24}$'),
  party_id uuid unique references public.parties (id) on delete cascade,
  code text check (code ~ '^[A-Z2-9]{8}$'),
  body text not null check (octet_length(body) <= 3000000),
  rev integer not null default 1,
  playing boolean not null default true,
  hist text check (octet_length(hist) <= 400000),
  music text check (octet_length(music) <= 400000),
  xrev integer not null default 0,
  created_by uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint code_only_for_parties check ((party_id is null) = (code is null))
);
create index live_updated on public.live (updated_at);
alter table public.live enable row level security;
create policy "members see their party's live game" on public.live for select to authenticated using (party_id is not null and private.is_member(party_id));

-- Opens a room. A party has one game at a time: if one is already on, its code comes back and nothing is changed.
create function public.live_open(p_room text, p_party uuid, p_code text, p_body text, p_playing boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c text;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  delete from public.live where updated_at < now() - interval '3 days';
  if p_party is not null then
    perform 1 from public.parties where id = p_party for update; -- two phones starting at once take turns
    perform private.need_member(p_party);
    if (select personal from public.parties where id = p_party) then raise exception 'not a shared party'; end if;
    select code into c from public.live where party_id = p_party and playing and updated_at > now() - interval '18 hours';
    if c is not null then return jsonb_build_object('code', c, 'mine', false); end if;
    delete from public.live where party_id = p_party;
  else
    delete from public.live where room in (select room from public.live where created_by = me and party_id is null order by updated_at desc offset 9);
  end if;
  insert into public.live (room, party_id, code, body, playing, created_by) values (p_room, p_party, case when p_party is null then null else p_code end, p_body, p_playing, me);
  return jsonb_build_object('code', p_code, 'mine', true);
end $$;

-- What's new since p_rev (the night) and p_xrev (past nights and music links). Null when the room is gone.
create function public.live_get(p_room text, p_rev integer, p_xrev integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('rev', l.rev, 'xrev', l.xrev, 'crew', l.party_id is not null, 'party', case when private.is_member(l.party_id) then l.party_id end,
    'body', case when l.rev > p_rev then l.body end, 'hist', case when l.xrev > p_xrev then l.hist end, 'music', case when l.xrev > p_xrev then l.music end)
  from public.live l where l.room = p_room;
$$;

-- Saves the night if nobody else did since p_base. If someone did, theirs comes back to be merged first.
create function public.live_save(p_room text, p_base integer, p_body text, p_playing boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  update public.live set body = p_body, playing = p_playing, rev = rev + 1, updated_at = now() where room = p_room and rev = p_base returning rev into r;
  if r is not null then return jsonb_build_object('ok', true, 'rev', r); end if;
  return (select jsonb_build_object('ok', false, 'rev', l.rev, 'body', l.body) from public.live l where l.room = p_room);
end $$;

create function public.live_extra(p_room text, p_kind text, p_body text) returns integer
language plpgsql security definer set search_path = '' as $$
declare r integer;
begin
  if p_kind not in ('history', 'music') or p_kind is null then raise exception 'unknown kind'; end if;
  update public.live set hist = case when p_kind = 'history' then p_body else hist end, music = case when p_kind = 'music' then p_body else music end,
    xrev = xrev + 1 where room = p_room returning xrev into r;
  return r;
end $$;

-- Someone who leaves or is taken out still knows the code, so the room closes. The other phones open a new one by themselves.
create function private.close_live() returns trigger
language plpgsql security definer set search_path = '' as $$
begin delete from public.live where party_id = old.party_id; return old; end $$;
create trigger close_live after delete on public.party_members for each row execute function private.close_live();

revoke all on public.live from anon, authenticated;
grant select (party_id, code, playing, updated_at) on public.live to authenticated;
revoke all on function private.close_live() from public, anon, authenticated;
revoke all on function public.live_open(text, uuid, text, text, boolean), public.live_get(text, integer, integer), public.live_save(text, integer, text, boolean), public.live_extra(text, text, text) from public, anon, authenticated;
grant execute on function public.live_open(text, uuid, text, text, boolean) to authenticated;
grant execute on function public.live_get(text, integer, integer), public.live_save(text, integer, text, boolean), public.live_extra(text, text, text) to anon, authenticated;
