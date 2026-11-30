-- Maha Studio (استوديو مها): the founder's faceless content, private to the studio members (Mohamed + Maha).
-- One post = one Reel/carousel with its script, faceless shot list, raw clips and edit.
-- A post can be shared with the team (for editing or help) one post at a time; shared posts are readable
-- by every member, and outside members can only change the editing fields (edit link, editor note, stage editing/review).
-- The idea bank (competitors, our own ideas, ideas found while shooting, brand-story chapters) stays private.
-- No post moves to editing or beyond while any shot is missing its «no face» check.

create table if not exists public.hq_studio_members (
  member_id text primary key references public.team_members(id) on delete cascade,
  added_by text,
  added_at timestamptz not null default now()
);
insert into public.hq_studio_members (member_id) select id from public.team_members where id in ('mohamed', 'maha') on conflict do nothing;

create or replace function public.hq_studio_ok()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.hq_studio_members s join public.team_members m on m.id = s.member_id
                where m.user_id = auth.uid() and m.active)
$$;

create table if not exists public.hq_studio_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  pillar text not null default 'styling' check (pillar in ('styling','story','behind')),
  stage text not null default 'planned' check (stage in ('planned','shooting','editing','review','ready','posted','archived')),
  post_date date,
  hook text,                                  -- on-screen hook, first 2 seconds
  voiceover text,                             -- Maha's words, Egyptian Arabic
  onscreen text,
  caption text,
  cta text,
  product_ids text[] not null default '{}',
  shots jsonb not null default '[]',          -- [{id,title,framing,corner,product_ids,movement,light,line,no_face,done}]
  raw_link text,                              -- Maha's raw clips folder
  edit_link text,                             -- the editor's cut
  editor text references public.team_members(id) on delete set null,
  editor_note text,
  post_url text,
  notes text,
  shared boolean not null default false,
  shared_at timestamptz,
  content_id uuid references public.hq_content(id) on delete set null,
  idea_id uuid,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stage_at timestamptz not null default now()
);
create index if not exists hq_studio_posts_date_idx on public.hq_studio_posts(post_date);
create index if not exists hq_studio_posts_shared_idx on public.hq_studio_posts(shared) where shared;

create table if not exists public.hq_studio_ideas (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 300),
  source text not null default 'custom' check (source in ('competitor','custom','shoot','story')),
  pillar text check (pillar in ('styling','story','behind')),
  framing text,                               -- framing codes, e.g. 'F2, F6'
  url text,
  note text,
  status text not null default 'new' check (status in ('new','planned','posted','dropped')),
  post_id uuid references public.hq_studio_posts(id) on delete set null,
  ord int,                                    -- brand-story chapter order
  created_by text,
  created_at timestamptz not null default now()
);

-- Access
alter table public.hq_studio_members enable row level security;
alter table public.hq_studio_posts enable row level security;
alter table public.hq_studio_ideas enable row level security;
revoke all on public.hq_studio_members, public.hq_studio_posts, public.hq_studio_ideas from anon;

drop policy if exists hq_studio_members_all on public.hq_studio_members;
create policy hq_studio_members_all on public.hq_studio_members for all to authenticated using (hq_studio_ok()) with check (hq_studio_ok());

drop policy if exists hq_studio_posts_read on public.hq_studio_posts;
drop policy if exists hq_studio_posts_ins on public.hq_studio_posts;
drop policy if exists hq_studio_posts_upd on public.hq_studio_posts;
drop policy if exists hq_studio_posts_del on public.hq_studio_posts;
create policy hq_studio_posts_read on public.hq_studio_posts for select to authenticated using (hq_studio_ok() or (shared and hq_is_member()));
create policy hq_studio_posts_ins on public.hq_studio_posts for insert to authenticated with check (hq_studio_ok());
create policy hq_studio_posts_upd on public.hq_studio_posts for update to authenticated using (hq_studio_ok() or (shared and hq_is_member())) with check (hq_studio_ok() or (shared and hq_is_member()));
create policy hq_studio_posts_del on public.hq_studio_posts for delete to authenticated using (hq_studio_ok());

drop policy if exists hq_studio_ideas_all on public.hq_studio_ideas;
create policy hq_studio_ideas_all on public.hq_studio_ideas for all to authenticated using (hq_studio_ok()) with check (hq_studio_ok());

-- Guard: stamps, outside members limited to editing fields, no-face check before editing
create or replace function public.hq_studio_posts_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); v_edit text; v_note text; v_stage text;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(me, new.created_by);
    if new.shared then new.shared_at := now(); end if;
    return new;
  end if;
  if not hq_studio_ok() then
    if not old.shared then raise exception 'studio_private' using errcode = '42501'; end if;
    v_edit := new.edit_link; v_note := new.editor_note; v_stage := new.stage;
    new := old;
    new.edit_link := v_edit; new.editor_note := v_note; new.updated_at := now();
    if v_stage in ('editing','review') then new.stage := v_stage; end if;
  end if;
  if new.shared and not old.shared then new.shared_at := now(); end if;
  if new.stage is distinct from old.stage then
    new.stage_at := now();
    if new.stage in ('editing','review','ready','posted') and exists (
      select 1 from jsonb_array_elements(coalesce(new.shots, '[]')) x where coalesce((x->>'no_face')::boolean, false) = false
    ) then
      raise exception 'face_check_missing' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists hq_studio_posts_guard on public.hq_studio_posts;
create trigger hq_studio_posts_guard before insert or update on public.hq_studio_posts for each row execute function public.hq_studio_posts_guard();

create or replace function public.hq_studio_ideas_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin new.created_by := coalesce(hq_me(), new.created_by); return new; end $$;
drop trigger if exists hq_studio_ideas_stamp on public.hq_studio_ideas;
create trigger hq_studio_ideas_stamp before insert on public.hq_studio_ideas for each row execute function public.hq_studio_ideas_stamp();

do $$ begin
  begin alter publication supabase_realtime add table public.hq_studio_posts; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.hq_studio_ideas; exception when duplicate_object then null; end;
end $$;

-- Seed: the playbook (brand-story chapters, idea bank, first 4 weeks), only on an empty studio
do $$
declare
  wk date := (date '2026-12-05');            -- first Saturday after launch; posts go Sun / Tue / Thu
  p_orchid text[] := coalesce((select array_agg(id) from hq_products where title ilike 'orchid coat%'), '{}');
  p_vest text[] := coalesce((select array_agg(id) from hq_products where title ilike 'muhra fur vest%'), '{}');
  p_samara text[] := coalesce((select array_agg(id) from hq_products where title ilike 'samara kaftan%'), '{}');
  p_corset text[] := coalesce((select array_agg(id) from hq_products where title ilike 'the muse corset%'), '{}');
  p_scarf text[] := coalesce((select array_agg(id) from hq_products where title ilike 'muhra gray signature scarf%'), '{}');
  sh jsonb;
begin
  if exists (select 1 from hq_studio_ideas) or exists (select 1 from hq_studio_posts) then return; end if;

  insert into hq_studio_ideas (title, source, pillar, framing, note, ord, created_by) values
  ('الفصل ١: ورق الشفاف', 'story', 'story', 'F4, F6, F10', 'وأنا صغيرة كنت بشف موديلات المجلات على ورق شفاف… — إيدين بتشف سكتش وصفحات مجلات قديمة', 1, 'mohamed'),
  ('الفصل ٢: اللي تحت العباية', 'story', 'story', 'F6', 'اللي شدني مش العباية… اللي تحتها — لقطة بطيئة على التطريز والطبقات', 2, 'mohamed'),
  ('الفصل ٣: دولاب أمريكا', 'story', 'story', 'F10, F4', 'أول اختبار حقيقي: شهر كامل لابسة من تصميمي — فلات لاي ولبس بيتحط في الشنطة', 3, 'mohamed'),
  ('الفصل ٤: سؤال هارودز', 'story', 'story', 'F3', 'وقفت في هارودز وسألت نفسي: ليه لأ؟ — لقطة من ورا ماشية وشنط وصور المدينة', 4, 'mohamed'),
  ('الفصل ٥: من زارا للترزي', 'story', 'story', 'F4, F9', 'كنت بشتري من برة وأوديه للترزي عشان يناسب الحجاب — قبل/بعد على الشماعة، دبابيس وطباشير', 5, 'mohamed'),
  ('الفصل ٦: أول خمس قطع', 'story', 'story', 'F10, F4', 'صحابي طلبوا… فعملت أول خمس قطع — باترونات على الأرض وخمس قطع جنب بعض', 6, 'mohamed'),
  ('الفصل ٧: الأزهر والطالبية', 'story', 'story', 'F6, F4', 'كنت بنزل الأزهر والطالبية وأنا حامل… — توبات قماش، إيدين بتحس الخامة', 7, 'mohamed'),
  ('الفصل ٨: إنتي الوش', 'story', 'story', 'F3, F4, F5', 'مش عايزين وش مشهور… إنتي الوش — صور عملاء حقيقية وبعدين ضهر مها للكاميرا. بوست مثبت', 8, 'mohamed'),
  ('GRWM لفرح بصوتها بس', 'competitor', 'styling', 'F2, F6', 'فورمات GRWM المنتشر عند المحجبات؛ عندنا من الرقبة لتحت وبصوت مها', null, 'mohamed'),
  ('جولة في الدولاب: إزاي مها بترتب قطع مهرة', 'competitor', 'behind', 'F4, F9', 'فيديوهات ترتيب الدولاب من أشهر فورمات المحتوى من غير وش', null, 'mohamed'),
  ('أنبوكسينج دروب جديد زي العميلة', 'competitor', 'behind', 'F4, F6', 'هول بالإيدين بس', null, 'mohamed'),
  ('كاروسيل: ٥ طرق تلبسي بيها السكارف', 'competitor', 'styling', 'F10', 'بوستات كاروسيل تعليمية', null, 'mohamed'),
  ('قيّمي اللبسة: لوكين والمتابعين يصوتوا في الستوري', 'custom', 'styling', 'F1', 'بيجيب ردود ورسايل', null, 'mohamed'),
  ('ASMR القماش: صوف وفيلت وبطانة ساتان قريب من المايك', 'custom', 'behind', 'F6', 'من غير كلام، صوت بس', null, 'mohamed'),
  ('رد على كومنت عميلة بفيديو تنسيق', 'custom', 'styling', 'F1, F8', 'الكومنت الحقيقي هو الهوك', null, 'mohamed'),
  ('من السكتش للقطعة: الرسمة بتتحول للقطعة الحقيقية', 'custom', 'story', 'F4, F8', 'تكملة الفصل ١', null, 'mohamed'),
  ('إيد مها وإيد ابنها وهو «بيساعد» يجهز أوردر', 'custom', 'behind', 'F4', 'لو مها موافقة', null, 'mohamed'),
  ('سلسلة لبس رمضان والعيد (نبدأ نخطط من فبراير)', 'custom', 'styling', 'F1, F2', 'أكبر موسم للملابس المحتشمة', null, 'mohamed');

  -- shot helper: [title, framing, corner]
  create temp table _p (n int, title text, pillar text, d int, hook text, prods text[], shots jsonb, chapter int) on commit drop;
  insert into _p values
  (1, 'ليه عمركم ما هتشوفوا وشي', 'story', 1, 'مش هتشوفوا وشي… وده مقصود', p_scarf, '[["ضهر مها للكاميرا قدام الشباك","F3","A"],["إيدين على سكتش","F4","C"],["صور عملاء حقيقية","F10","C"],["سيلويت قدام الشباك","F5","A"]]', 8),
  (2, 'كوت واحد، ٣ أيام', 'styling', 3, 'كوت واحد، ٣ لبسات', p_orchid, '[["الكوت على الشماعة للكاميرا ثم جامب كت","F8","B"],["لوك ١ من الرقبة لتحت","F1","A"],["لوك ٢","F1","A"],["لوك ٣","F1","A"],["خروج من الكادر","F7","A"]]', null),
  (3, 'تعالي نجهز أوردرك سوا', 'behind', 5, 'تعالي نجهز أوردرك سوا', '{}', '[["إيدين بتغلف الأوردر","F4","C"],["ورق التغليف واللوجو","F6","C"],["ليستة الأوردرات من فوق الكتف","F9","C"]]', null),
  (4, 'الفيست: كاجوال ولا سواريه', 'styling', 8, 'نفس الفيست… مود مختلف', p_vest, '[["لوكين من الرقبة لتحت","F1","A"],["ملمس الفرو","F6","A"],["لفة قدام المراية","F2","B"]]', null),
  (5, 'ورق الشفاف (الفصل ١)', 'story', 10, 'كنت بشف موديلات المجلات…', '{}', '[["إيدين بتشف","F4","C"],["ملمس الورق","F6","C"],["مجلات فلات لاي","F10","C"]]', 1),
  (6, 'شتاء ٢٦: ليه صوف وفيلت', 'behind', 12, 'الدفا مش في التقل… في الصنعة', '{}', '[["الصوف المتماسك","F6","C"],["بطانة الساتان","F6","C"],["إيدين على القماش","F4","C"]]', null),
  (7, 'قفطان لعزومة العيلة', 'styling', 15, 'لبسة العزومة في دقيقة', p_samara, '[["من الشماعة للبس","F8","B"],["من الرقبة لتحت","F1","A"],["تفاصيل","F6","A"],["دخول للكادر","F7","A"]]', null),
  (8, 'من زارا للترزي (الفصل ٥)', 'story', 17, 'كنت بشتري من برة وأوديه للترزي', '{}', '[["دبابيس وطباشير","F4","C"],["قبل/بعد على الشماعة","F8","B"],["من فوق الكتف","F9","C"]]', 5),
  (9, 'صورك = ٥٪ (عملاء حقيقيين)', 'behind', 19, 'إنتي الموديل بتاعتنا', '{}', '[["مونتاج صور العملاء","F10","C"],["إيدين بترد على رسالة","F4","C"]]', 8),
  (10, 'الكورسيه بتنسيق محتشم', 'styling', 22, 'الكورسيه… بس محتشم', p_corset, '[["قدام المراية","F2","B"],["خطوات الطبقات","F1","A"],["تفاصيل","F6","A"]]', null),
  (11, 'أول خمس قطع (الفصل ٦)', 'story', 24, 'أول ٥ قطع… لصحابي', '{}', '[["خمس قطع جنب بعض","F10","C"],["باترونات","F4","C"]]', 6),
  (12, 'يوم كامل في مهرة', 'behind', 26, 'يوم كامل في مهرة', '{}', '[["لابتوب من فوق الكتف","F9","C"],["قهوة وسكتشات","F4","C"],["خارجة","F7","A"],["من ورا","F3","A"]]', null);

  insert into hq_studio_posts (title, pillar, stage, post_date, hook, product_ids, shots, idea_id, created_by)
  select p.title, p.pillar, 'planned', wk + p.d, p.hook, p.prods,
    (select coalesce(jsonb_agg(jsonb_build_object('id', substr(md5(p.n || '-' || o), 1, 10), 'title', s->>0, 'framing', s->>1, 'corner', s->>2,
       'product_ids', to_jsonb(p.prods), 'no_face', false, 'done', false) order by o), '[]') from jsonb_array_elements(p.shots) with ordinality t(s, o)),
    (select i.id from hq_studio_ideas i where i.source = 'story' and i.ord = p.chapter),
    'mohamed'
  from _p p order by p.n;

  update hq_studio_ideas i set status = 'planned', post_id = (select id from hq_studio_posts p where p.idea_id = i.id order by post_date limit 1)
  where exists (select 1 from hq_studio_posts p where p.idea_id = i.id);
end $$;
