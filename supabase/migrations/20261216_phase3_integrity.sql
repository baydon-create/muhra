-- Phase 3: required fields and real links.
--
-- 1. Everyone who appears in past work has a team_members row: people (kind 'person'), people who left
--    (kind 'former': no login, in no list, name kept on their work) and automations (kind 'system').
--    Former and system rows are inactive with no login, so every permission check and notification skips them.
-- 2. Every "who" column points at team_members. Removing a member archives the row (team-admin), so links never break.
-- 3. Missing item links, required parents, allowed values, non-empty titles.
-- 4. Lists of people (helpers, assignees, sign-offs) may only hold known member ids.

-- 0) two push subscriptions were saved with the id inside quotes ("\"maha\"")
update public.push_tokens p set user_id = btrim(p.user_id, '"')
 where p.user_id like '"%"' and not exists (select 1 from public.push_tokens q where q.user_id = btrim(p.user_id, '"') and q.token = p.token);
delete from public.push_tokens where user_id like '"%"';

-- 1) member kinds + records for former members and automations
alter table public.team_members add column if not exists kind text not null default 'person';
alter table public.team_members drop constraint if exists team_members_kind_check;
alter table public.team_members add constraint team_members_kind_check check (kind in ('person', 'former', 'system'));
alter table public.team_members drop constraint if exists team_members_role_check;
alter table public.team_members add constraint team_members_role_check check (role in ('admin', 'member'));
alter table public.team_members drop constraint if exists team_members_kind_login_check;
alter table public.team_members add constraint team_members_kind_login_check check (kind = 'person' or (not active and user_id is null));

insert into public.team_members (id, name, initials, color, role, active, can_approve, kind) values
  ('bassant', 'Bassant', 'B', '#8a7f76', 'member', false, false, 'former'),
  ('moussa', 'Moussa', 'M', '#8a7f76', 'member', false, false, 'former'),
  ('deleted_member', 'عضو محذوف', '؟', '#8a7f76', 'member', false, false, 'former'),
  ('n8n', 'بوت النشر', 'n8n', '#6b7280', 'member', false, false, 'system'),
  ('shopify', 'Shopify', 'S', '#5e8e3e', 'member', false, false, 'system')
on conflict (id) do nothing;

-- 2) every "who" column points at a member record
do $$
declare r record;
begin
  for r in select * from (values
    ('brief_comments', 'author', 'restrict'), ('chat', 'author', 'restrict'), ('comments', 'author', 'restrict'),
    ('edit_requests', 'author', 'restrict'), ('hq_activity', 'actor', 'restrict'), ('hq_ads', 'sent_by', 'restrict'),
    ('hq_comments', 'author', 'restrict'), ('hq_content', 'owner', 'restrict'), ('hq_content', 'approved_by', 'restrict'),
    ('hq_content', 'created_by', 'restrict'), ('hq_fin_cash', 'created_by', 'restrict'), ('hq_fin_expenses', 'created_by', 'restrict'),
    ('hq_fin_payroll', 'created_by', 'restrict'), ('hq_fin_sales', 'created_by', 'restrict'), ('hq_fin_settings', 'updated_by', 'restrict'),
    ('hq_shoot_budget', 'updated_by', 'restrict'), ('hq_shoots', 'owner', 'restrict'), ('hq_shoots', 'approved_by', 'restrict'),
    ('hq_shoots', 'created_by', 'restrict'), ('hq_studio_ideas', 'created_by', 'restrict'), ('hq_studio_posts', 'created_by', 'restrict'),
    ('maha_briefs', 'created_by', 'restrict'), ('tasks', 'created_by', 'restrict'), ('team_members', 'suspended_by', 'restrict'),
    ('hq_fin_employees', 'member_id', 'set null'), ('profiles', 'user_id', 'cascade'), ('push_tokens', 'user_id', 'cascade')
  ) v(t, c, del) loop
    execute format('alter table public.%I drop constraint if exists %I', r.t, r.t || '_' || r.c || '_member_fkey');
    execute format('alter table public.%I add constraint %I foreign key (%I) references public.team_members(id) on update cascade on delete %s',
                   r.t, r.t || '_' || r.c || '_member_fkey', r.c, r.del);
    execute format('create index if not exists %I on public.%I (%I)', r.t || '_' || r.c || '_idx', r.t, r.c);
  end loop;
end $$;

-- 3a) item links that had no foreign key
alter table public.hq_content drop constraint if exists hq_content_brief_id_fkey;
alter table public.hq_content add constraint hq_content_brief_id_fkey foreign key (brief_id) references public.maha_briefs(id) on delete set null;
alter table public.hq_content drop constraint if exists hq_content_ad_id_fkey;
alter table public.hq_content add constraint hq_content_ad_id_fkey foreign key (ad_id) references public.hq_ads(id) on delete set null;
alter table public.maha_briefs drop constraint if exists maha_briefs_task_id_fkey;
alter table public.maha_briefs add constraint maha_briefs_task_id_fkey foreign key (task_id) references public.tasks(id) on delete set null;
create index if not exists hq_content_brief_id_idx on public.hq_content (brief_id);
create index if not exists hq_content_ad_id_idx on public.hq_content (ad_id);
create index if not exists maha_briefs_task_id_idx on public.maha_briefs (task_id);

-- 3b) comments and activity always belong to something
alter table public.comments alter column task_id set not null;
alter table public.brief_comments alter column brief_id set not null;
alter table public.edit_requests alter column task_id set not null;
alter table public.hq_activity alter column item_id set not null;

-- 3c) allowed values and non-empty titles
alter table public.tasks drop constraint if exists tasks_status_check;
alter table public.tasks add constraint tasks_status_check check (status in ('To Do', 'In Progress', 'Review', 'Done'));
alter table public.tasks drop constraint if exists tasks_priority_check;
alter table public.tasks add constraint tasks_priority_check check (priority is null or priority in ('Low', 'Medium', 'High', 'Urgent'));
alter table public.tasks drop constraint if exists tasks_title_check;
alter table public.tasks add constraint tasks_title_check check (length(btrim(title)) between 1 and 300);
alter table public.hq_content drop constraint if exists hq_content_title_check;
alter table public.hq_content add constraint hq_content_title_check check (length(btrim(title)) >= 1);
alter table public.team_members drop constraint if exists team_members_name_check;
alter table public.team_members add constraint team_members_name_check check (length(btrim(name)) between 1 and 80);

-- 4) lists of people hold real member ids only
create or replace function public.hq_check_member_list() returns trigger
language plpgsql security definer set search_path = public as $$
declare col text; v jsonb; ids text[]; bad text;
begin
  if current_setting('hq.restoring', true) = '1' then return new; end if;
  foreach col in array tg_argv loop
    v := to_jsonb(new) -> col;
    if tg_op = 'UPDATE' and v is not distinct from (to_jsonb(old) -> col) then continue; end if;
    ids := case jsonb_typeof(v) when 'array' then array(select jsonb_array_elements_text(v))
                                when 'string' then array[v #>> '{}'] else '{}' end;
    select x into bad from unnest(ids) x where x <> '' and not exists (select 1 from team_members m where m.id = x) limit 1;
    if bad is not null then raise exception 'unknown_member:%', bad using errcode = '23503'; end if;
  end loop;
  return new;
end $$;
revoke all on function public.hq_check_member_list() from public, anon, authenticated;

drop trigger if exists hq_check_members on public.hq_content;
create trigger hq_check_members before insert or update on public.hq_content for each row execute function public.hq_check_member_list('helpers');
drop trigger if exists hq_check_members on public.tasks;
create trigger hq_check_members before insert or update on public.tasks for each row execute function public.hq_check_member_list('assigned_to', 'signed_by');
drop trigger if exists hq_check_members on public.maha_briefs;
create trigger hq_check_members before insert or update on public.maha_briefs for each row execute function public.hq_check_member_list('assignees');
