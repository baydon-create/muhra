-- Applied to the live database as migration 20261122133858 (hq_products_shopify).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create table if not exists public.hq_products (
  id text primary key,                -- Shopify numeric product id
  handle text,
  title text not null,
  status text,                        -- ACTIVE / DRAFT / ARCHIVED
  product_type text,
  vendor text,
  tags text[] default '{}',
  collections text[] default '{}',
  price_min numeric,
  price_max numeric,
  compare_at numeric,
  inventory integer,
  image text,                         -- featured image url
  images jsonb default '[]',          -- [{url, alt, w, h}]
  variants jsonb default '[]',        -- [{id,title,price,sku,inventory}]
  url text,                           -- storefront url
  shopify_updated_at timestamptz,
  synced_at timestamptz default now()
);
alter table public.hq_products enable row level security;
create policy hq_products_read on public.hq_products for select to authenticated using (hq_is_member());
create index if not exists hq_products_title_idx on public.hq_products (lower(title));

alter table public.hq_content add column if not exists product_ids text[] default '{}';
alter table public.tasks add column if not exists product_ids text[] default '{}';

alter publication supabase_realtime add table public.hq_products;
