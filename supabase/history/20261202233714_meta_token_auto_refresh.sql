-- Applied to the live database as migration 20261202233714 (meta_token_auto_refresh).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- Stores the live Meta token used by creator search; refreshed weekly by meta-token-refresh.
create table if not exists public.meta_tokens (
  name text primary key,
  token text not null,
  expires_at timestamptz,
  data_access_expires_at timestamptz,
  scopes text[],
  refreshed_at timestamptz,
  checked_at timestamptz,
  last_error text
);
alter table public.meta_tokens enable row level security;
revoke all on public.meta_tokens from anon, authenticated;

insert into public.hq_private(key, value)
select 'meta_refresh_secret', encode(extensions.gen_random_bytes(24), 'hex')
where not exists (select 1 from public.hq_private where key = 'meta_refresh_secret');

create or replace function public.meta_token_refresh_kick(p_action text default 'refresh')
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare s text; rid bigint;
begin
  select value into s from hq_private where key = 'meta_refresh_secret';
  select net.http_post(
    url := 'https://ltwzmjqrlvqbndmipufm.supabase.co/functions/v1/meta-token-refresh',
    body := jsonb_build_object('action', p_action),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-refresh-secret', s),
    timeout_milliseconds := 30000) into rid;
  return rid;
end $$;
revoke all on function public.meta_token_refresh_kick(text) from public, anon, authenticated;

select cron.unschedule('meta-token-refresh') where exists (select 1 from cron.job where jobname = 'meta-token-refresh');
select cron.schedule('meta-token-refresh', '23 4 * * 1', $$select public.meta_token_refresh_kick('refresh')$$);
