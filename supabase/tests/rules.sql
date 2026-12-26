-- fails(query, sqlstate or null, what)
create function pg_temp.fails(q text, code text, what text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if code is null or sqlstate = code then return; end if;
    raise exception 'wrong refusal for "%": % %', what, sqlstate, sqlerrm;
  end;
  raise exception 'should have been refused: %', what;
end $$;
create function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$ begin if b is not true then raise exception 'failed: %', what; end if; end $$;
create function pg_temp.party(nm text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.my_parties()) x where x ->> 'name' = nm $$;
create temp table t (k text primary key, v text); grant all on t to authenticated, anon;
create function pg_temp.g(key text) returns uuid language sql as $$ select v::uuid from t where k = key $$;

-- Ann: a personal party, and one to share
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into t select 'mine', public.my_parties() -> 0 ->> 'id';
insert into t select 'fri', public.create_party('  Friday crew ', 'Ann');
insert into t select 'code', pg_temp.party('Friday crew') ->> 'invite';
do $$ declare c uuid := pg_temp.g('mine'); f uuid := pg_temp.g('fri'); begin
  perform pg_temp.ok(jsonb_array_length(public.my_parties()) = 2 and (public.my_parties() -> 0 ->> 'personal')::boolean, 'one personal party, listed first');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":1}', 0) = 1, 'first save');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":9}', 0) is null, 'a phone that never saw it cannot overwrite');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":2}', 1) = 2, 'update');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":9}', 1) is null, 'an old copy cannot overwrite');
  perform pg_temp.ok(public.delete_night(c, 'n1', 2) = 3, 'delete');
  perform pg_temp.ok((select deleted_at is not null and data ->> 'v' = '2' from public.nights), 'a deleted night keeps its data');
  perform pg_temp.ok(public.save_night(c, 'n1', '{"id":"n1","v":2}', 3) = 4, 'restore');
  perform pg_temp.ok(not public.move_night(c, f, 'n1', 3), 'an old copy cannot move it');
  perform pg_temp.ok(public.move_night(c, f, 'n1', 4), 'move');
  perform pg_temp.ok((select data ->> 'party' = f::text and deleted_at is null from public.nights where party_id = f), 'it is in the party');
  perform pg_temp.ok((select deleted_at is not null from public.nights where party_id = c), 'and out of the old one');
  perform pg_temp.ok(public.move_night(f, c, 'n1', 1), 'move back');
  perform pg_temp.ok((select not data ? 'party' and deleted_at is null from public.nights where party_id = c), 'and back');
  perform pg_temp.ok(public.move_night(c, f, 'n1', (select rev from public.nights where party_id = c)), 'and in again');
  perform public.save_night(c, 'secret', '{"id":"secret"}', 0);
  perform public.set_my_names(f, array[' Ann ', 'Annie', '']);
  perform pg_temp.ok(pg_temp.party('Friday crew') -> 'members' -> 0 -> 'names' = '["Ann", "Annie"]', 'names are kept in order');
end $$;
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', pg_temp.g('mine'), 'n2', '{"id":"other"}'), '23514', 'mismatched id');
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', pg_temp.g('mine'), '<b>', '{"id":"<b>"}'), '23514', 'unsafe id');
select pg_temp.fails('update public.nights set data = ''{}''', '42501', 'writing to the table directly');
select pg_temp.fails('delete from public.nights', '42501', 'erasing nights directly');
select pg_temp.fails('update public.parties set name = ''x''', '42501', 'changing a party directly');
select pg_temp.fails('insert into public.party_members (party_id, user_id) values (pg_temp.g(''fri''), auth.uid())', '42501', 'adding members directly');
select pg_temp.fails(format('select public.leave_party(%L, null)', pg_temp.g('mine')), null, 'leaving the personal party');

-- Bo: sees nothing until joining, then only the shared party
set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(*) from public.nights) + (select count(*) from public.parties) + (select count(*) from public.party_members) = 0, 'other parties are invisible');
select pg_temp.fails(format('select public.save_night(%L, %L, %L, 0)', pg_temp.g('fri'), 'x', '{"id":"x"}'), '42501', 'saving into another party');
select pg_temp.fails(format('select public.delete_night(%L, %L, 4)', pg_temp.g('fri'), 'n1'), '42501', 'deleting from another party');
select pg_temp.fails(format('select public.set_party_rules(%L, %L)', pg_temp.g('fri'), '[]'), '42501', 'changing another party''s rules');
select pg_temp.fails(format('select public.move_night(%L, %L, %L, 1)', pg_temp.g('fri'), public.my_parties() -> 0 ->> 'id', 'n1'), '42501', 'taking a night out of another party');
select pg_temp.fails(format('select public.move_night(%L, %L, %L, 1)', public.my_parties() -> 0 ->> 'id', pg_temp.g('fri'), 'n1'), '42501', 'putting a night into another party');
select pg_temp.fails(format('select public.leave_party(%L, null)', pg_temp.g('fri')), '42501', 'leaving a party you are not in');
select pg_temp.ok(public.join_party('NOPE', 'Bo') is null, 'a wrong code');
select pg_temp.ok(public.peek_party((select lower(v) from t where k = 'code')) ->> 'name' = 'Friday crew', 'the invite shows the name');
select pg_temp.ok(public.join_party((select v from t where k = 'code'), 'Bo') = pg_temp.g('fri'), 'join');
select pg_temp.ok(public.join_party((select v from t where k = 'code'), 'Bo') = pg_temp.g('fri'), 'joining twice is fine');
select pg_temp.ok((select string_agg(id, ',') from public.nights) = 'n1', 'only the party''s nights, never the other''s personal ones');
select pg_temp.fails(format('select public.set_my_names(%L, array[''annie''])', pg_temp.g('fri')), '23505', 'claiming someone else''s player');
select pg_temp.fails(format('select public.rename_party(%L, %L)', pg_temp.g('fri'), 'x'), '42501', 'a member renaming the party');
select pg_temp.fails(format('select public.leave_party(%L, %L)', pg_temp.g('fri'), '00000000-0000-0000-0000-00000000000a'), '42501', 'a member removing the owner');
select public.set_party_rules(pg_temp.g('fri'), '[{"id":"r"}]');

-- Ann takes Bo out: Bo loses access, and the old invite stops working
set test.uid = '00000000-0000-0000-0000-00000000000a';
select public.leave_party(pg_temp.g('fri'), '00000000-0000-0000-0000-00000000000b');
insert into t select 'code2', pg_temp.party('Friday crew') ->> 'invite';
set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(*) from public.nights) = 0, 'a removed member sees nothing');
select pg_temp.ok(public.join_party((select v from t where k = 'code'), 'Bo') is null, 'the old invite is dead');
select pg_temp.ok(public.join_party((select v from t where k = 'code2'), 'Bo') is not null, 'the new one works');
-- the owner leaves: someone else takes over; the last one out removes the party
set test.uid = '00000000-0000-0000-0000-00000000000a'; select public.leave_party(pg_temp.g('fri'), null);
set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((pg_temp.party('Friday crew') -> 'members' -> 0 ->> 'owner')::boolean, 'the next member becomes the owner');
select public.leave_party(pg_temp.g('fri'), null);

set role anon; set test.uid = '';
select pg_temp.fails('select * from public.nights', '42501', 'reading while signed out');
select pg_temp.fails('select public.my_parties()', '42501', 'listing parties while signed out');
select pg_temp.fails('select public.create_party(''x'', ''y'')', '42501', 'making a party while signed out');
select pg_temp.fails('select private.is_member(null)', '42501', 'using private functions');
select pg_temp.ok(public.ping() = 1, 'ping');
reset role;
select pg_temp.ok((select count(*) from public.parties where not personal) = 0 and (select count(*) from public.nights) = 2, 'the empty party is gone, personal nights are not');
