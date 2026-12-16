-- Applied to the live database as migration 20261001000530 (ci_report_input_compact).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create or replace function public.ci_report_input(p_secret text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r jsonb;
begin
  perform public.ci_check_secret(p_secret);
  select coalesce(jsonb_agg(a order by (a->>'is_own')::boolean desc),'[]') into r from (
    select jsonb_build_object(
      'username', c.username, 'is_own', c.is_own, 'followers', c.followers,
      'er_pct', (select s.engagement_rate from public.ci_snapshots s where s.competitor_id=c.id order by snap_date desc limit 1),
      'growth_30d', c.followers - (select s.followers from public.ci_snapshots s where s.competitor_id=c.id and s.snap_date >= current_date-30 order by snap_date asc limit 1),
      'posts_30d', (select count(*) from public.ci_posts p where p.competitor_id=c.id and p.posted_at >= now()-interval '30 days'),
      'formats_60d', (select jsonb_object_agg(format, jsonb_build_object('n',cnt,'er',er)) from (
          select format, count(*) cnt, round(avg(engagement_rate),3) er from public.ci_posts p
          where p.competitor_id=c.id and p.posted_at >= now()-interval '60 days' group by format) f),
      'top_posts', (select jsonb_agg(jsonb_build_object('f',format,'likes',like_count,'com',comments_count,'er',engagement_rate,
                      'date',to_char(posted_at at time zone 'Africa/Cairo','Dy DD Mon HH24:00'),'cap',left(regexp_replace(coalesce(caption,''),'\s+',' ','g'),200))) from (
          select * from public.ci_posts p where p.competitor_id=c.id and p.posted_at >= now()-interval '60 days'
          order by engagement_rate desc nulls last limit 5) tp)
    ) a
    from public.ci_competitors c where c.status='active' and c.last_error is null and c.last_fetched_at is not null
  ) q;
  return r;
end $$;
revoke all on function public.ci_report_input(text) from public, authenticated;
grant execute on function public.ci_report_input(text) to anon;
