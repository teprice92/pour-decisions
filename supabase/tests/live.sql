-- runs after settings.sql. Ann and Bo share a party; a guest has no account.
create function pg_temp.room(n int) returns text language sql as $$ select lpad(n::text, 24, '0') $$;
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into t select 'live', public.create_party('Live crew', 'Ann');
insert into t select 'livecode', pg_temp.party('Live crew') ->> 'invite';
select pg_temp.ok(public.live_open(pg_temp.room(1), pg_temp.g('live'), 'AAAABBB4', 'one', true) = '{"code":"AAAABBB4","mine":true}', 'open');
select pg_temp.ok(public.live_open(pg_temp.room(2), pg_temp.g('live'), 'CCCCDDD4', 'two', true) = '{"code":"AAAABBB4","mine":false}', 'one game at a time');
select pg_temp.fails(format('select public.live_open(%L, %L, %L, %L, true)', pg_temp.room(3), public.my_parties() -> 0 ->> 'id', 'CCCCDDD4', 'x'), null, 'a room for the personal party');
select pg_temp.fails('select body from public.live', '42501', 'reading a room directly');
select pg_temp.fails('update public.live set playing = false', '42501', 'changing a room directly');
select pg_temp.ok(public.live_open(pg_temp.room(4), null, 'EEEEFFF4', 'solo', true) ->> 'mine' = 'true', 'a room without a party');
select pg_temp.ok((select string_agg(code, ',') from public.live) = 'AAAABBB4', 'only the party''s code can be looked up');

set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(code) from public.live) = 0, 'others do not see it');
select pg_temp.fails(format('select public.live_open(%L, %L, %L, %L, true)', pg_temp.room(5), pg_temp.g('live'), 'CCCCDDD4', 'x'), '42501', 'opening a room for another party');
select public.join_party((select v from t where k = 'livecode'), 'Bo');
select pg_temp.ok((select code from public.live where playing) = 'AAAABBB4', 'a member finds the game');
select pg_temp.ok(public.live_get(pg_temp.room(1), 0, 0) ->> 'party' = pg_temp.g('live')::text, 'and is told which party');

set role anon; set test.uid = '';
select pg_temp.fails('select code from public.live', '42501', 'listing rooms while signed out');
select pg_temp.fails(format('select public.live_open(%L, null, %L, %L, true)', pg_temp.room(6), 'CCCCDDD4', 'x'), '42501', 'opening a room while signed out');
select pg_temp.ok((public.live_get(pg_temp.room(1), 0, 0) - 'hist' - 'music') = '{"rev":1,"xrev":0,"crew":true,"party":null,"body":"one"}', 'a guest with the code reads it, without the party id');
select pg_temp.ok(public.live_get(pg_temp.room(1), 1, 0) -> 'body' = 'null', 'nothing is sent twice');
select pg_temp.ok(public.live_save(pg_temp.room(1), 1, 'guest', true) = '{"ok":true,"rev":2}', 'and saves');
select pg_temp.ok(public.live_save(pg_temp.room(1), 1, 'old', true) = '{"ok":false,"rev":2,"body":"guest"}', 'an old copy cannot overwrite, and gets the newer one');
select pg_temp.ok(public.live_extra(pg_temp.room(1), 'music', 'm') = 1, 'send music links');
select pg_temp.ok(public.live_get(pg_temp.room(1), 2, 0) ->> 'music' = 'm' and public.live_get(pg_temp.room(1), 2, 1) -> 'music' = 'null', 'music links');
select pg_temp.fails(format('select public.live_extra(%L, null, %L)', pg_temp.room(1), 'm'), null, 'an unknown kind');
select pg_temp.ok(public.live_get(pg_temp.room(99), 0, 0) is null and public.live_save(pg_temp.room(99), 0, 'x', true) is null, 'no such room');

-- once it's over, or nobody has touched it for a day, the next game replaces it
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000b';
select public.live_save(pg_temp.room(1), 2, 'over', false);
select pg_temp.ok(public.live_open(pg_temp.room(7), pg_temp.g('live'), 'GGGGHHH4', 'next', true) ->> 'mine' = 'true', 'the next game');
select pg_temp.ok(public.live_get(pg_temp.room(1), 0, 0) is null, 'the old room is gone');
reset role; update public.live set updated_at = now() - interval '19 hours' where room = pg_temp.room(7); set role authenticated;
select pg_temp.ok(public.live_open(pg_temp.room(8), pg_temp.g('live'), 'JJJJKKK4', 'later', true) ->> 'mine' = 'true', 'a forgotten game does not block the next');
set test.uid = '00000000-0000-0000-0000-00000000000a';
select public.leave_party(pg_temp.g('live'), '00000000-0000-0000-0000-00000000000b');
select pg_temp.ok(public.live_get(pg_temp.room(8), 0, 0) is null and public.live_get(pg_temp.room(4), 0, 0) is not null, 'taking someone out closes the room they had the code to');
reset role; update public.live set updated_at = now() - interval '4 days'; set role authenticated;
select public.live_open(pg_temp.room(9), null, 'LLLLMMM4', 'x', true);
select pg_temp.ok(public.live_get(pg_temp.room(4), 0, 0) is null, 'old rooms are cleared');
reset role;
