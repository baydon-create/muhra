-- Applied to the live database as migration 20261122091831 (telegram_notifications).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

insert into hq_private(key,value) values
 ('tg_bot_token','<REDACTED: Telegram bot token, stored only in hq_private>'),
 ('tg_webhook_secret', encode(gen_random_bytes(24),'hex'))
on conflict (key) do update set value = excluded.value;

create table if not exists public.hq_telegram (
  member_id text primary key references public.team_members(id) on delete cascade,
  chat_id bigint unique,
  tg_name text,
  link_code text unique,
  code_expires timestamptz,
  linked_at timestamptz
);
alter table public.hq_telegram enable row level security;
revoke all on public.hq_telegram from anon, authenticated;

-- A member asks for a one-time link code for themselves (valid 15 min).
create or replace function public.hq_telegram_code()
returns text language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c text;
begin
  if me is null then raise exception 'not_a_member'; end if;
  c := encode(gen_random_bytes(12),'hex');
  insert into hq_telegram(member_id, link_code, code_expires) values (me, c, now() + interval '15 minutes')
  on conflict (member_id) do update set link_code = excluded.link_code, code_expires = excluded.code_expires;
  return c;
end $$;

-- Who has Telegram connected (members only).
create or replace function public.hq_telegram_status()
returns table(member_id text, linked boolean, linked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, t.chat_id is not null, t.linked_at
  from team_members m left join hq_telegram t on t.member_id = m.id
  where hq_is_member() and m.active;
$$;

-- Member disconnects their own Telegram.
create or replace function public.hq_telegram_unlink()
returns void language sql security definer set search_path = public as $$
  update hq_telegram set chat_id = null, linked_at = null where member_id = hq_me();
$$;

revoke all on function public.hq_telegram_code(), public.hq_telegram_status(), public.hq_telegram_unlink() from public, anon;
grant execute on function public.hq_telegram_code(), public.hq_telegram_status(), public.hq_telegram_unlink() to authenticated;
