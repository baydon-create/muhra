-- Applied to the live database as migration 20261122065749 (lock_team_tables_to_members).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


-- Tasks app + HQ tables: signed-in active team members only
do $$
declare t text;
begin
  foreach t in array array['tasks','comments','chat','maha_briefs','brief_comments','edit_requests'] loop
    execute format('drop policy if exists "allow all" on public.%I', t);
    execute format('drop policy if exists team_rw on public.%I', t);
    execute format('create policy team_rw on public.%I for all to authenticated using (public.hq_is_member()) with check (public.hq_is_member())', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- team list: members can read; all changes go through the team-admin server function
drop policy if exists anon_all on public.team_members;
drop policy if exists team_read on public.team_members;
create policy team_read on public.team_members for select to authenticated using (public.hq_is_member());
revoke all on public.team_members from anon;
revoke insert, update, delete on public.team_members from authenticated;
alter table public.team_members drop column if exists pin;

-- photos & push tokens: your own, or any if admin
drop policy if exists "allow all" on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (public.hq_is_member());
create policy profiles_write on public.profiles for all to authenticated
  using (user_id = public.hq_me() or public.hq_is_admin()) with check (user_id = public.hq_me() or public.hq_is_admin());
revoke all on public.profiles from anon;

drop policy if exists "allow all" on public.push_tokens;
create policy push_tokens_own on public.push_tokens for all to authenticated
  using (user_id = public.hq_me() or public.hq_is_admin()) with check (user_id = public.hq_me());
revoke all on public.push_tokens from anon;

-- HQ
drop policy if exists "allow all" on public.hq_content;
create policy hq_content_rw on public.hq_content for select to authenticated using (public.hq_is_member());
create policy hq_content_ins on public.hq_content for insert to authenticated with check (public.hq_is_member());
create policy hq_content_upd on public.hq_content for update to authenticated using (public.hq_is_member()) with check (public.hq_is_member());
create policy hq_content_del on public.hq_content for delete to authenticated using (public.hq_is_admin());

drop policy if exists "allow all" on public.hq_comments;
create policy hq_comments_read on public.hq_comments for select to authenticated using (public.hq_is_member());
create policy hq_comments_ins on public.hq_comments for insert to authenticated with check (public.hq_is_member() and author = public.hq_me());
create policy hq_comments_mod on public.hq_comments for update to authenticated using (author = public.hq_me() or public.hq_is_admin()) with check (author = public.hq_me() or public.hq_is_admin());
create policy hq_comments_del on public.hq_comments for delete to authenticated using (author = public.hq_me() or public.hq_is_admin());

drop policy if exists "allow all" on public.hq_activity;
create policy hq_activity_read on public.hq_activity for select to authenticated using (public.hq_is_member());
create policy hq_activity_ins on public.hq_activity for insert to authenticated with check (public.hq_is_member() and actor = public.hq_me());
revoke all on public.hq_content, public.hq_comments, public.hq_activity from anon;

-- file uploads: members only (files keep their existing public links for viewing)
drop policy if exists "allow all storage" on storage.objects;
drop policy if exists team_files_read on storage.objects;
drop policy if exists team_files_write on storage.objects;
drop policy if exists team_files_update on storage.objects;
drop policy if exists team_files_delete on storage.objects;
create policy team_files_read on storage.objects for select to authenticated using (bucket_id = 'task-attachments' and public.hq_is_member());
create policy team_files_write on storage.objects for insert to authenticated with check (bucket_id = 'task-attachments' and public.hq_is_member());
create policy team_files_update on storage.objects for update to authenticated using (bucket_id = 'task-attachments' and public.hq_is_member());
create policy team_files_delete on storage.objects for delete to authenticated using (bucket_id = 'task-attachments' and public.hq_is_member());

-- research functions: members only
create or replace function public.hq_top_competitor_posts(p_days int default 14, p_limit int default 30, p_format text default null, p_kind text default 'competitor')
returns table(post_id text, username text, kind text, caption text, format text, permalink text, thumb text, posted_at timestamptz, likes int, comments int, views bigint, er numeric)
language sql stable security definer set search_path = public as $$
  select p.id::text, c.username, c.kind, left(p.caption, 400), p.format, p.permalink,
         coalesce(p.thumbnail_url, p.media_url), p.posted_at,
         p.like_count::int, p.comments_count::int, p.view_count::bigint, p.engagement_rate::numeric
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where public.hq_is_member()
    and c.is_own = false and c.status = 'active'
    and (p_kind is null or c.kind = p_kind)
    and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)))
    and (p_format is null or p.format = p_format)
  order by p.engagement_rate desc nulls last, p.like_count desc nulls last
  limit greatest(1, least(p_limit, 60));
$$;
create or replace function public.hq_own_stats(p_days int default 7)
returns table(posts int, reels int, likes bigint, comments bigint, views bigint, reach bigint, saved bigint, shares bigint, avg_er numeric, followers int)
language sql stable security definer set search_path = public as $$
  select count(*)::int, count(*) filter (where p.format='Reel')::int,
         coalesce(sum(p.like_count),0)::bigint, coalesce(sum(p.comments_count),0)::bigint,
         coalesce(sum(p.view_count),0)::bigint, coalesce(sum(p.reach),0)::bigint,
         coalesce(sum(p.saved),0)::bigint, coalesce(sum(p.shares),0)::bigint,
         round(avg(p.engagement_rate)::numeric, 4),
         (select followers::int from ci_competitors where is_own limit 1)
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where public.hq_is_member() and c.is_own and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)));
$$;
revoke all on function public.hq_top_competitor_posts(int,int,text,text), public.hq_own_stats(int) from public, anon;
grant execute on function public.hq_top_competitor_posts(int,int,text,text), public.hq_own_stats(int) to authenticated;
revoke all on function public.hq_admin_transfer(text,text), public.hq_notify_trigger(), public.hq_touch() from public, anon, authenticated;
