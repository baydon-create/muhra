-- Things `supabase db dump` leaves out because they sit on Supabase's own schemas:
-- access rules on stored files (storage) and our triggers on logins (auth). Output: statements to replay.
set search_path = '';   -- so every name comes out schema-qualified
select format('create policy %I on %I.%I as %s for %s to %s%s%s;', policyname, schemaname, tablename, permissive, cmd,
              array_to_string(array(select quote_ident(r) from unnest(roles) r), ', '),
              coalesce(' using (' || qual || ')', ''), coalesce(' with check (' || with_check || ')', ''))
from pg_policies where schemaname in ('storage', 'auth')
union all
select pg_get_triggerdef(t.oid) || ';'
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
where not t.tgisinternal and n.nspname in ('auth', 'storage') and pn.nspname not in ('auth', 'storage');
