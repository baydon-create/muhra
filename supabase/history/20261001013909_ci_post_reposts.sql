-- Applied to the live database as migration 20261001013909 (ci_post_reposts).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.ci_posts add column if not exists reposts integer;
alter table public.ci_post_stats add column if not exists reposts integer;

do $$
declare d text;
  a1 text := $o$view_count, reach, saved, shares, total_interactions, avg_watch_ms, total_watch_ms, insights_at)$o$;
  a2 text := $o$nullif(x->'insights'->>'shares','')::int, nullif(x->'insights'->>'total_interactions','')::int,$o$;
  a3 text := $o$saved=coalesce(excluded.saved,p.saved), shares=coalesce(excluded.shares,p.shares),$o$;
  a4 text := $o$insert into public.ci_post_stats as s (post_id, snap_date, like_count, comments_count, view_count, reach, saved, shares)
  select p.id, today, p.like_count, p.comments_count, p.view_count, p.reach, p.saved, p.shares$o$;
  a5 text := $o$reach=excluded.reach, saved=excluded.saved, shares=excluded.shares;$o$;
begin
  select pg_get_functiondef('public.ci_ingest(text,jsonb)'::regprocedure) into d;
  if position(a1 in d)=0 or position(a2 in d)=0 or position(a3 in d)=0 or position(a4 in d)=0 or position(a5 in d)=0 then raise exception 'ci_ingest pattern not found'; end if;
  d := replace(d, a1, $n$view_count, reach, saved, shares, total_interactions, avg_watch_ms, total_watch_ms, insights_at, reposts)$n$);
  d := replace(d, a2, $n$nullif(x->'insights'->>'shares','')::int, nullif(x->'insights'->>'total_interactions','')::int,$n$);
  -- reposts value goes last in the select list, right after insights_at
  d := replace(d, $o$case when x ? 'insights' then now() end
  from jsonb_array_elements$o$, $n$case when x ? 'insights' then now() end,
    nullif(x->'insights'->>'reposts','')::int
  from jsonb_array_elements$n$);
  d := replace(d, a3, $n$saved=coalesce(excluded.saved,p.saved), shares=coalesce(excluded.shares,p.shares), reposts=coalesce(excluded.reposts,p.reposts),$n$);
  d := replace(d, a4, $n$insert into public.ci_post_stats as s (post_id, snap_date, like_count, comments_count, view_count, reach, saved, shares, reposts)
  select p.id, today, p.like_count, p.comments_count, p.view_count, p.reach, p.saved, p.shares, p.reposts$n$);
  d := replace(d, a5, $n$reach=excluded.reach, saved=excluded.saved, shares=excluded.shares, reposts=excluded.reposts;$n$);
  if position('nullif(x->''insights''->>''reposts'','''')::int' in d)=0 then raise exception 'reposts select not inserted'; end if;
  execute d;
end $$;
