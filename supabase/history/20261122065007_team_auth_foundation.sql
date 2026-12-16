-- Applied to the live database as migration 20261122065007 (team_auth_foundation).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


-- 1) link team members to real Supabase Auth users
alter table public.team_members add column if not exists user_id uuid unique references auth.users(id) on delete set null;
alter table public.team_members add column if not exists active boolean not null default true;

-- 2) identity helpers (security definer so policies can use them without recursion)
create or replace function public.hq_me() returns text
language sql stable security definer set search_path = public as $$
  select id from public.team_members where user_id = auth.uid() and active limit 1
$$;
create or replace function public.hq_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_members where user_id = auth.uid() and active)
$$;
create or replace function public.hq_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_members where user_id = auth.uid() and active and role = 'admin')
$$;
revoke all on function public.hq_me(), public.hq_is_member(), public.hq_is_admin() from public, anon;
grant execute on function public.hq_me(), public.hq_is_member(), public.hq_is_admin() to authenticated;

-- 3) private settings: no policies + no grants = unreadable from any app
create table if not exists public.hq_private (key text primary key, value text not null);
alter table public.hq_private enable row level security;
revoke all on public.hq_private from anon, authenticated;
insert into public.hq_private(key, value) values
  ('notify_url', 'https://vmi3437039.contaboserver.net/webhook/muhra-hq-notify'),
  ('notify_secret', '<REDACTED: notify_secret>'),
  ('digest_secret', '<REDACTED: digest_secret>')
on conflict (key) do update set value = excluded.value;

-- 4) Telegram events are sent by the database itself (no public webhook calls from browsers)
create or replace function public.hq_notify_trigger() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  ev text;
  u text; s text;
begin
  if new.stage is distinct from old.stage and new.stage in ('review','approved','posted') then
    ev := new.stage;
  elsif new.changes_note is not null and new.changes_note is distinct from old.changes_note and new.stage in ('script','edit') then
    ev := 'changes';
  else
    return new;
  end if;
  select value into u from hq_private where key = 'notify_url';
  select value into s from hq_private where key = 'notify_secret';
  if u is null then return new; end if;
  perform net.http_post(
    url := u,
    body := jsonb_build_object(
      'event', ev,
      'id', new.id, 'title', new.title, 'type', new.type,
      'owner', (select name from team_members where id = new.owner),
      'actor', (select name from team_members where user_id = auth.uid()),
      'publish_date', new.publish_date, 'changes_note', new.changes_note),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-hq-secret', s)
  );
  return new;
end $$;
revoke all on function public.hq_notify_trigger() from public, anon, authenticated;
drop trigger if exists hq_content_notify on public.hq_content;
create trigger hq_content_notify after update on public.hq_content for each row execute function public.hq_notify_trigger();

-- 5) morning digest data for n8n, only with the secret
create or replace function public.hq_digest(p_secret text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_secret is null or p_secret <> (select value from hq_private where key = 'digest_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'stage', c.stage, 'owner', m.name, 'due_date', c.due_date, 'publish_date', c.publish_date))
    from hq_content c left join team_members m on m.id = c.owner
    where c.stage not in ('posted','archived')), '[]'::jsonb);
end $$;
revoke all on function public.hq_digest(text) from public;
grant execute on function public.hq_digest(text) to anon, authenticated;
