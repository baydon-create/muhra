-- Applied to the live database as migration 20261122143754 (ci_thumb_todo).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- Next posts whose thumbnail still needs a permanent copy. Fresh links first (they are the ones that still work);
-- a post that failed is retried after the daily fetch gives it a new link (updated_at > thumb_tried_at).
create or replace function public.ci_thumb_todo(p_limit int default 6)
returns table(id text, src text, media_type text, old_urls text[])
language sql security definer set search_path to 'public' as $$
  with picked as (
    select p.id from ci_posts p
    where p.thumb_url is null and coalesce(p.thumbnail_url, p.media_url) is not null
      and (p.thumb_tries < 3 or p.updated_at > coalesce(p.thumb_tried_at, 'epoch'))
      and p.thumb_tries < 50
    order by (p.updated_at > now() - interval '3 days') desc, p.posted_at desc
    limit greatest(1, least(p_limit, 30))
    for update skip locked
  )
  update ci_posts p set thumb_tried_at = now(), thumb_tries = p.thumb_tries + 1
  from picked where p.id = picked.id
  returning p.id, coalesce(p.thumbnail_url, p.media_url), p.media_type, array_remove(array[p.thumbnail_url, p.media_url], null);
$$;
revoke all on function public.ci_thumb_todo(int) from public, anon, authenticated;
