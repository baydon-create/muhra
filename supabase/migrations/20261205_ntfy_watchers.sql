-- Watchers: members listed in hq_private.notify_watchers (comma-separated ids) get every notification,
-- even ones not meant for them. send-push (tasks, mentions, briefs) reads the same list.
insert into hq_private(key, value) values ('notify_watchers', 'mohamed')
on conflict (key) do update set value = excluded.value;

create or replace function hq_watchers()
returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array(select btrim(x) from unnest(string_to_array((select value from hq_private where key = 'notify_watchers'), ',')) x
                        where btrim(x) <> ''), '{}');
$$;
revoke all on function hq_watchers() from public, anon, authenticated;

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
      where t.chat_id is not null and m.active and (m.can_approve or m.id = any(hq_watchers()))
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
    array(select id from team_members where active and (can_approve or id = any(hq_watchers()))), p_text, link, p_button,
    case when p_text like '%ملخص الصباح%' then 3 else 4 end);
  return n;
end $function$;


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
                  and (m.id = sh.owner or m.id in (select x->>'member_id' from jsonb_array_elements(sh.crew) x) or m.id = any(hq_watchers())));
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
