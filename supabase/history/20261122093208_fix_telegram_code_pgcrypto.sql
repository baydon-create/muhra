-- Applied to the live database as migration 20261122093208 (fix_telegram_code_pgcrypto).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create or replace function public.hq_telegram_code()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare me text := hq_me(); c text;
begin
  if me is null then raise exception 'not_a_member'; end if;
  c := encode(extensions.gen_random_bytes(12),'hex');
  insert into hq_telegram(member_id, link_code, code_expires) values (me, c, now() + interval '15 minutes')
  on conflict (member_id) do update set link_code = excluded.link_code, code_expires = excluded.code_expires;
  return c;
end $$;
