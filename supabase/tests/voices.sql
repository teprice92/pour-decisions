-- runs after live.sql. Ann owns the site; Bo is a friend.
\set ann '''00000000-0000-0000-0000-00000000000a'''
\set bo '''00000000-0000-0000-0000-00000000000b'''
grant all on t to service_role;
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into t select 'vp', public.create_party('Voice crew', 'Ann');
insert into t select 'vcode', pg_temp.party('Voice crew') ->> 'invite';
insert into t select 'annown', public.my_parties() -> 0 ->> 'id';
select pg_temp.fails('select public.voice_spend(auth.uid(), true, 1)', '42501', 'a phone claiming to be the owner');
select pg_temp.fails('select public.voice_state(auth.uid(), true)', '42501', 'a phone reading the limits');
select pg_temp.fails('select public.voice_share(auth.uid(), null, false, 1, 1)', '42501', 'a phone changing the limits');
select pg_temp.fails('select * from public.voice_usage', '42501', 'reading usage directly');
set test.uid = '00000000-0000-0000-0000-00000000000b'; select public.join_party((select v from t where k = 'vcode'), 'Bo');

set role service_role;
select pg_temp.ok((public.voice_state(:bo, false) ->> 'allowed')::boolean is false, 'being in a party is not enough');
select pg_temp.ok(public.voice_spend(:bo, false, 10) ->> 'why' = 'no', 'nor to spend');
select pg_temp.fails(format('select public.voice_share(%L, %L, true, null, null)', :bo, pg_temp.g('annown')), '42501', 'sharing with a party you are not in');
select pg_temp.fails(format('select public.voice_share(%L, %L, true, null, null)', :ann, pg_temp.g('annown')), '42501', 'sharing with the personal party');
select public.voice_share(:ann, pg_temp.g('vp'), true, 100, 150);
select pg_temp.ok(public.voice_state(:bo, false) = '{"allowed":true,"used":0,"limit":100}', 'a friend sees only their own numbers');
select pg_temp.ok(public.voice_spend(:bo, false, 90) = '{"ok":true,"used":90}', 'spend');
select pg_temp.ok(public.voice_spend(:bo, false, 11) = '{"ok":false,"why":"person","used":90}', 'the limit for each person');
select pg_temp.ok(public.voice_spend(:bo, false, -40) ->> 'used' = '50', 'given back');
select public.voice_share(:ann, null, null, 1000, null);
select pg_temp.ok(public.voice_spend(:bo, false, 101) ->> 'why' = 'total', 'the limit for all friends together');
select pg_temp.ok(public.voice_spend(:ann, true, 5000) ->> 'used' = '5000', 'the owner has no limit here');
select pg_temp.ok(public.voice_spend(:bo, false, 100) ->> 'ok' = 'true', 'and does not use up the friends'' share');
select pg_temp.ok(public.voice_state(:ann, true) ->> 'friends_used' = '150' and jsonb_array_length(public.voice_state(:ann, true) -> 'parties') = 1, 'the owner sees the total');
select pg_temp.fails(format('select public.voice_share(%L, null, null, -5, null)', :ann), '23514', 'a silly limit');
reset role; update public.voice_usage set month = '2001-01'; set role service_role;
select pg_temp.ok(public.voice_state(:bo, false) ->> 'used' = '0', 'a new month starts fresh');
-- when the owner leaves the party, or stops sharing, it ends
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a'; select public.leave_party(pg_temp.g('vp'), null);
set role service_role; select pg_temp.ok(not (public.voice_state(:bo, false) ->> 'allowed')::boolean, 'the owner left');
reset role;
