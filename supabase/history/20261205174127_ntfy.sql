-- Applied to the live database as migration 20261205174127 (ntfy).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- ntfy: a second notification channel next to Telegram.
-- Each member gets a private, random ntfy topic. Every notification goes to Telegram AND ntfy,
-- for whoever has each one linked. All ntfy sends go out from the database (pg_net) through hq_ntfy_send,
-- so the server can be moved later by changing hq_private.ntfy_url only.

create table if not exists hq_ntfy (
  member_id  text primary key references team_members(id) on delete cascade,
  topic      text not null unique,
  created_at timestamptz not null default now()
);
alter table hq_ntfy enable row level security; -- no policies: only the security-definer functions below touch it

insert into hq_private(key, value) values ('ntfy_url', 'https://ntfy.sh') on conflict (key) do nothing;

-- My topic (created on first use). Only the member themself can read it.
create or replace function hq_ntfy_topic()
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare me text := hq_me(); t text;
begin
  if me is null then raise exception 'not_a_member'; end if;
  select topic into t from hq_ntfy where member_id = me;
  if t is null then
    t := 'muhra-' || left(regexp_replace(me, '[^A-Za-z0-9_-]', '', 'g'), 20) || '-' || encode(extensions.gen_random_bytes(8), 'hex');
    insert into hq_ntfy(member_id, topic) values (me, t);
  end if;
  return t;
end $$;

create or replace function hq_ntfy_unlink()
returns void language sql security definer set search_path to 'public' as $$
  delete from hq_ntfy where member_id = hq_me();
$$;

create or replace function hq_ntfy_status()
returns table(member_id text, linked boolean, linked_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select m.id, n.topic is not null, n.created_at
  from team_members m left join hq_ntfy n on n.member_id = m.id
  where hq_is_member() and m.active;
$$;

-- Internal sender. p_text may be Telegram HTML: tags are stripped, the first line becomes the title.
create or replace function hq_ntfy_send(p_members text[], p_text text, p_url text default null,
                                        p_button text default null, p_priority int default 3)
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare
  base text := coalesce((select value from hq_private where key = 'ntfy_url'), 'https://ntfy.sh');
  plain text; title text; msg text; c record; n int := 0; body jsonb;
  link text := case when p_url like 'https://baydon-create.github.io/muhra/%' then left(p_url, 300) else 'https://baydon-create.github.io/muhra/' end;
begin
  plain := replace(replace(replace(regexp_replace(coalesce(p_text, ''), '<[^>]+>', '', 'g'), '&lt;', '<'), '&gt;', '>'), '&amp;', '&');
  plain := btrim(plain, E' \n\r\t');
  if plain = '' then return 0; end if;
  title := split_part(plain, E'\n', 1);
  msg := btrim(substr(plain, length(title) + 1), E' \n\r\t');
  if msg = '' then msg := title; title := 'Muhra HQ'; end if;
  body := jsonb_build_object('title', left(title, 200), 'message', left(msg, 3500),
    'priority', greatest(1, least(5, coalesce(p_priority, 3))), 'click', link,
    'actions', jsonb_build_array(jsonb_build_object('action', 'view', 'label', coalesce(nullif(p_button, ''), '📲 افتح في Muhra HQ'), 'url', link)));
  for c in
    select n2.topic from hq_ntfy n2 join team_members m on m.id = n2.member_id
    where m.active and n2.member_id = any(p_members)
  loop
    perform net.http_post(url := base, body := body || jsonb_build_object('topic', c.topic),
      headers := jsonb_build_object('Content-Type', 'application/json'));
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function hq_ntfy_send(text[], text, text, text, int) from public, anon, authenticated;
grant execute on function hq_ntfy_send(text[], text, text, text, int) to service_role;
revoke all on function hq_ntfy_topic() from public, anon;
revoke all on function hq_ntfy_unlink() from public, anon;
revoke all on function hq_ntfy_status() from public, anon;
grant execute on function hq_ntfy_topic(), hq_ntfy_unlink(), hq_ntfy_status() to authenticated;

-- Approval cards + morning digest (called by the n8n workflow): Telegram as before, plus ntfy.
create or replace function public.hq_tg_alert(p_secret text, p_text text, p_url text default null, p_button text default null)
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare
  tok text; c record; n int := 0;
  link text := case when p_url like 'https://baydon-create.github.io/muhra/%' then left(p_url, 300) else 'https://baydon-create.github.io/muhra/hq.html' end;
begin
  if p_secret is null or p_secret <> (select value from hq_private where key = 'digest_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(trim(p_text), '') = '' then return 0; end if;
  select value into tok from hq_private where key = 'tg_bot_token';
  if tok is not null then
    for c in
      select t.chat_id from hq_telegram t join team_members m on m.id = t.member_id
      where t.chat_id is not null and m.active and m.can_approve
    loop
      perform net.http_post(
        url := 'https://api.telegram.org/bot' || tok || '/sendMessage',
        body := jsonb_build_object('chat_id', c.chat_id, 'text', left(p_text, 4000), 'parse_mode', 'HTML',
          'disable_web_page_preview', true,
          'reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
            jsonb_build_object('text', coalesce(nullif(p_button, ''), 'افتح Muhra HQ'), 'url', link))))),
        headers := jsonb_build_object('Content-Type', 'application/json'));
      n := n + 1;
    end loop;
  end if;
  n := n + hq_ntfy_send(
    array(select id from team_members where active and can_approve), p_text, link, p_button,
    case when p_text like '%ملخص الصباح%' then 3 else 4 end);
  return n;
end $function$;

-- Day-before shoot reminders: Telegram as before, plus ntfy (high priority).
create or replace function public.hq_shoot_reminders()
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare tok text; sh record; c record; n int := 0; tomorrow date := (now() at time zone 'Africa/Cairo')::date + 1; txt text; who text[];
begin
  select value into tok from hq_private where key = 'tg_bot_token';
  for sh in select * from hq_shoots where shoot_date = tomorrow and stage in ('prep','shoot_day') and reminded_on is distinct from tomorrow loop
    txt := '<b>📸 تذكير: تصوير بكرة</b>' || E'\n' || replace(replace(replace(sh.title, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
      || coalesce(E'\n🕘 ' || nullif(replace(replace(sh.call_time, '<', '&lt;'), '>', '&gt;'), ''), '')
      || coalesce(E'\n📍 ' || nullif(replace(replace(sh.location, '<', '&lt;'), '>', '&gt;'), ''), '');
    who := array(select m.id from team_members m where m.active
                  and (m.id = sh.owner or m.id in (select x->>'member_id' from jsonb_array_elements(sh.crew) x)));
    if tok is not null then
      for c in
        select distinct t.chat_id from hq_telegram t where t.chat_id is not null and t.member_id = any(who)
      loop
        perform net.http_post(
          url := 'https://api.telegram.org/bot' || tok || '/sendMessage',
          body := jsonb_build_object('chat_id', c.chat_id, 'text', txt, 'parse_mode', 'HTML', 'disable_web_page_preview', true,
            'reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
              jsonb_build_object('text', '📲 افتح خطة التصوير', 'url', 'https://baydon-create.github.io/muhra/#shoot=' || sh.id))))),
          headers := jsonb_build_object('Content-Type', 'application/json'));
        n := n + 1;
      end loop;
    end if;
    n := n + hq_ntfy_send(who, txt, 'https://baydon-create.github.io/muhra/#shoot=' || sh.id, '📲 افتح خطة التصوير', 4);
    update hq_shoots set reminded_on = tomorrow where id = sh.id;
  end loop;
  return n;
end $function$;
