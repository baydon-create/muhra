-- Applied to the live database as migration 20260930224424 (ci_competitor_intel_v1).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create extension if not exists pg_net with schema extensions;

create table public.ci_config (key text primary key, value text not null);
alter table public.ci_config enable row level security;
insert into public.ci_config values
 ('ingest_secret', '<REDACTED: ci ingest_secret>'),
 ('n8n_webhook_url','https://vmi3437039.contaboserver.net/webhook/ci-fetch');

create table public.ci_members (
 user_id uuid primary key references auth.users on delete cascade,
 email text,
 role text not null check (role in ('admin','viewer')),
 created_at timestamptz not null default now());
alter table public.ci_members enable row level security;

create or replace function public.ci_is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from public.ci_members where user_id=auth.uid() and role='admin') $$;
create or replace function public.ci_is_member() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from public.ci_members where user_id=auth.uid()) $$;

create policy ci_members_read on public.ci_members for select to authenticated using (user_id=auth.uid() or public.ci_is_admin());

create or replace function public.ci_on_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if not exists (select 1 from public.ci_members where role='admin') then
    insert into public.ci_members(user_id,email,role) values (new.id,new.email,'admin');
  end if;
  return new;
end $$;
create trigger ci_on_auth_user_created after insert on auth.users for each row execute function public.ci_on_new_user();

create table public.ci_competitors (
 id bigint generated always as identity primary key,
 username text not null unique,
 display_name text, ig_id text, biography text, website text, profile_picture_url text,
 is_own boolean not null default false,
 status text not null default 'active' check (status in ('active','paused')),
 notes text,
 followers int, follows int, media_count int,
 last_fetched_at timestamptz, last_error text,
 created_at timestamptz not null default now());
create unique index ci_one_own on public.ci_competitors(is_own) where is_own;

create or replace function public.ci_norm_username() returns trigger language plpgsql as $$
begin
  new.username := lower(regexp_replace(trim(new.username), '^@', ''));
  if new.username !~ '^[a-z0-9._]{1,30}$' then raise exception 'Invalid Instagram username: %', new.username; end if;
  return new;
end $$;
create trigger ci_norm_username before insert or update of username on public.ci_competitors for each row execute function public.ci_norm_username();

create table public.ci_snapshots (
 competitor_id bigint not null references public.ci_competitors on delete cascade,
 snap_date date not null,
 followers int, follows int, media_count int,
 avg_likes numeric, avg_comments numeric, engagement_rate numeric,
 primary key (competitor_id, snap_date));

create table public.ci_posts (
 id text primary key,
 competitor_id bigint not null references public.ci_competitors on delete cascade,
 caption text, media_type text, media_product_type text, format text,
 permalink text, media_url text, thumbnail_url text,
 posted_at timestamptz, like_count int, comments_count int, engagement_rate numeric,
 hashtags text[] not null default '{}',
 updated_at timestamptz not null default now());
create index ci_posts_comp_date on public.ci_posts(competitor_id, posted_at desc);

create table public.ci_reports (
 id bigint generated always as identity primary key,
 created_at timestamptz not null default now(),
 model text, content text not null);

alter table public.ci_competitors enable row level security;
alter table public.ci_snapshots enable row level security;
alter table public.ci_posts enable row level security;
alter table public.ci_reports enable row level security;

create policy ci_comp_read on public.ci_competitors for select to authenticated using (public.ci_is_member());
create policy ci_comp_ins on public.ci_competitors for insert to authenticated with check (public.ci_is_admin());
create policy ci_comp_upd on public.ci_competitors for update to authenticated using (public.ci_is_admin()) with check (public.ci_is_admin());
create policy ci_comp_del on public.ci_competitors for delete to authenticated using (public.ci_is_admin());
create policy ci_snap_read on public.ci_snapshots for select to authenticated using (public.ci_is_member());
create policy ci_posts_read on public.ci_posts for select to authenticated using (public.ci_is_member());
create policy ci_rep_read on public.ci_reports for select to authenticated using (public.ci_is_member());

create or replace function public.ci_post_webhook(p_body jsonb) returns void language plpgsql security definer set search_path=public, extensions as $$
declare u text; s text;
begin
  select value into u from public.ci_config where key='n8n_webhook_url';
  select value into s from public.ci_config where key='ingest_secret';
  perform net.http_post(url:=u, body:=p_body,
    headers:=jsonb_build_object('Content-Type','application/json','x-ci-secret',s),
    timeout_milliseconds:=10000);
end $$;
revoke all on function public.ci_post_webhook(jsonb) from public, anon, authenticated;

create or replace function public.ci_notify_fetch() returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform public.ci_post_webhook(jsonb_build_object('job','track','competitor_id',new.id));
  return new;
end $$;
create trigger ci_competitor_added after insert on public.ci_competitors for each row execute function public.ci_notify_fetch();
create trigger ci_competitor_resumed after update of status on public.ci_competitors for each row
 when (old.status='paused' and new.status='active') execute function public.ci_notify_fetch();

create or replace function public.ci_request_fetch(p_competitor_id bigint) returns void language plpgsql security definer set search_path=public as $$
begin
  if not public.ci_is_admin() then raise exception 'not allowed'; end if;
  perform public.ci_post_webhook(jsonb_build_object('job','track','competitor_id',p_competitor_id));
end $$;
create or replace function public.ci_request_report() returns void language plpgsql security definer set search_path=public as $$
begin
  if not public.ci_is_admin() then raise exception 'not allowed'; end if;
  perform public.ci_post_webhook(jsonb_build_object('job','report'));
end $$;
revoke all on function public.ci_request_fetch(bigint) from public, anon;
revoke all on function public.ci_request_report() from public, anon;
grant execute on function public.ci_request_fetch(bigint) to authenticated;
grant execute on function public.ci_request_report() to authenticated;

create or replace function public.ci_check_secret(p_secret text) returns void language plpgsql security definer set search_path=public as $$
begin
  if p_secret is null or p_secret is distinct from (select value from public.ci_config where key='ingest_secret') then
    raise exception 'unauthorized';
  end if;
end $$;

create or replace function public.ci_get_targets(p_secret text, p_competitor_id bigint default null)
returns table(competitor_id bigint, username text, is_own boolean, first_fetch boolean)
language plpgsql security definer set search_path=public as $$
begin
  perform public.ci_check_secret(p_secret);
  return query select c.id, c.username, c.is_own, (c.last_fetched_at is null or c.last_error is not null)
    from public.ci_competitors c
   where (p_competitor_id is null and c.status='active') or c.id=p_competitor_id
   order by c.id;
end $$;

create or replace function public.ci_ingest(p_secret text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  cid bigint := (p_payload->>'competitor_id')::bigint;
  prof jsonb := p_payload->'profile';
  f int; n int;
begin
  perform public.ci_check_secret(p_secret);
  if nullif(p_payload->>'error','') is not null then
    update public.ci_competitors set last_error=p_payload->>'error', last_fetched_at=now() where id=cid;
    return jsonb_build_object('ok',false,'competitor_id',cid);
  end if;
  f := nullif(prof->>'followers_count','')::int;
  update public.ci_competitors set
    ig_id=prof->>'id', display_name=nullif(prof->>'name',''), biography=prof->>'biography',
    website=prof->>'website', profile_picture_url=prof->>'profile_picture_url',
    followers=f, follows=nullif(prof->>'follows_count','')::int, media_count=nullif(prof->>'media_count','')::int,
    last_fetched_at=now(), last_error=null
  where id=cid;

  insert into public.ci_posts as p (id, competitor_id, caption, media_type, media_product_type, format, permalink, media_url, thumbnail_url, posted_at, like_count, comments_count, engagement_rate, hashtags, updated_at)
  select x->>'id', cid, x->>'caption', x->>'media_type', x->>'media_product_type',
    case when x->>'media_product_type'='REELS' then 'Reel'
         when x->>'media_type'='CAROUSEL_ALBUM' then 'Carousel'
         when x->>'media_type'='VIDEO' then 'Video' else 'Image' end,
    x->>'permalink', x->>'media_url', x->>'thumbnail_url', (x->>'timestamp')::timestamptz,
    nullif(x->>'like_count','')::int, nullif(x->>'comments_count','')::int,
    case when f > 0 then round(((coalesce(nullif(x->>'like_count','')::int,0)+coalesce(nullif(x->>'comments_count','')::int,0))::numeric / f) * 100, 3) end,
    coalesce((select array_agg(distinct lower(m[1])) from regexp_matches(coalesce(x->>'caption',''), '#([^[:space:]#.,!?،]+)', 'g') m), '{}'),
    now()
  from jsonb_array_elements(coalesce(p_payload->'posts','[]'::jsonb)) x
  where x->>'id' is not null
  on conflict (id) do update set
    caption=excluded.caption, like_count=excluded.like_count, comments_count=excluded.comments_count,
    engagement_rate=excluded.engagement_rate, hashtags=excluded.hashtags,
    media_url=coalesce(excluded.media_url,p.media_url), thumbnail_url=coalesce(excluded.thumbnail_url,p.thumbnail_url),
    updated_at=now();
  get diagnostics n = row_count;

  insert into public.ci_snapshots (competitor_id, snap_date, followers, follows, media_count, avg_likes, avg_comments, engagement_rate)
  select cid, (now() at time zone 'Africa/Cairo')::date, f,
         nullif(prof->>'follows_count','')::int, nullif(prof->>'media_count','')::int,
         round(avg(t.like_count),1), round(avg(t.comments_count),1),
         case when f > 0 then round(((coalesce(avg(t.like_count),0)+coalesce(avg(t.comments_count),0)) / f) * 100, 3) end
  from (select like_count, comments_count from public.ci_posts where competitor_id=cid order by posted_at desc limit 12) t
  on conflict (competitor_id, snap_date) do update set
    followers=excluded.followers, follows=excluded.follows, media_count=excluded.media_count,
    avg_likes=excluded.avg_likes, avg_comments=excluded.avg_comments, engagement_rate=excluded.engagement_rate;

  return jsonb_build_object('ok',true,'competitor_id',cid,'posts_upserted',n);
end $$;

create or replace function public.ci_report_input(p_secret text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r jsonb;
begin
  perform public.ci_check_secret(p_secret);
  select coalesce(jsonb_agg(a order by (a->>'is_own')::boolean desc),'[]') into r from (
    select jsonb_build_object(
      'username', c.username, 'is_own', c.is_own, 'followers', c.followers,
      'engagement_rate', (select s.engagement_rate from public.ci_snapshots s where s.competitor_id=c.id order by snap_date desc limit 1),
      'follower_growth_30d', c.followers - (select s.followers from public.ci_snapshots s where s.competitor_id=c.id and s.snap_date >= current_date-30 order by snap_date asc limit 1),
      'posts_last_30d', (select count(*) from public.ci_posts p where p.competitor_id=c.id and p.posted_at >= now()-interval '30 days'),
      'format_mix_60d', (select jsonb_object_agg(format, jsonb_build_object('count',cnt,'avg_er',er)) from (
          select format, count(*) cnt, round(avg(engagement_rate),3) er from public.ci_posts p
          where p.competitor_id=c.id and p.posted_at >= now()-interval '60 days' group by format) f),
      'top_posts', (select jsonb_agg(jsonb_build_object('format',format,'likes',like_count,'comments',comments_count,'er',engagement_rate,
                      'posted_at',posted_at,'caption',left(coalesce(caption,''),300),'url',permalink)) from (
          select * from public.ci_posts p where p.competitor_id=c.id and p.posted_at >= now()-interval '60 days'
          order by engagement_rate desc nulls last limit 8) tp)
    ) a
    from public.ci_competitors c where c.status='active' and c.last_error is null and c.last_fetched_at is not null
  ) q;
  return r;
end $$;

create or replace function public.ci_save_report(p_secret text, p_model text, p_content text) returns bigint
language plpgsql security definer set search_path=public as $$
declare nid bigint;
begin
  perform public.ci_check_secret(p_secret);
  insert into public.ci_reports(model, content) values (p_model, p_content) returning id into nid;
  return nid;
end $$;

revoke all on function public.ci_check_secret(text) from public, anon, authenticated;
revoke all on function public.ci_get_targets(text,bigint) from public;
revoke all on function public.ci_ingest(text,jsonb) from public;
revoke all on function public.ci_report_input(text) from public;
revoke all on function public.ci_save_report(text,text,text) from public;
grant execute on function public.ci_get_targets(text,bigint) to anon;
grant execute on function public.ci_ingest(text,jsonb) to anon;
grant execute on function public.ci_report_input(text) to anon;
grant execute on function public.ci_save_report(text,text,text) to anon;
