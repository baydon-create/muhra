-- Applied to the live database as migration 20261001013529 (ci_er_hidden_likes_null).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

do $$
declare d text; old text := $o$case when f > 0 then round(((coalesce(nullif(x->>'like_count','')::int,0)+coalesce(nullif(x->>'comments_count','')::int,0))::numeric / f) * 100, 3) end$o$;
begin
  select pg_get_functiondef('public.ci_ingest(text,jsonb)'::regprocedure) into d;
  if position(old in d) = 0 then raise exception 'ci_ingest ER expression not found'; end if;
  d := replace(d, old, $n$case when f > 0 and nullif(x->>'like_count','') is not null then round(((nullif(x->>'like_count','')::int+coalesce(nullif(x->>'comments_count','')::int,0))::numeric / f) * 100, 3) end$n$);
  execute d;
end $$;

-- hidden likes => unknown engagement, not zero
update public.ci_posts set engagement_rate = null where like_count is null and engagement_rate is not null;
