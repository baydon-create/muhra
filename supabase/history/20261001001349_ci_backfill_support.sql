-- Applied to the live database as migration 20261001001349 (ci_backfill_support).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.ci_competitors add column if not exists backfilled boolean not null default false;

drop function if exists public.ci_get_targets(text,bigint);
create function public.ci_get_targets(p_secret text, p_competitor_id bigint default null)
returns table(competitor_id bigint, username text, is_own boolean, first_fetch boolean, needs_backfill boolean)
language plpgsql security definer set search_path=public as $$
begin
  perform public.ci_check_secret(p_secret);
  return query select c.id, c.username, c.is_own, (c.last_fetched_at is null or c.last_error is not null), not c.backfilled
    from public.ci_competitors c
   where (p_competitor_id is null and c.status='active') or c.id=p_competitor_id
   order by c.id;
end $$;
revoke all on function public.ci_get_targets(text,bigint) from public, authenticated;
grant execute on function public.ci_get_targets(text,bigint) to anon;

create or replace function public.ci_mark_backfilled(p_secret text, p_competitor_id bigint) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform public.ci_check_secret(p_secret);
  update public.ci_competitors set backfilled=true where id=p_competitor_id;
end $$;
revoke all on function public.ci_mark_backfilled(text,bigint) from public, authenticated;
grant execute on function public.ci_mark_backfilled(text,bigint) to anon;
