-- runs after rules.sql, with its helpers
set role authenticated; set test.uid = '00000000-0000-0000-0000-00000000000a';
select pg_temp.ok(public.save_settings('{"v":1}', 0) = 1, 'first save');
select pg_temp.ok(public.save_settings('{"v":9}', 0) is null, 'a phone that never saw them cannot overwrite');
select pg_temp.ok(public.save_settings('{"v":2}', 1) = 2, 'update');
select pg_temp.ok(public.save_settings('{"v":9}', 1) is null, 'an old copy cannot overwrite');
select pg_temp.ok((select data ->> 'v' from public.settings) = '2', 'the newer copy is kept');
select pg_temp.fails('update public.settings set data = ''{}''', '42501', 'writing to the table directly');
select pg_temp.fails('select public.save_settings(''[]'', 2)', '23514', 'something that is not settings');
set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(*) from public.settings) = 0, 'nobody else can read them');
select pg_temp.ok(public.save_settings('{"v":5}', 0) = 1 and (select count(*) from public.settings) <= 1, 'everyone has their own');
set role anon; set test.uid = '';
select pg_temp.fails('select * from public.settings', '42501', 'reading while signed out');
select pg_temp.fails('select public.save_settings(''{}'', 0)', '42501', 'saving while signed out');
reset role;
select pg_temp.ok((select string_agg(data ->> 'v', ',' order by user_id) from public.settings) = '2,5', 'no mix-ups');
