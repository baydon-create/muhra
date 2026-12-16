-- Applied to the live database as migration 20261122072418 (hub_merge_schema).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


alter table public.tasks add column if not exists content_id uuid references public.hq_content(id) on delete set null;
alter table public.maha_briefs add column if not exists task_id uuid;
alter table public.maha_briefs add column if not exists content_id uuid references public.hq_content(id) on delete set null;
alter table public.hq_content add column if not exists brief_id uuid;
alter table public.hq_content add column if not exists ad_id uuid;

create or replace function public.ci_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.ci_members where user_id = auth.uid()) or public.hq_is_member()
$$;
create or replace function public.ci_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.ci_members where user_id = auth.uid() and role = 'admin') or public.hq_is_admin()
$$;

create table if not exists public.hq_ads (
  id uuid primary key default gen_random_uuid(),
  ad_key text not null unique,
  platform text, advertiser text, advertiser_url text, headline text, body text, cta text,
  landing_url text, landing_domain text, media_type text, post_url text, media_url text, thumb text,
  started_running timestamptz, active boolean, days_running int,
  first_seen timestamptz, last_seen timestamptz, seen_count int,
  winning_score int, estimates jsonb not null default '{}'::jsonb, engagement jsonb not null default '{}'::jsonb,
  angles text[] not null default '{}', offers text[] not null default '{}', tags text[] not null default '{}',
  adlumi_notes text, team_notes text, status text not null default 'new' check (status in ('new','idea','used','archived')),
  sent_by text, sent_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists hq_ads_sent_idx on public.hq_ads(sent_at desc);
alter table public.hq_ads enable row level security;
create policy hq_ads_read on public.hq_ads for select to authenticated using (public.hq_is_member());
create policy hq_ads_ins on public.hq_ads for insert to authenticated with check (public.hq_is_member());
create policy hq_ads_upd on public.hq_ads for update to authenticated using (public.hq_is_member()) with check (public.hq_is_member());
create policy hq_ads_del on public.hq_ads for delete to authenticated using (public.hq_is_admin());
revoke all on public.hq_ads from anon;
create or replace function public.hq_ads_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); if new.sent_by is null then new.sent_by := public.hq_me(); end if; return new; end $$;
drop trigger if exists hq_ads_touch on public.hq_ads;
create trigger hq_ads_touch before insert or update on public.hq_ads for each row execute function public.hq_ads_touch();

create table if not exists public.hq_publish (
  folder_id text primary key,
  post_date date not null,
  product text not null,
  posted boolean not null default false,
  images_total int not null default 0, images_posted boolean not null default false,
  stories_total int not null default 0, stories_posted int not null default 0,
  reels_total int not null default 0, reels_posted int not null default 0,
  has_caption boolean not null default false,
  date_folder_id text,
  position int not null default 0,
  synced_at timestamptz not null default now()
);
create index if not exists hq_publish_date_idx on public.hq_publish(post_date);
alter table public.hq_publish enable row level security;
create policy hq_publish_read on public.hq_publish for select to authenticated using (public.hq_is_member());
revoke all on public.hq_publish from anon;
create table if not exists public.hq_publish_meta (id int primary key default 1, synced_at timestamptz, root_folder_id text, note text);
alter table public.hq_publish_meta enable row level security;
create policy hq_publish_meta_read on public.hq_publish_meta for select to authenticated using (public.hq_is_member());
revoke all on public.hq_publish_meta from anon;
insert into public.hq_private(key, value) values ('publish_secret', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (key) do nothing;

create or replace function public.hq_publish_sync(p_secret text, p_root text, p_from date, p_to date, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_secret is null or p_secret <> (select value from hq_private where key = 'publish_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from hq_publish where post_date between p_from and p_to;
  insert into hq_publish(folder_id, post_date, product, posted, images_total, images_posted, stories_total, stories_posted,
                         reels_total, reels_posted, has_caption, date_folder_id, position, synced_at)
  select x->>'folder_id', (x->>'post_date')::date, x->>'product', coalesce((x->>'posted')::boolean,false),
         coalesce((x->>'images_total')::int,0), coalesce((x->>'images_posted')::boolean,false),
         coalesce((x->>'stories_total')::int,0), coalesce((x->>'stories_posted')::int,0),
         coalesce((x->>'reels_total')::int,0), coalesce((x->>'reels_posted')::int,0),
         coalesce((x->>'has_caption')::boolean,false), x->>'date_folder_id', coalesce((x->>'position')::int,0), now()
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) x
  on conflict (folder_id) do update set post_date = excluded.post_date, product = excluded.product, posted = excluded.posted,
    images_total = excluded.images_total, images_posted = excluded.images_posted, stories_total = excluded.stories_total,
    stories_posted = excluded.stories_posted, reels_total = excluded.reels_total, reels_posted = excluded.reels_posted,
    has_caption = excluded.has_caption, date_folder_id = excluded.date_folder_id, position = excluded.position, synced_at = now();
  get diagnostics n = row_count;
  insert into hq_publish_meta(id, synced_at, root_folder_id) values (1, now(), p_root)
    on conflict (id) do update set synced_at = now(), root_folder_id = excluded.root_folder_id;
  return n;
end $$;
revoke all on function public.hq_publish_sync(text, text, date, date, jsonb) from public;
grant execute on function public.hq_publish_sync(text, text, date, date, jsonb) to anon, authenticated;

alter publication supabase_realtime add table public.hq_ads, public.brief_comments;
