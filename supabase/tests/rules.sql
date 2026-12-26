create function pg_temp.fails(q text, what text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then return; end;
  raise exception 'should have been refused: %', what;
end $$;
create function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$ begin if b is not true then raise exception 'failed: %', what; end if; end $$;
create temp table t (crew uuid); grant all on t to authenticated, anon;

set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into t select public.my_crew();
do $$ declare c uuid := (select crew from t); begin
  perform pg_temp.ok(public.my_crew() = c, 'the same crew every time');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":1}', 0) = 1, 'first save');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":9}', 0) is null, 'a phone that never saw it cannot overwrite');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":2}', 1) = 2, 'update');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":9}', 1) is null, 'an old copy cannot overwrite');
  perform pg_temp.ok((select data ->> 'v' from public.nights) = '2', 'the newer copy is kept');
  perform pg_temp.ok(public.delete_night(c, 'n1', 2) = 3, 'delete');
  perform pg_temp.ok((select deleted_at is not null and data ->> 'v' = '2' from public.nights), 'a deleted night keeps its data');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":2}', 3) = 4, 'restore');
  perform pg_temp.ok((select deleted_at is null from public.nights), 'restored');
end $$;
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', crew, 'n2', '{"id":"other"}'), 'mismatched id') from t;
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', crew, '<b>', '{"id":"<b>"}'), 'unsafe id') from t;
select pg_temp.fails('update public.nights set data = ''{}''', 'writing to the table directly');
select pg_temp.fails('delete from public.nights', 'erasing nights directly');
select pg_temp.fails('insert into public.crew_members select crew, auth.uid() from t', 'adding yourself to a crew');

set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(*) from public.nights) + (select count(*) from public.crews) + (select count(*) from public.crew_members) = 0, 'other crews are invisible');
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', crew, 'x', '{"id":"x"}'), 'saving into another crew') from t;
select pg_temp.fails(format('select public.delete_night(%L, %L, 4)', crew, 'n1'), 'deleting from another crew') from t;
select pg_temp.ok(public.my_crew() <> (select crew from t), 'a different person gets their own crew');

set role anon; set test.uid = '';
select pg_temp.fails('select * from public.nights', 'reading while signed out');
select pg_temp.fails('select public.my_crew()', 'making a crew while signed out');
select pg_temp.ok(public.ping() = 1, 'ping');
