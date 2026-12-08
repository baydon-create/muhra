-- Shopify sales flow into the profit & loss statement automatically.
-- The shopify-sales edge function writes one row per month and channel with source = 'shopify';
-- rows typed in by hand keep source = 'manual' (wholesale, cash sales outside Shopify), and both are summed.
-- pg_cron runs the sync every hour for the current and previous month (cancellations and refunds keep changing them).

alter table public.hq_fin_sales add column if not exists source text not null default 'manual';
alter table public.hq_fin_sales add column if not exists synced_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hq_fin_sales_source_check') then
    alter table public.hq_fin_sales add constraint hq_fin_sales_source_check check (source in ('manual','shopify'));
  end if;
end $$;
alter table public.hq_fin_sales drop constraint if exists hq_fin_sales_month_channel_key;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hq_fin_sales_month_channel_source_key') then
    alter table public.hq_fin_sales add constraint hq_fin_sales_month_channel_source_key unique (month, channel, source);
  end if;
end $$;

alter table public.hq_fin_settings add column if not exists shopify_synced_at timestamptz;
alter table public.hq_fin_settings add column if not exists shopify_error text;
alter table public.hq_fin_settings add column if not exists shopify_note text;

-- Shared secret between pg_cron and the edge function (never leaves the database or the function)
insert into public.hq_private (key, value) values ('fin_shopify_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

create or replace function public.hq_fin_shopify_kick(p_backfill integer default 0)
returns bigint language plpgsql security definer set search_path = public as $$
declare s text; rid bigint;
begin
  select value into s from hq_private where key = 'fin_shopify_secret';
  select net.http_post(
    url := 'https://ltwzmjqrlvqbndmipufm.supabase.co/functions/v1/shopify-sales',
    body := jsonb_build_object('backfill', p_backfill),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', s),
    timeout_milliseconds := 120000) into rid;
  return rid;
end $$;
revoke execute on function public.hq_fin_shopify_kick(integer) from public, anon, authenticated;

select cron.unschedule('fin-shopify-sales') where exists (select 1 from cron.job where jobname = 'fin-shopify-sales');
select cron.schedule('fin-shopify-sales', '17 * * * *', 'select public.hq_fin_shopify_kick()');
