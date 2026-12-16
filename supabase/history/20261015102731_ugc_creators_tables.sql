-- Applied to the live database as migration 20261015102731 (ugc_creators_tables).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

set lock_timeout = '10s';
alter table public.ci_competitors
  add column if not exists kind text not null default 'competitor'
  check (kind in ('competitor','creator'));

create table if not exists public.ugc_creators (
  account_id   bigint primary key references public.ci_competitors(id) on delete cascade,
  favorite     boolean not null default false,
  stage        text not null default 'new'
               check (stage in ('new','shortlisted','contacted','replied','negotiating','booked','delivered','rejected')),
  email        text,
  phone        text,
  niches       text[] not null default '{}',
  rating       smallint check (rating between 0 and 5),
  rate_egp     numeric check (rate_egp >= 0),
  location     text,
  notes        text,
  source       text not null default 'manual',
  invite_token text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  contacted_at timestamptz,
  stage_at     timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.ugc_outreach (
  id         bigint generated always as identity primary key,
  account_id bigint not null references public.ci_competitors(id) on delete cascade,
  channel    text not null check (channel in ('email','whatsapp','instagram')),
  subject    text,
  body       text,
  sent_by    uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists ugc_outreach_account_idx on public.ugc_outreach(account_id, created_at desc);

create table if not exists public.ugc_applications (
  id            bigint generated always as identity primary key,
  account_id    bigint references public.ci_competitors(id) on delete set null,
  name          text not null,
  instagram     text,
  email         text not null,
  phone         text,
  city          text,
  rate_reel     numeric,
  rate_photo    numeric,
  portfolio_url text,
  content_types text[] not null default '{}',
  message       text,
  status        text not null default 'new' check (status in ('new','reviewed','archived')),
  created_at    timestamptz not null default now()
);
create index if not exists ugc_applications_created_idx on public.ugc_applications(created_at desc);

create table if not exists public.ugc_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.ugc_creators     enable row level security;
alter table public.ugc_outreach     enable row level security;
alter table public.ugc_applications enable row level security;
alter table public.ugc_settings     enable row level security;

create policy ugc_creators_read on public.ugc_creators for select to authenticated using (public.ci_is_member());
create policy ugc_creators_ins  on public.ugc_creators for insert to authenticated with check (public.ci_is_admin());
create policy ugc_creators_upd  on public.ugc_creators for update to authenticated using (public.ci_is_admin()) with check (public.ci_is_admin());
create policy ugc_creators_del  on public.ugc_creators for delete to authenticated using (public.ci_is_admin());
create policy ugc_outreach_read on public.ugc_outreach for select to authenticated using (public.ci_is_member());
create policy ugc_outreach_ins  on public.ugc_outreach for insert to authenticated with check (public.ci_is_admin());
create policy ugc_outreach_del  on public.ugc_outreach for delete to authenticated using (public.ci_is_admin());
create policy ugc_app_read on public.ugc_applications for select to authenticated using (public.ci_is_member());
create policy ugc_app_upd  on public.ugc_applications for update to authenticated using (public.ci_is_admin()) with check (public.ci_is_admin());
create policy ugc_app_del  on public.ugc_applications for delete to authenticated using (public.ci_is_admin());
create policy ugc_settings_read on public.ugc_settings for select to authenticated using (public.ci_is_member());
create policy ugc_settings_ins  on public.ugc_settings for insert to authenticated with check (public.ci_is_admin());
create policy ugc_settings_upd  on public.ugc_settings for update to authenticated using (public.ci_is_admin()) with check (public.ci_is_admin());
