-- Applied to the live database as migration 20261216022055 (phase1_hardening).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

revoke all on function public.hq_shoots_guard()        from public, anon, authenticated;
revoke all on function public.hq_shoot_autodone()      from public, anon, authenticated;
revoke all on function public.hq_studio_posts_guard()  from public, anon, authenticated;
revoke all on function public.hq_studio_ideas_stamp()  from public, anon, authenticated;
revoke all on function public.hq_content_guard()       from public, anon, authenticated;

revoke all on function public.hq_can_approve()                               from public, anon;
revoke all on function public.hq_studio_ok()                                 from public, anon;
revoke all on function public.hq_shoot_patch(uuid, text, text, jsonb, text)  from public, anon;
revoke all on function public.hq_shoot_make_cards(uuid, text[])              from public, anon;
grant execute on function public.hq_can_approve(), public.hq_studio_ok(),
  public.hq_shoot_patch(uuid, text, text, jsonb, text), public.hq_shoot_make_cards(uuid, text[]) to authenticated;

alter function public.hq_step_of(text)                  set search_path = public;
alter function public.hq_step_fields(text)              set search_path = public;
alter function public.hq_product_pillar(text)           set search_path = public;
alter function public.hq_fin_method_account(text)       set search_path = public;
alter function public.hq_fin_payroll_net(hq_fin_payroll) set search_path = public;

create index if not exists brief_comments_brief_id_idx   on public.brief_comments (brief_id);
create index if not exists ci_jobs_competitor_id_idx     on public.ci_jobs (competitor_id);
create index if not exists comments_task_id_idx          on public.comments (task_id);
create index if not exists edit_requests_task_id_idx     on public.edit_requests (task_id);
create index if not exists hq_fin_expenses_account_idx   on public.hq_fin_expenses (account_id);
create index if not exists hq_fin_payroll_account_idx    on public.hq_fin_payroll (account_id);
create index if not exists hq_studio_ideas_post_id_idx   on public.hq_studio_ideas (post_id);
create index if not exists hq_studio_posts_content_idx   on public.hq_studio_posts (content_id);
create index if not exists hq_studio_posts_editor_idx    on public.hq_studio_posts (editor);
create index if not exists maha_briefs_content_id_idx    on public.maha_briefs (content_id);
create index if not exists tasks_content_id_idx          on public.tasks (content_id);
create index if not exists ugc_applications_account_idx  on public.ugc_applications (account_id);

drop policy if exists ci_members_read on public.ci_members;
create policy ci_members_read on public.ci_members for select to authenticated
  using (user_id = (select auth.uid()) or public.ci_is_admin());
