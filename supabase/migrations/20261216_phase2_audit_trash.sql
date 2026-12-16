-- Phase 2: activity log (admins only), trash with 30-day restore (admins only), dates on every team table.
--
-- Activity log (hq_audit): one row for every add / edit / delete on team tables, with who did it and
--   what changed (old -> new per field). Long values are shortened. Kept 180 days.
-- Trash (hq_trash): every deleted row is copied here first, with everything deleted together with it
--   (same transaction, e.g. a card and its comments). Admins restore the whole group in one step;
--   links the delete had cleared (tasks.content_id etc.) are put back. Kept 30 days.
-- Private studio items are only visible in both to admins who are studio members.

-- ───────── helpers ─────────
create or replace function public.hq_actor() returns text
language sql stable security definer set search_path = public as $$
  select id from public.team_members where user_id = auth.uid() limit 1
$$;

create or replace function public.hq_audit_cut(v jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case when v is not null and length(v::text) > 600 then to_jsonb('… (' || length(v::text) || ' حرف)') else v end
$$;

create or replace function public.hq_audit_trim(d jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(k, public.hq_audit_cut(v)), '{}'::jsonb) from jsonb_each(d) e(k, v)
$$;

create or replace function public.hq_row_label(d jsonb) returns text
language sql immutable set search_path = public as $$
  select left(coalesce(nullif(d->>'title', ''), nullif(d->>'name', ''), nullif(d->>'username', ''), nullif(d->>'product', ''),
    nullif(d->>'vendor', ''), nullif(d->>'counterparty', ''), nullif(d->>'text', ''), nullif(d->>'body', ''),
    nullif(d->>'message', ''), nullif(d->>'caption', ''), nullif(d->>'note', ''), nullif(d->>'category', ''),
    nullif(d->>'month', ''), nullif(d->>'channel', ''), d->>'id', d->>'member_id', d->>'user_id', d->>'key'), 140)
$$;

create or replace function public.hq_row_private(tbl text, d jsonb) returns boolean
language sql immutable set search_path = public as $$
  select tbl like 'hq_studio%' or coalesce((d->>'private')::boolean, false)
$$;

-- ───────── tables ─────────
create table if not exists public.hq_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tx bigint not null default txid_current(),
  actor text,                 -- team member id; null = system (scheduled job, n8n, server function)
  actor_uid uuid,
  tbl text not null,
  row_key jsonb,
  label text,
  action text not null,       -- INSERT | UPDATE | DELETE | RESTORE | admin action name
  changes jsonb,              -- UPDATE: { field: [old, new] }
  data jsonb,                 -- INSERT/DELETE: the row (long values shortened)
  private boolean not null default false
);
create index if not exists hq_audit_at_idx on public.hq_audit (at desc);
create index if not exists hq_audit_tbl_idx on public.hq_audit (tbl, at desc);
create index if not exists hq_audit_actor_idx on public.hq_audit (actor, at desc);
create index if not exists hq_audit_tx_idx on public.hq_audit (tx);

create table if not exists public.hq_trash (
  id bigint generated always as identity primary key,
  deleted_at timestamptz not null default now(),
  tx bigint not null default txid_current(),
  actor text,
  actor_uid uuid,
  tbl text not null,
  row_key jsonb not null,
  label text,
  data jsonb not null,        -- the full row, exactly as it was
  private boolean not null default false,
  restored_at timestamptz,
  restored_by text
);
create index if not exists hq_trash_tx_idx on public.hq_trash (tx);
create index if not exists hq_trash_deleted_idx on public.hq_trash (deleted_at desc);

alter table public.hq_audit enable row level security;
alter table public.hq_trash enable row level security;
revoke all on public.hq_audit, public.hq_trash from anon, authenticated;
grant select on public.hq_audit, public.hq_trash to authenticated;
drop policy if exists hq_audit_admin_read on public.hq_audit;
create policy hq_audit_admin_read on public.hq_audit for select to authenticated
  using ((select public.hq_is_admin()) and (not private or (select public.hq_studio_ok())));
drop policy if exists hq_trash_admin_read on public.hq_trash;
create policy hq_trash_admin_read on public.hq_trash for select to authenticated
  using ((select public.hq_is_admin()) and (not private or (select public.hq_studio_ok())));

-- ───────── triggers ─────────
-- args: mode ('all' | 'changes_only' = skip adds | 'skip_system' = only people's adds/edits), primary key columns
create or replace function public.hq_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  mode text := coalesce(tg_argv[0], 'all');
  pk text[] := string_to_array(tg_argv[1], ',');
  uid uuid := auth.uid();
  o jsonb; n jsonb; d jsonb; ch jsonb := '{}'::jsonb; k text;
begin
  if current_setting('hq.restoring', true) = '1' then return null; end if;
  if tg_op = 'INSERT' and mode = 'changes_only' then return null; end if;
  if tg_op <> 'DELETE' and mode = 'skip_system' and uid is null then return null; end if;
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if k not in ('updated_at', 'synced_at', 'checked_at', 'stage_at') and (o->k) is distinct from (n->k) then
        ch := ch || jsonb_build_object(k, jsonb_build_array(public.hq_audit_cut(o->k), public.hq_audit_cut(n->k)));
      end if;
    end loop;
    if ch = '{}'::jsonb then return null; end if;
  end if;
  d := coalesce(n, o);
  insert into public.hq_audit (actor, actor_uid, tbl, row_key, label, action, changes, data, private)
  values (public.hq_actor(), uid, tg_table_name, (select jsonb_object_agg(c, d->c) from unnest(pk) c),
          public.hq_row_label(d), tg_op, case when tg_op = 'UPDATE' then ch end,
          case when tg_op <> 'UPDATE' then public.hq_audit_trim(d) end, public.hq_row_private(tg_table_name, d));
  return null;
end $$;

-- args: primary key columns
create or replace function public.hq_trash_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare pk text[] := string_to_array(tg_argv[0], ','); d jsonb := to_jsonb(old);
begin
  if current_setting('hq.restoring', true) = '1' then return old; end if;
  insert into public.hq_trash (actor, actor_uid, tbl, row_key, label, data, private)
  values (public.hq_actor(), auth.uid(), tg_table_name, (select jsonb_object_agg(c, d->c) from unnest(pk) c),
          public.hq_row_label(d), d, public.hq_row_private(tg_table_name, d));
  return old;
end $$;

create or replace function public.hq_set_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;

-- ───────── dates on every team table ─────────
do $$
declare t text;
begin
  -- created_at: existing rows get their last-change date (the best we know), new rows get now()
  foreach t in array array['hq_ads','hq_fin_payroll','hq_fin_settings','hq_shoot_budget','hq_studio_members','profiles','ugc_discover','ugc_settings'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'created_at') then
      execute format('alter table public.%I add column created_at timestamptz', t);
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'updated_at') then
        execute format('update public.%I set created_at = coalesce(updated_at, now())', t);
      else
        execute format('update public.%I set created_at = now()', t);
      end if;
      execute format('alter table public.%I alter column created_at set default now(), alter column created_at set not null', t);
    end if;
  end loop;
  -- updated_at: existing rows start at their creation date
  foreach t in array array['brief_comments','chat','ci_competitors','comments','edit_requests','hq_comments','hq_fin_accounts',
                           'hq_fin_employees','hq_fin_expenses','hq_studio_ideas','hq_studio_members','maha_briefs','tasks',
                           'team_members','ugc_applications','ugc_outreach'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'updated_at') then
      execute format('alter table public.%I add column updated_at timestamptz', t);
      execute format('update public.%I set updated_at = coalesce(created_at, now())', t);
      execute format('alter table public.%I alter column updated_at set default now(), alter column updated_at set not null', t);
    end if;
  end loop;
  -- keep updated_at current on tables that had no trigger doing it
  foreach t in array array['brief_comments','chat','ci_competitors','comments','edit_requests','hq_comments','hq_fin_accounts',
                           'hq_fin_employees','hq_fin_expenses','hq_studio_ideas','hq_studio_members','maha_briefs','tasks',
                           'team_members','ugc_applications','ugc_outreach','crm_customers','hq_fin_cash','hq_fin_payroll',
                           'hq_fin_sales','hq_fin_settings','profiles','ugc_discover','ugc_settings'] loop
    execute format('drop trigger if exists hq_set_updated_at on public.%I', t);
    execute format('create trigger hq_set_updated_at before update on public.%I for each row execute function public.hq_set_updated_at()', t);
  end loop;
end $$;

-- ───────── attach log + trash ─────────
do $$
declare
  r record; pk text;
  audit jsonb := '{
    "hq_content":"all","tasks":"all","maha_briefs":"all","hq_shoots":"all","hq_shoot_budget":"all",
    "hq_studio_posts":"all","hq_studio_ideas":"all","hq_studio_members":"all","hq_fin_accounts":"all",
    "hq_fin_employees":"all","hq_fin_expenses":"all","hq_fin_payroll":"all","team_members":"all","profiles":"all",
    "ugc_creators":"all","ugc_outreach":"all","ugc_applications":"all","ugc_settings":"all","edit_requests":"all",
    "chat":"changes_only","comments":"changes_only","hq_comments":"changes_only","brief_comments":"changes_only",
    "hq_ads":"skip_system","hq_fin_cash":"skip_system","hq_fin_sales":"skip_system","hq_fin_settings":"skip_system",
    "ci_competitors":"skip_system","crm_customers":"skip_system","ugc_discover":"skip_system"}';
  trash_extra text[] := array['hq_activity','ci_posts','ci_snapshots','ci_post_stats'];
begin
  for r in select t from (select jsonb_object_keys(audit) t union select unnest(trash_extra)) s loop
    select string_agg(a.attname, ',' order by array_position(i.indkey, a.attnum)) into pk
      from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = ('public.' || quote_ident(r.t))::regclass and i.indisprimary;
    if pk is null then raise exception 'no primary key on %', r.t; end if;
    execute format('drop trigger if exists hq_trash on public.%I', r.t);
    execute format('create trigger hq_trash before delete on public.%I for each row execute function public.hq_trash_row(%L)', r.t, pk);
    if audit ? r.t then
      execute format('drop trigger if exists hq_audit on public.%I', r.t);
      execute format('create trigger hq_audit after insert or update or delete on public.%I for each row execute function public.hq_audit_row(%L, %L)', r.t, audit->>r.t, pk);
    end if;
  end loop;
end $$;

-- ───────── trash list + restore ─────────
create or replace view public.hq_trash_groups with (security_invoker = true) as
select g.tx, g.deleted_at, g.actor, g.tbl, g.label, g.items, g.private,
  (select jsonb_object_agg(x.tbl, x.c) from (select t2.tbl, count(*) c from public.hq_trash t2
     where t2.tx = g.tx and t2.restored_at is null group by t2.tbl) x) as per_table
from (select tx, min(deleted_at) deleted_at, (array_agg(actor order by id))[1] actor, (array_agg(tbl order by id))[1] tbl,
             (array_agg(label order by id))[1] label, count(*) items, bool_or(private) private
      from public.hq_trash where restored_at is null group by tx) g;
revoke all on public.hq_trash_groups from anon;
grant select on public.hq_trash_groups to authenticated;

-- Puts back everything deleted in one go (a card with its comments, an expense with its cash entry…).
-- The tables' own rules are paused while the rows go back, so they return exactly as they were
-- (stage, approvals, creator); foreign keys are still checked, so a row whose parent is gone stays in the trash.
create or replace function public.hq_trash_restore(p_tx bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me text := public.hq_me(); r record; a record; k text; n int;
  ok int := 0; failed int := 0; relinked int := 0; done bigint[] := '{}';
  tabs text[]; trg record; paused text[] := '{}';
begin
  if not public.hq_is_admin() then raise exception 'admins_only' using errcode = '42501'; end if;
  if exists (select 1 from public.hq_trash where tx = p_tx and restored_at is null and private) and not public.hq_studio_ok() then
    raise exception 'studio_only' using errcode = '42501';
  end if;
  select array_agg(distinct tbl) into tabs from (
    select tbl from public.hq_trash where tx = p_tx and restored_at is null
    union select tbl from public.hq_audit where tx = p_tx and action = 'UPDATE') s
    where to_regclass('public.' || quote_ident(tbl)) is not null;
  if tabs is null or not exists (select 1 from public.hq_trash where tx = p_tx and restored_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform set_config('hq.restoring', '1', true);
  for trg in select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
             where c.relnamespace = 'public'::regnamespace and c.relname = any(tabs) and not t.tgisinternal and t.tgenabled = 'O' loop
    execute format('alter table public.%I disable trigger %I', trg.relname, trg.tgname);
    paused := paused || array[trg.relname::text, trg.tgname::text];
  end loop;

  for r in select * from public.hq_trash where tx = p_tx and restored_at is null order by id loop
    begin
      execute format('insert into public.%I overriding system value select * from jsonb_populate_record(null::public.%I, $1) on conflict do nothing', r.tbl, r.tbl) using r.data;
      ok := ok + 1;           -- a row already back (on conflict) counts as restored
      done := done || r.id;
    exception when others then
      failed := failed + 1;
    end;
  end loop;

  -- links the delete had cleared (e.g. a task pointing at a deleted card) point at the restored rows again
  for a in select * from public.hq_audit where tx = p_tx and action = 'UPDATE' and changes is not null loop
    for k in select key from jsonb_each(a.changes) e where jsonb_typeof(e.value->1) = 'null' and jsonb_typeof(e.value->0) <> 'null' loop
      begin
        execute format('update public.%I t set %I = (jsonb_populate_record(t, $1)).%I where to_jsonb(t) @> $2 and t.%I is null', a.tbl, k, k, k)
          using jsonb_build_object(k, a.changes->k->0), a.row_key;
        get diagnostics n = row_count; relinked := relinked + n;
      exception when others then null;
      end;
    end loop;
  end loop;

  for i in 1 .. coalesce(array_length(paused, 1), 0) / 2 loop
    execute format('alter table public.%I enable trigger %I', paused[2 * i - 1], paused[2 * i]);
  end loop;
  perform set_config('hq.restoring', '', true);

  update public.hq_trash set restored_at = now(), restored_by = me where id = any(done);
  insert into public.hq_audit (actor, actor_uid, tbl, row_key, label, action, private)
    select me, auth.uid(), tbl, row_key, label, 'RESTORE', private from public.hq_trash where id = any(done);
  return jsonb_build_object('restored', ok, 'failed', failed, 'relinked', relinked);
end $$;

-- ───────── permissions + retention ─────────
revoke all on function public.hq_actor(), public.hq_audit_cut(jsonb), public.hq_audit_trim(jsonb), public.hq_row_label(jsonb),
  public.hq_row_private(text, jsonb), public.hq_audit_row(), public.hq_trash_row(), public.hq_set_updated_at(),
  public.hq_trash_restore(bigint) from public, anon, authenticated;
grant execute on function public.hq_trash_restore(bigint) to authenticated;

select cron.unschedule('hq-retention') where exists (select 1 from cron.job where jobname = 'hq-retention');
select cron.schedule('hq-retention', '13 3 * * *', $c$
  delete from public.hq_trash where deleted_at < now() - interval '30 days' or restored_at < now() - interval '1 day';
  delete from public.hq_audit where at < now() - interval '180 days';
$c$);
