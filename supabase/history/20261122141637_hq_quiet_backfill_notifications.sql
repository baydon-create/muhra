-- Applied to the live database as migration 20261122141637 (hq_quiet_backfill_notifications).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- 1) The Telegram notify trigger stays silent while hq.silent = '1' (set only for the current transaction).
do $$
declare d text := pg_get_functiondef('public.hq_notify_trigger'::regproc);
begin
  d := replace(d, E'begin\n  if new.stage is distinct from old.stage and new.stage in',
                  E'begin\n  if current_setting(''hq.silent'', true) = ''1'' then return new; end if;\n  if new.stage is distinct from old.stage and new.stage in');
  execute d;
end $$;

-- 2) hq_publish_apply mutes notifications for old content (folder day before yesterday) it marks as posted.
do $$
declare d text := pg_get_functiondef('public.hq_publish_apply'::regproc);
begin
  d := replace(d, E'    select * into c from hq_content where id = cid;',
                  E'    select * into c from hq_content where id = cid;\n    perform set_config(''hq.silent'', case when target = ''posted'' and q.post_date < current_date - 1 then ''1'' else ''0'' end, true);');
  d := replace(d, E'  return n;\nend', E'  perform set_config(''hq.silent'', ''0'', true);\n  return n;\nend');
  execute d;
end $$;
revoke all on function public.hq_publish_apply() from public, anon, authenticated;
