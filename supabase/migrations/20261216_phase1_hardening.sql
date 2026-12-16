-- Phase 1 hardening (database checklist): lock functions, pin search paths, index foreign keys.

-- 1) Functions callable without signing in.
--    Trigger functions are never meant to be called directly (revoking EXECUTE does not stop the
--    trigger from firing). Signed-in-only helpers lose the anon grant.
--    Kept public on purpose: ci_* / hq_digest / hq_publish_sync / hq_tg_alert (n8n, each checks a secret)
--    and ugc_invite_info / ugc_submit_application (the public creator application form).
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

-- 2) Pin the search path of the remaining functions that had none.
alter function public.hq_step_of(text)                  set search_path = public;
alter function public.hq_step_fields(text)              set search_path = public;
alter function public.hq_product_pillar(text)           set search_path = public;
alter function public.hq_fin_method_account(text)       set search_path = public;
alter function public.hq_fin_payroll_net(hq_fin_payroll) set search_path = public;

-- 3) Indexes on foreign keys (lookups and deletes stay fast as data grows).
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

-- 4) ci_members policy: evaluate auth.uid() once per query, not once per row.
drop policy if exists ci_members_read on public.ci_members;
create policy ci_members_read on public.ci_members for select to authenticated
  using (user_id = (select auth.uid()) or public.ci_is_admin());
