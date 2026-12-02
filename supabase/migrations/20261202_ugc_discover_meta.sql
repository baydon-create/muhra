-- Creator search through Meta's Creator Marketplace API (Creator Marketing Hub), next to the Apify searches.
-- Searches run in the ugc-discover-meta Edge Function and land in the same ugc_discover table, so the
-- Discover filters, scoring and "save to creators" work the same for both sources.

alter table public.ugc_searches drop constraint if exists ugc_searches_kind_check;
alter table public.ugc_searches add constraint ugc_searches_kind_check check (kind = any (array['user', 'hashtag', 'meta']));

-- What Meta says about the creator: country (ISO code, set by Meta, not guessed), plus the raw marketplace
-- record (gender, age bucket, portfolio, …) for the profile dialog.
alter table public.ugc_discover add column if not exists meta_country text;
alter table public.ugc_discover add column if not exists meta jsonb;
alter table public.ugc_discover add column if not exists in_marketplace boolean not null default false;
