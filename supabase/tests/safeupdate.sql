-- Supabase refuses an update or delete without a "where" when it comes from the app (its safeupdate setting), and this
-- local Postgres doesn't. So look for one in the functions as they stand after every migration.
do $$ declare bad text; begin
  select string_agg(p.proname || ': ' || btrim(x.m[1]), E'\n') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
      regexp_matches(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '((?:\mupdate\s+(?:public|private)\.\w+(?:\s+(?:as\s+)?\w+)?\s+set\M|\mdelete\s+from\M)[^;]*)', 'gi') x(m)
    where n.nspname in ('public', 'private') and x.m[1] !~* '\mwhere\M';
  if bad is not null then raise exception 'no where clause in %', bad; end if;
end $$;
