-- Blitzchecker Plus (Freemium).
-- Gratis: 1 Kind, 1 Elternteil, Timer, Nachweise, Freigabe, Punkte für Lernzeit und Noten, Shop, Lernserie, Stormi.
-- Plus: weitere Kinder, weitere Elternteile, Lernplan (Prüfungen, automatische Aufgaben, Erinnerungen),
--       Taschengeld-Auszahlung; in der App außerdem Monatsübersicht/CSV und Foto-Vergleich.
-- Der Abo-Status kommt von RevenueCat (Edge Function „billing“, Service-Rolle). Läuft Plus ab, wird nichts
-- gelöscht: das erste Kind und der erste Elternteil arbeiten normal weiter, weitere Konten pausieren.

create table public.family_plus (
  family_id uuid primary key references public.families(id) on delete cascade,
  active boolean not null default false,       -- laut RevenueCat aktiv
  expires_at timestamptz,                       -- null bei aktivem Abo = unbefristet (z. B. Lifetime)
  forever boolean not null default false,       -- manuell freigeschaltet (Gründerfamilie, Partner …)
  product_id text,
  store text,
  environment text,                             -- SANDBOX / PRODUCTION
  management_url text,                          -- Kundenportal (Paddle) zum Kündigen/Ändern
  updated_at timestamptz not null default now()
);
alter table public.family_plus enable row level security;
create policy family_plus_read on public.family_plus for select to authenticated
  using (family_id = lh_private.my_family());
grant select on public.family_plus to authenticated;

create or replace function lh_private.has_plus(p_family uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select p.forever or (p.active and (p.expires_at is null or p.expires_at > now()))
                   from public.family_plus p where p.family_id = p_family), false)
$$;

-- Ohne Plus darf nur das zuerst angelegte Kind bzw. der zuerst angelegte Elternteil aktiv arbeiten.
create or replace function lh_private.member_in_free_plan(p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.members m
    where m.user_id = p_user
      and m.user_id = (select x.user_id from public.members x
                       where x.family_id = m.family_id and x.role = m.role
                       order by x.created_at, x.user_id limit 1))
$$;

create or replace function lh_private.require_plus(p_family uuid, p_what text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not lh_private.has_plus(p_family) then
    perform lh_private.fail(p_what || ' gibt es mit Blitzchecker Plus.', 'PLUS');
  end if;
end $$;

-- Zentrale Rollenprüfungen: weitere Konten pausieren ohne Plus.
create or replace function lh_private.require_parent() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_family uuid;
begin
  select family_id into v_family from public.members where user_id = auth.uid() and role = 'parent';
  if v_family is null then perform lh_private.fail('Nur für Eltern erlaubt.', 'FORBIDDEN'); end if;
  if not lh_private.has_plus(v_family) and not lh_private.member_in_free_plan(auth.uid()) then
    perform lh_private.fail('Ein zweiter Elternteil kann Blitzchecker nur mit Plus nutzen. Der erste Elternteil kann Plus in „Mehr“ aktivieren.', 'PLUS');
  end if;
  return v_family;
end $$;

create or replace function lh_private.require_child() returns public.members
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.members;
begin
  select * into v from public.members where user_id = auth.uid() and role = 'child';
  if v.user_id is null then perform lh_private.fail('Nur im Kinderkonto möglich.', 'FORBIDDEN'); end if;
  if not lh_private.has_plus(v.family_id) and not lh_private.member_in_free_plan(v.user_id) then
    perform lh_private.fail('Dein Konto ist gerade pausiert. Frag deine Eltern – mit Blitzchecker Plus geht es sofort weiter.', 'PLUS');
  end if;
  return v;
end $$;

-- Konto anlegen: zweites Kind / zweiter Elternteil nur mit Plus
create or replace function public.admin_register_member(p_parent uuid, p_user uuid, p_role text, p_display_name text, p_username text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid;
begin
  select family_id into v_family from public.members where user_id = p_parent and role = 'parent';
  if v_family is null then perform lh_private.fail('Nur für Eltern erlaubt.', 'FORBIDDEN'); end if;
  if exists (select 1 from public.members where family_id = v_family and role = p_role) and not lh_private.has_plus(v_family) then
    perform lh_private.fail(case when p_role = 'child' then 'Weitere Kinder' else 'Weitere Elternteile' end
                            || ' gibt es mit Blitzchecker Plus.', 'PLUS');
  end if;
  insert into public.members (user_id, family_id, role, display_name, username)
  values (p_user, v_family, p_role, trim(p_display_name), case when p_role = 'child' then p_username end);
  if p_role = 'child' then
    insert into public.child_wallets (child_id, family_id, bank_rule_id)
    values (p_user, v_family, (lh_private.current_rule(v_family)).id);
  end if;
  return jsonb_build_object('user_id', p_user, 'family_id', v_family);
end $$;

-- Vorabprüfung für die Edge Function (damit kein Auth-Konto umsonst entsteht)
create or replace function public.admin_can_add(p_parent uuid, p_role text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid;
begin
  select family_id into v_family from public.members where user_id = p_parent and role = 'parent';
  if v_family is null then perform lh_private.fail('Nur für Eltern erlaubt.', 'FORBIDDEN'); end if;
  if exists (select 1 from public.members where family_id = v_family and role = p_role) and not lh_private.has_plus(v_family) then
    perform lh_private.fail(case when p_role = 'child' then 'Weitere Kinder' else 'Weitere Elternteile' end
                            || ' gibt es mit Blitzchecker Plus.', 'PLUS');
  end if;
  return true;
end $$;

-- Lernplan: Termine anlegen/ändern nur mit Plus (Löschen bleibt immer möglich)
alter function public.upsert_exam(uuid, uuid, uuid, text, text, date, time, text, int, text, text) rename to upsert_exam_base;
create or replace function public.upsert_exam(
  p_id uuid, p_child uuid, p_subject uuid, p_kind text, p_title text, p_exam_date date,
  p_exam_time time, p_topics text, p_lead_days int, p_status text, p_source text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform lh_private.require_plus(lh_private.require_parent_of(p_child), 'Der Lernplan mit Prüfungsterminen');
  return public.upsert_exam_base(p_id, p_child, p_subject, p_kind, p_title, p_exam_date, p_exam_time, p_topics, p_lead_days, p_status, p_source);
end $$;

-- Taschengeld: einschalten und auszahlen nur mit Plus
alter function public.set_payout_settings(boolean, int, int, int) rename to set_payout_settings_base;
create or replace function public.set_payout_settings(p_enabled boolean, p_points_per_euro int, p_min int, p_step int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(p_enabled, true) then perform lh_private.require_plus(lh_private.require_parent(), 'Taschengeld-Auszahlungen'); end if;
  return public.set_payout_settings_base(p_enabled, p_points_per_euro, p_min, p_step);
end $$;

alter function public.payout_request(uuid, int) rename to payout_request_plus_base;
create or replace function public.payout_request(p_id uuid, p_points int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid;
begin
  select family_id into v_family from public.members where user_id = auth.uid();
  if v_family is not null and not lh_private.has_plus(v_family) and not exists (select 1 from public.payout_requests where id = p_id) then
    perform lh_private.fail('Taschengeld-Auszahlungen sind gerade nicht aktiv. Löse deine Punkte im Shop ein!', 'PLUS');
  end if;
  return public.payout_request_plus_base(p_id, p_points);
end $$;

-- whoami liefert den Plus-Status mit (Client blendet Funktionen danach ein/aus)
create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('member', to_jsonb(m), 'family', to_jsonb(f), 'server_now', now(),
    'plus', jsonb_build_object(
      'active', lh_private.has_plus(f.id),
      'forever', coalesce(p.forever, false),
      'expires_at', p.expires_at,
      'management_url', p.management_url,
      'environment', p.environment,
      'member_active', lh_private.has_plus(f.id) or lh_private.member_in_free_plan(m.user_id)))
  from public.members m join public.families f on f.id = m.family_id
  left join public.family_plus p on p.family_id = f.id
  where m.user_id = auth.uid()
$$;

-- Erinnerungen hängen am Lernplan: nur für Plus-Familien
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
      and lh_private.has_plus(mb.family_id)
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

-- Bestehende Familien (vor dem Start von Plus angelegt) behalten alles: dauerhaft Plus.
insert into public.family_plus (family_id, forever) select id, true from public.families
on conflict (family_id) do nothing;

-- Ausführungsrechte
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.admin_register_member(uuid, uuid, text, text, text), public.admin_assert_parent(uuid, uuid),
  public.admin_can_add(uuid, text), public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) from authenticated;
revoke execute on function public.payout_request_base(uuid, int), public.payout_request_plus_base(uuid, int),
  public.child_overview_base(uuid), public.upsert_exam_base(uuid, uuid, uuid, text, text, date, time, text, int, text, text),
  public.set_payout_settings_base(boolean, int, int, int) from authenticated;
grant execute on function public.admin_register_member(uuid, uuid, text, text, text), public.admin_assert_parent(uuid, uuid),
  public.admin_can_add(uuid, text) to service_role;
revoke execute on all functions in schema lh_private from public, anon, authenticated;
grant execute on function lh_private.my_family(), lh_private.my_role(), lh_private.can_see_child(uuid, uuid), lh_private.today() to authenticated;
