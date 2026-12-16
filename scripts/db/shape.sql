-- How the database is built (not what is in it), so a restore can be checked against the original.
select 'tables',    count(*)::text from pg_tables   where schemaname = 'public'
union all select 'policies',  count(*)::text from pg_policies where schemaname = 'public'
union all select 'triggers',  count(*)::text from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal
union all select 'functions', count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
union all select 'foreign_keys', count(*)::text from pg_constraint k join pg_namespace n on n.oid = k.connamespace where n.nspname = 'public' and k.contype = 'f'
union all select 'auth_users', count(*)::text from auth.users
union all select 'file_rules', count(*)::text from pg_policies where schemaname in ('storage', 'auth')
union all select 'login_triggers', count(*)::text from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace where not t.tgisinternal and n.nspname in ('auth', 'storage') and pn.nspname not in ('auth', 'storage')
union all select 'realtime_tables', count(*)::text from pg_publication_tables where pubname = 'supabase_realtime';
