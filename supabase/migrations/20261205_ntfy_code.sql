-- ntfy confirmation by code. The old "✅ وصلني" button could be tapped after seeing the Telegram copy of the test,
-- so it proved nothing. Now a 4-digit code is sent ONLY through ntfy and must be typed back into HQ.
alter table hq_ntfy add column if not exists test_code text, add column if not exists test_at timestamptz;

-- Self-reported confirmations are not trustworthy: everyone confirms again with a code.
update hq_ntfy set confirmed_at = null;

create or replace function hq_ntfy_test()
returns boolean language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare me text := hq_me(); c text; last timestamptz;
begin
  if me is null then raise exception 'not_a_member'; end if;
  perform hq_ntfy_topic(); -- make sure the channel exists
  select test_at into last from hq_ntfy where member_id = me;
  if last is not null and last > now() - interval '15 seconds' then return false; end if;
  c := lpad((floor(random() * 10000))::int::text, 4, '0');
  update hq_ntfy set test_code = c, test_at = now() where member_id = me;
  perform hq_ntfy_send(array[me], E'🔔 كود تأكيد ntfy: ' || c || E'\nاكتب الكود ده في Muhra HQ عشان نتأكد إن ntfy شغال على موبايلك.',
                       'https://baydon-create.github.io/muhra/#/team', null, 4);
  return true;
end $$;

drop function if exists hq_ntfy_confirm();
create or replace function hq_ntfy_confirm(p_code text)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare me text := hq_me(); ok boolean;
begin
  if me is null then raise exception 'not_a_member'; end if;
  update hq_ntfy set confirmed_at = now(), test_code = null
  where member_id = me and test_code is not null and test_code = btrim(p_code) and test_at > now() - interval '30 minutes'
  returning true into ok;
  return coalesce(ok, false);
end $$;

revoke all on function hq_ntfy_test() from public, anon;
revoke all on function hq_ntfy_confirm(text) from public, anon;
grant execute on function hq_ntfy_test(), hq_ntfy_confirm(text) to authenticated;
