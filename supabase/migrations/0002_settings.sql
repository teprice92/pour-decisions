-- Pour Decisions: each person's own settings.
-- Run this once in Supabase, after 0001 (SQL Editor → New query → paste → Run).
-- Only the person themselves can read or change their row.

create table public.settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 500000),
  rev integer not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
create policy "people see their own settings" on public.settings for select to authenticated using (user_id = auth.uid());

-- p_base is the rev the phone last saw (0 = none yet). Returns the new rev, or null when another phone saved first.
create function public.save_settings(p_data jsonb, p_base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r integer;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if p_base = 0 then
    insert into public.settings (user_id, data) values (me, p_data) on conflict (user_id) do nothing returning rev into r;
  else
    update public.settings set data = p_data, rev = rev + 1, updated_at = now() where user_id = me and rev = p_base returning rev into r;
  end if;
  return r;
end $$;

revoke all on public.settings from anon, authenticated;
grant select on public.settings to authenticated;
revoke all on function public.save_settings(jsonb, integer) from public, anon, authenticated;
grant execute on function public.save_settings(jsonb, integer) to authenticated;
