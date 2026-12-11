-- Blitzchecker – Push-Benachrichtigungen
-- Ablauf: Ereignisse (review_log, Bonus im Journal) und der Erinnerungs-Zeitplan legen Nachrichten in den
-- Postausgang lh_private.push_outbox. Ein Trigger stößt per pg_net die Edge Function „push-send“ an; sie holt
-- offene Nachrichten über push_claim (nur service_role), verschickt sie (Web Push bzw. APNs) und meldet das
-- Ergebnis über push_done zurück. pg_cron wiederholt fehlgeschlagene Zustellungen und plant Erinnerungen.
-- Adresse und Geheimnis der Edge Function liegen im Supabase Vault (siehe README) – fehlen sie, bleibt alles
-- still im Postausgang und es geht nichts schief.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- Geräte und Einstellungen
-- ---------------------------------------------------------------------------

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('web', 'apns')),
  endpoint text not null unique check (length(endpoint) between 20 and 1000),  -- Web: Push-Adresse, APNs: Gerätetoken
  p256dh text check (length(p256dh) <= 200),
  auth text check (length(auth) <= 100),
  device text check (length(device) <= 120),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  check (kind <> 'web' or (p256dh is not null and auth is not null))
);
create index on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy push_sub_read on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.push_subscriptions from anon, authenticated;
revoke all on public.push_subscriptions from anon;
grant select on public.push_subscriptions to authenticated;

alter table public.members
  add column notify_events boolean not null default true,
  add column notify_reminders boolean not null default true,
  add column remind_hour int not null default 16 check (remind_hour between 6 and 21);

create table lh_private.push_outbox (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  url text not null default '#/',
  tag text,
  dedup_key text unique,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index on lh_private.push_outbox (created_at) where sent_at is null;
revoke all on lh_private.push_outbox from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hilfsfunktionen
-- ---------------------------------------------------------------------------

create or replace function lh_private.fmt_points(p int) returns text
language sql immutable as $$ select replace(to_char(p, 'FM999,999,990'), ',', '.') $$;

create or replace function lh_private.fmt_euro(p int) returns text
language sql immutable as $$ select replace(to_char(p / 100.0, 'FM999999990.00'), '.', ',') || ' €' $$;

create or replace function lh_private.fmt_duration(sec int) returns text
language sql immutable as $$
  select case when coalesce(sec, 0) >= 3600
              then (sec / 3600) || ' h' || case when (sec % 3600) / 60 > 0 then ' ' || ((sec % 3600) / 60) || ' min' else '' end
              else greatest(coalesce(sec, 0) / 60, 1) || ' min' end
$$;

-- Nachricht für einen Benutzer vormerken (nur wenn er ein Gerät angemeldet hat und es wünscht).
create or replace function lh_private.notify(p_user uuid, p_title text, p_body text, p_url text, p_tag text,
                                             p_reminder boolean default false, p_dedup text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user is null then return; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = p_user) then return; end if;
  if not exists (select 1 from public.members where user_id = p_user
                   and (case when p_reminder then notify_reminders else notify_events end)) then return; end if;
  insert into lh_private.push_outbox (user_id, title, body, url, tag, dedup_key)
  values (p_user, left(p_title, 120), left(coalesce(p_body, ''), 300), coalesce(p_url, '#/'), p_tag, p_dedup)
  on conflict (dedup_key) do nothing;
end $$;

-- An alle Eltern der Familie (außer dem Auslöser selbst).
create or replace function lh_private.notify_parents(p_family uuid, p_except uuid, p_title text, p_body text, p_url text, p_tag text)
returns void language sql security definer set search_path = public, pg_temp as $$
  select lh_private.notify(user_id, p_title, p_body, p_url, p_tag)
  from public.members where family_id = p_family and role = 'parent' and user_id is distinct from p_except
$$;

-- Edge Function anstoßen (asynchron über pg_net, erst nach erfolgreichem Commit). Fehler hier dürfen
-- niemals eine Buchung oder Freigabe verhindern.
create or replace function lh_private.kick_push() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_url text; v_secret text;
begin
  if current_setting('lernheld.no_push_kick', true) = 'on' then return; end if;  -- nur für Tests
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'lernheld_push_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'lernheld_push_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(url := v_url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 20000);
exception when others then
  raise warning 'Blitzchecker push kick: %', sqlerrm;
end $$;

create or replace function lh_private.outbox_kick_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform lh_private.kick_push();
  return null;
end $$;
create trigger push_outbox_kick after insert on lh_private.push_outbox
  for each statement execute function lh_private.outbox_kick_trigger();

-- ---------------------------------------------------------------------------
-- Ereignisse → Nachrichten
-- ---------------------------------------------------------------------------

create or replace function lh_private.log_push_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_child text; v_subject text; s public.sessions; a public.achievements; r public.payout_requests;
begin
  begin
    select display_name into v_child from public.members where user_id = new.child_id;

    if new.entity_type = 'session' then
      select * into s from public.sessions where id = new.entity_id;
      select name into v_subject from public.subjects where id = s.subject_id;
      if new.action = 'submitted' then
        perform lh_private.notify_parents(new.family_id, new.created_by, '📚 ' || v_child || ' hat gelernt',
          coalesce(v_subject, 'Lernzeit') || ': ' || lh_private.fmt_duration(s.measured_seconds) || ' – bitte prüfen und freigeben.', '#/', 'review');
      elsif new.action = 'approved' then
        perform lh_private.notify(new.child_id, '✅ Lernzeit freigegeben',
          case when coalesce(s.points_awarded, 0) > 0
               then '+' || lh_private.fmt_points(s.points_awarded) || ' Punkte für ' || coalesce(v_subject, 'deine Lernzeit') || '. Super gemacht!'
               else lh_private.fmt_duration(s.confirmed_seconds) || ' ' || coalesce(v_subject, '') || ' wurden deinem Restzeit-Konto gutgeschrieben.' end,
          '#/verlauf', 'session-' || s.id);
      elsif new.action = 'query' then
        perform lh_private.notify(new.child_id, '💬 Rückfrage zu deiner Lerneinheit', coalesce(new.message, ''), '#/einheit/' || s.id, 'session-' || s.id);
      elsif new.action = 'rejected' then
        perform lh_private.notify(new.child_id, '❌ Lerneinheit nicht freigegeben', coalesce(new.message, ''), '#/einheit/' || s.id, 'session-' || s.id);
      elsif new.action = 'manual_added' then
        perform lh_private.notify(new.child_id, '➕ Lernzeit nachgetragen',
          coalesce(v_subject, '') || ': ' || lh_private.fmt_duration(s.confirmed_seconds) || ' wurden für dich nachgetragen.', '#/verlauf', 'session-' || s.id);
      end if;

    elsif new.entity_type = 'achievement' then
      select * into a from public.achievements where id = new.entity_id;
      if new.action = 'submitted' then
        perform lh_private.notify_parents(new.family_id, new.created_by, '🏆 Neue Leistung von ' || v_child,
          a.title || case when a.grade is not null then ' – Note ' || a.grade else '' end || '. Bitte prüfen.', '#/', 'review');
      elsif new.action = 'approved' then
        perform lh_private.notify(new.child_id, '🏆 Leistung freigegeben',
          case when coalesce(a.points_awarded, 0) > 0 then '+' || lh_private.fmt_points(a.points_awarded) || ' Punkte für ' || a.title || '!'
               else a.title || ' wurde bestätigt.' end, '#/leistungen', 'ach-' || a.id);
      elsif new.action in ('query', 'rejected') then
        perform lh_private.notify(new.child_id,
          case new.action when 'query' then '💬 Rückfrage zu ' || a.title else '❌ ' || a.title || ' nicht freigegeben' end,
          coalesce(new.message, ''), '#/leistung/' || a.id, 'ach-' || a.id);
      end if;

    elsif new.entity_type = 'payout' then
      select * into r from public.payout_requests where id = new.entity_id;
      if new.action = 'requested' then
        perform lh_private.notify_parents(new.family_id, new.created_by, '💶 Auszahlungswunsch',
          v_child || ' möchte ' || lh_private.fmt_euro(r.points) || ' ausgezahlt bekommen.', '#/auszahlungen', 'payout');
      elsif new.action = 'paid' then
        perform lh_private.notify(new.child_id, '💶 Auszahlung erledigt', lh_private.fmt_euro(r.points) || ' wurden dir ausgezahlt.', '#/konto', 'payout-' || r.id);
      elsif new.action = 'rejected' then
        perform lh_private.notify(new.child_id, '💶 Auszahlung nicht erfolgt',
          coalesce(nullif(trim(new.message), ''), 'Deine Punkte sind wieder frei verfügbar.'), '#/konto', 'payout-' || r.id);
      end if;
    end if;
  exception when others then
    raise warning 'Blitzchecker push enqueue: %', sqlerrm;
  end;
  return null;
end $$;
create trigger review_log_push after insert on public.review_log
  for each row execute function lh_private.log_push_trigger();

create or replace function lh_private.ledger_push_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    if new.kind = 'bonus' then
      perform lh_private.notify(new.child_id, '🎁 Bonus: +' || lh_private.fmt_points(new.points) || ' Punkte', coalesce(new.reason, ''), '#/konto', 'bonus-' || new.id);
    end if;
  exception when others then
    raise warning 'Blitzchecker push enqueue: %', sqlerrm;
  end;
  return null;
end $$;
create trigger ledger_push after insert on public.ledger
  for each row execute function lh_private.ledger_push_trigger();

-- ---------------------------------------------------------------------------
-- Erinnerungen (stündlich geprüft; jedes Kind bekommt höchstens eine Erinnerung pro Tag, zur eingestellten Stunde)
-- ---------------------------------------------------------------------------

create or replace function lh_private.queue_reminders(p_force boolean default false) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := lh_private.today();
  v_hour int := extract(hour from now() at time zone 'Europe/Vienna')::int;
  m record; v_lines text[]; v_n int := 0; v_tasks int;
begin
  for m in
    select mb.user_id, mb.family_id, mb.remind_hour, f.default_lead_days
    from public.members mb join public.families f on f.id = mb.family_id
    where mb.role = 'child' and mb.notify_reminders
      and (p_force or mb.remind_hour = v_hour)
      and exists (select 1 from public.push_subscriptions ps where ps.user_id = mb.user_id)
  loop
    v_lines := '{}';
    -- Termine morgen
    select v_lines || coalesce(array_agg('📝 Morgen: ' || sj.code || ' ' || e.title || '. Eine kurze Wiederholung reicht.' order by e.exam_time nulls last), '{}')
      into v_lines
    from public.exams e join public.subjects sj on sj.id = e.subject_id
    where e.child_id = m.user_id and e.status = 'planned' and e.exam_date = v_today + 1;
    -- Vorbereitung beginnt heute
    select v_lines || coalesce(array_agg('🚀 Heute beginnt die Vorbereitung für ' || sj.code || ' ' || e.title || ' (' || to_char(e.exam_date, 'DD.MM.') || ').'), '{}')
      into v_lines
    from public.exams e join public.subjects sj on sj.id = e.subject_id
    where e.child_id = m.user_id and e.status = 'planned' and e.exam_date > v_today + 1
      and e.exam_date - coalesce(e.lead_days, m.default_lead_days) = v_today;
    -- offene Lernaufgaben heute
    select count(*) into v_tasks
    from public.exam_tasks t join public.exams e on e.id = t.exam_id
    where t.child_id = m.user_id and t.due_date = v_today and t.done_at is null and not t.hidden and e.status = 'planned';
    if v_tasks = 1 then
      select v_lines || ('📚 Heute: ' || t.title || ' (' || t.minutes || ' min)') into v_lines
      from public.exam_tasks t join public.exams e on e.id = t.exam_id
      where t.child_id = m.user_id and t.due_date = v_today and t.done_at is null and not t.hidden and e.status = 'planned' limit 1;
    elsif v_tasks > 1 then
      v_lines := v_lines || ('📚 Heute stehen ' || v_tasks || ' Lernaufgaben an.');
    end if;

    if cardinality(v_lines) > 0 then
      perform lh_private.notify(m.user_id,
        case when cardinality(v_lines) = 1 then 'Blitzchecker erinnert dich' else 'Blitzchecker: ' || cardinality(v_lines) || ' Erinnerungen' end,
        array_to_string(v_lines, ' '), '#/', 'reminder', true, 'reminder:' || m.user_id || ':' || v_today);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- RPC für Clients
-- ---------------------------------------------------------------------------

-- Gerät anmelden bzw. einem neuen Benutzer zuordnen (Endpunkte sind geheim; wer ihn kennt, besitzt das Gerät).
create or replace function public.push_subscribe(p_kind text, p_endpoint text, p_p256dh text, p_auth text, p_device text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.members where user_id = auth.uid()) then
    perform lh_private.fail('Nicht angemeldet.', 'FORBIDDEN');
  end if;
  if p_kind not in ('web', 'apns') then perform lh_private.fail('Unbekannter Gerätetyp.'); end if;
  if p_kind = 'web' and (p_endpoint !~ '^https://' or p_p256dh is null or p_auth is null) then
    perform lh_private.fail('Ungültige Push-Anmeldung.');
  end if;
  insert into public.push_subscriptions (user_id, kind, endpoint, p256dh, auth, device)
  values (auth.uid(), p_kind, p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = excluded.user_id, kind = excluded.kind, p256dh = excluded.p256dh,
    auth = excluded.auth, device = excluded.device
  returning id into v_id;
  -- höchstens 10 Geräte pro Benutzer (älteste fliegen raus)
  delete from public.push_subscriptions where user_id = auth.uid() and id in (
    select id from public.push_subscriptions where user_id = auth.uid() order by created_at desc offset 10);
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;

create or replace function public.set_notify_prefs(p_events boolean, p_reminders boolean, p_hour int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members;
begin
  if p_hour is not null and (p_hour < 6 or p_hour > 21) then perform lh_private.fail('Uhrzeit zwischen 6 und 21 Uhr wählen.'); end if;
  update public.members set notify_events = coalesce(p_events, notify_events), notify_reminders = coalesce(p_reminders, notify_reminders),
    remind_hour = coalesce(p_hour, remind_hour)
  where user_id = auth.uid() returning * into m;
  if m.user_id is null then perform lh_private.fail('Nicht angemeldet.', 'FORBIDDEN'); end if;
  return jsonb_build_object('notify_events', m.notify_events, 'notify_reminders', m.notify_reminders, 'remind_hour', m.remind_hour);
end $$;

-- Testnachricht an die eigenen Geräte.
create or replace function public.push_test() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  select count(*) into v_n from public.push_subscriptions where user_id = auth.uid();
  if v_n = 0 then perform lh_private.fail('Auf diesem Konto ist noch kein Gerät für Mitteilungen angemeldet.', 'NO_DEVICE'); end if;
  insert into lh_private.push_outbox (user_id, title, body, url, tag)
  values (auth.uid(), '🔔 Blitzchecker', 'Mitteilungen funktionieren auf diesem Gerät.', '#/', 'test');
  return jsonb_build_object('devices', v_n);
end $$;

-- ---------------------------------------------------------------------------
-- RPC für die Edge Function (nur service_role)
-- ---------------------------------------------------------------------------

-- Holt offene Nachrichten samt Zielgeräten und markiert sie als „in Arbeit“ (2 min Sperre).
create or replace function public.push_claim(p_limit int default 100) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  with c as (
    select id from lh_private.push_outbox
    where sent_at is null and attempts < 5 and created_at > now() - interval '1 day'
      and (claimed_at is null or claimed_at < now() - interval '2 minutes')
    order by id limit least(greatest(p_limit, 1), 500)
    for update skip locked
  ), u as (
    update lh_private.push_outbox o set claimed_at = now(), attempts = o.attempts + 1, last_error = null
    from c where o.id = c.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'title', u.title, 'body', u.body, 'url', u.url, 'tag', u.tag,
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
             from public.push_subscriptions s where s.user_id = u.user_id)) order by u.id), '[]'::jsonb)
  into v from u;
  return v;
end $$;

-- p_sent: zugestellte Nachrichten; p_failed: [{id, error}] (bleiben 2 min gesperrt, dann neuer Versuch – höchstens 5);
-- p_gone: abgemeldete Geräte (404/410 bzw. ungültiges Token) werden gelöscht; p_ok: erreichbare Geräte.
create or replace function public.push_done(p_sent bigint[], p_failed jsonb, p_gone uuid[], p_ok uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update lh_private.push_outbox set sent_at = now(), last_error = null where id = any(coalesce(p_sent, '{}'));
  update lh_private.push_outbox o set last_error = left(f->>'error', 300)
  from jsonb_array_elements(coalesce(p_failed, '[]'::jsonb)) f where o.id = (f->>'id')::bigint;
  delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  update public.push_subscriptions set last_ok_at = now() where id = any(coalesce(p_ok, '{}'));
  -- Aufräumen: alte Nachrichten nach 14 Tagen löschen
  delete from lh_private.push_outbox where created_at < now() - interval '14 days';
end $$;

revoke execute on function public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) to service_role;
grant execute on function public.push_subscribe(text, text, text, text, text), public.push_unsubscribe(text),
  public.set_notify_prefs(boolean, boolean, int), public.push_test() to authenticated;
revoke execute on function public.push_subscribe(text, text, text, text, text), public.push_unsubscribe(text),
  public.set_notify_prefs(boolean, boolean, int), public.push_test() from public, anon;
revoke execute on all functions in schema lh_private from public, anon, authenticated;
grant execute on function lh_private.my_family(), lh_private.my_role(), lh_private.can_see_child(uuid, uuid), lh_private.today() to authenticated;

-- ---------------------------------------------------------------------------
-- Zeitplan: Erinnerungen stündlich, Zustellung nachholen alle 5 Minuten
-- ---------------------------------------------------------------------------

create or replace function lh_private.push_cron() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if extract(minute from now())::int < 5 then perform lh_private.queue_reminders(); end if;
  if exists (select 1 from lh_private.push_outbox where sent_at is null and attempts < 5 and created_at > now() - interval '1 day'
               and (claimed_at is null or claimed_at < now() - interval '2 minutes')) then
    perform lh_private.kick_push();
  end if;
end $$;

select cron.schedule('lernheld-push', '*/5 * * * *', 'select lh_private.push_cron()');
