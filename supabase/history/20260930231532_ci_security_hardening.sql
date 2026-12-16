-- Applied to the live database as migration 20260930231532 (ci_security_hardening).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter function public.ci_norm_username() set search_path = public;
revoke execute on function public.ci_on_new_user() from public, anon, authenticated;
revoke execute on function public.ci_is_admin() from public, anon;
revoke execute on function public.ci_is_member() from public, anon;
grant execute on function public.ci_is_admin() to authenticated;
grant execute on function public.ci_is_member() to authenticated;
revoke execute on function public.ci_claim_job(text,bigint,text) from authenticated;
revoke execute on function public.ci_get_targets(text,bigint) from authenticated;
revoke execute on function public.ci_ingest(text,jsonb) from authenticated;
revoke execute on function public.ci_report_input(text) from authenticated;
revoke execute on function public.ci_save_report(text,text,text) from authenticated;
