-- Applied to the live database as migration 20261001014214 (ci_report_input_full_er).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

do $$
declare d text; a text := $o$'avg_reel_views_60d', $o$;
begin
  select pg_get_functiondef('public.ci_report_input(text)'::regprocedure) into d;
  if position(a in d)=0 then raise exception 'pattern not found'; end if;
  d := replace(d, a, $n$'own_full_er_60d', case when c.is_own then (select round(sum(p.like_count+coalesce(p.comments_count,0)+coalesce(p.saved,0)+coalesce(p.shares,0)+coalesce(p.reposts,0))::numeric / nullif(sum(p.view_count),0) * 100, 2) from public.ci_posts p where p.competitor_id=c.id and p.like_count is not null and p.view_count > 0 and p.posted_at >= now()-interval '60 days') end,
      'avg_reel_views_60d', $n$);
  execute d;
end $$;
