-- Muhra HQ sample data for a dev copy (never for production).
-- Loaded by scripts/db/dev-copy.sh after the structure is restored: made-up people, cards, tasks and briefs,
-- so the hub can be tried and broken safely. No real names, customers, money or links.
-- Every demo login uses the password  muhra-dev-123
begin;

-- Logins (email = <username>@team.muhrastore.com, as the hub expects)
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, phone_change, phone_change_token, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.login || '@team.muhrastore.com',
       crypt('muhra-dev-123', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('member_id', u.login), now(), now(),
       '', '', '', '', '', '', '', ''   -- the login service can't read these as empty (null)
from (values ('d0000000-0000-4000-8000-000000000001'::uuid, 'demo_admin'),
             ('d0000000-0000-4000-8000-000000000002'::uuid, 'nour'),
             ('d0000000-0000-4000-8000-000000000003'::uuid, 'yara'),
             ('d0000000-0000-4000-8000-000000000004'::uuid, 'omar'),
             ('d0000000-0000-4000-8000-000000000005'::uuid, 'salma')) u(id, login)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now()
from auth.users u where u.id::text like 'd0000000-%'
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

-- Team: an admin, three members (one approver), one suspended member, one former member, the bots
insert into public.team_members (id, name, title, role, color, initials, user_id, active, can_approve, kind, suspended_at, suspended_by) values
  ('demo_admin', 'Demo Admin',  'مدير',          'admin',  '#5c3d2e', 'DA', 'd0000000-0000-4000-8000-000000000001', true,  true,  'person', null, null),
  ('nour',       'Nour Adel',   'محتوى',         'member', '#2d4a3e', 'NA', 'd0000000-0000-4000-8000-000000000002', true,  true,  'person', null, null),
  ('yara',       'Yara Samir',  'تصوير ومونتاج', 'member', '#3d3566', 'YS', 'd0000000-0000-4000-8000-000000000003', true,  false, 'person', null, null),
  ('omar',       'Omar Fathy',  'إعلانات',       'member', '#1e3a5f', 'OF', 'd0000000-0000-4000-8000-000000000004', true,  false, 'person', null, null),
  ('salma',      'Salma Hany',  'خدمة عملاء',    'member', '#7c4a1e', 'SH', 'd0000000-0000-4000-8000-000000000005', false, false, 'person', now() - interval '10 days', 'demo_admin'),
  ('old_member', 'Former Member', null,          'member', '#333333', 'FM', null,                                   false, false, 'former', null, null)
on conflict (id) do nothing;
insert into public.team_members (id, name, role, color, initials, active, can_approve, kind) values
  ('n8n', 'بوت النشر', 'member', '#333333', 'N', false, false, 'system'),
  ('shopify', 'Shopify', 'member', '#333333', 'S', false, false, 'system'),
  ('deleted_member', 'عضو محذوف', 'member', '#333333', '?', false, false, 'former')
on conflict (id) do nothing;

-- File buckets (the structure copy has the rules, not the buckets themselves)
insert into storage.buckets (id, name, public) values
  ('task-attachments', 'task-attachments', true), ('ci-thumbs', 'ci-thumbs', true)
on conflict (id) do nothing;

-- Tasks
insert into public.tasks (id, title, description, priority, status, assigned_to, created_by, deadline, signed_by) values
  ('d1000000-0000-4000-8000-000000000001', 'تصوير كولكشن الشتا', 'لقطات منتج على خلفية بيج + لقطتين لايف ستايل', 'High',   'In Progress', '["yara"]',         'demo_admin', current_date + 3, '{}'),
  ('d1000000-0000-4000-8000-000000000002', 'كتابة كابشن الجمعة',  null,                                           'Medium', 'To Do',       '["nour"]',         'demo_admin', current_date + 1, '{}'),
  ('d1000000-0000-4000-8000-000000000003', 'مراجعة حملة الإعلانات', 'قارن الأداء بالأسبوع اللي فات',             'Urgent', 'Review',      '["omar","nour"]',  'nour',       current_date,     '{}'),
  ('d1000000-0000-4000-8000-000000000004', 'رد على رسايل العملاء',  null,                                           'Low',    'Done',        '["salma"]',        'demo_admin', current_date - 5, '{demo_admin}'),
  ('d1000000-0000-4000-8000-000000000005', 'ترتيب ملفات الدرايف',  null,                                           null,     'To Do',       '[]',               'yara',       null,             '{}')
on conflict (id) do nothing;
insert into public.comments (task_id, author, text) values
  ('d1000000-0000-4000-8000-000000000001', 'demo_admin', 'متنسيش لقطة القماش من قريب'),
  ('d1000000-0000-4000-8000-000000000001', 'yara',       'تمام، هصور بكرة الصبح'),
  ('d1000000-0000-4000-8000-000000000003', 'omar',       'الريل التاني أحسن في الضغطات');

-- Content cards, one or more per stage
insert into public.hq_content (id, title, type, stage, owner, helpers, publish_date, platforms, pillar, hook, caption, created_by, private) values
  ('d2000000-0000-4000-8000-000000000001', 'فكرة: ٣ طرق للف الطرحة',      'reel',     'idea',      'nour', '{}',       null,              '{instagram,tiktok}', 'تعليمي / مقاسات', null,                         null, 'nour',       false),
  ('d2000000-0000-4000-8000-000000000002', 'سكريبت: عباية الشتا الجديدة', 'reel',     'script',    'nour', '{yara}',   current_date + 6,  '{instagram}',        'إطلاق منتج', 'أخيرًا العباية اللي كنتو مستنيينها', null, 'demo_admin', false),
  ('d2000000-0000-4000-8000-000000000003', 'تصوير لوك الخروج',            'carousel', 'shoot',     'yara', '{nour}',   current_date + 8,  '{instagram}',        'تنسيقات', null,                         null, 'nour',       false),
  ('d2000000-0000-4000-8000-000000000004', 'مونتاج: كواليس المصنع',       'reel',     'edit',      'yara', '{}',       current_date + 4,  '{instagram,tiktok}', 'كواليس',  'تعرفي العباية بتتعمل إزاي؟', null, 'demo_admin', false),
  ('d2000000-0000-4000-8000-000000000005', 'مراجعة: آراء العملاء',         'post',     'review',    'nour', '{}',       current_date + 2,  '{instagram}',        'براند',   null,                         'شكرًا لكل اللي جربوا مهرة', 'nour', false),
  ('d2000000-0000-4000-8000-000000000006', 'منشور الجمعة',                'post',     'posted',    'nour', '{}',       current_date - 2,  '{instagram}',        'عروض',    null,                         'جمعة مباركة', 'nour', false)
on conflict (id) do nothing;
insert into public.hq_comments (item_id, author, text) values
  ('d2000000-0000-4000-8000-000000000004', 'demo_admin', 'قصّر أول ٣ ثواني'),
  ('d2000000-0000-4000-8000-000000000005', 'yara',       'الصورة التانية محتاجة إضاءة أعلى');

-- Briefs
insert into public.maha_briefs (id, text, urgency, deadline, created_by, assignees, notes) values
  ('d3000000-0000-4000-8000-000000000001', 'عايزين ريل للخصم بتاع نهاية الشهر', 'Urgent', current_date + 5, 'demo_admin', '["nour","yara"]', null),
  ('d3000000-0000-4000-8000-000000000002', 'صور منتج للمجموعة الجديدة على الموقع', 'Normal', current_date + 10, 'demo_admin', '["yara"]',        'خلفية بيضا')
on conflict (id) do nothing;

commit;
