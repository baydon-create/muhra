-- Applied to the live database as migration 20261122065445 (team_can_approve).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.team_members add column if not exists can_approve boolean not null default false;
update public.team_members set can_approve = true where id in ('mohamed','maha');
