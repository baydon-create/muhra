-- Applied to the live database as migration 20261001013544 (ci_report_input_views_er).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

do $$
declare d text;
  a1 text := $o$'er_pct', (select s.engagement_rate$o$;
  a2 text := $o$select format, count(*) cnt, round(avg(engagement_rate),3) er from public.ci_posts p$o$;
  a3 text := $o$jsonb_build_object('n',cnt,'er',er)$o$;
  a4 text := $o$'er',engagement_rate,$o$;
begin
  select pg_get_functiondef('public.ci_report_input(text)'::regprocedure) into d;
  if position(a1 in d)=0 or position(a2 in d)=0 or position(a3 in d)=0 or position(a4 in d)=0 then raise exception 'ci_report_input pattern not found'; end if;
  d := replace(d, a1, $n$'reel_er_views_60d', (select round(sum(p.like_count+coalesce(p.comments_count,0))::numeric / nullif(sum(p.view_count),0) * 100, 2) from public.ci_posts p where p.competitor_id=c.id and p.format='Reel' and p.like_count is not null and p.view_count > 0 and p.posted_at >= now()-interval '60 days'),
      'avg_reel_views_60d', (select round(avg(p.view_count)) from public.ci_posts p where p.competitor_id=c.id and p.format='Reel' and p.view_count is not null and p.posted_at >= now()-interval '60 days'),
      'er_pct', (select s.engagement_rate$n$);
  d := replace(d, a2, $n$select format, count(*) cnt, round(avg(engagement_rate),3) er,
            round(sum(like_count+coalesce(comments_count,0)) filter (where like_count is not null and view_count>0)::numeric / nullif(sum(view_count) filter (where like_count is not null and view_count>0),0) * 100, 2) er_views,
            round(avg(view_count)) views from public.ci_posts p$n$);
  d := replace(d, a3, $n$jsonb_build_object('n',cnt,'er',er,'er_views',er_views,'avg_views',views)$n$);
  d := replace(d, a4, $n$'er',engagement_rate,'views',view_count,'er_views',case when like_count is not null and view_count>0 then round((like_count+coalesce(comments_count,0))::numeric/view_count*100,2) end,$n$);
  execute d;
end $$;
