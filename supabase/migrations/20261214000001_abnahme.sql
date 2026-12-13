-- Korrekturen aus dem Abnahmetest vom 13.12.2026.
-- 1. Zustimmung zu den Nutzungsbedingungen bei der Registrierung festhalten (Zeitpunkt + Textstand).
-- 2. Abo-Daten (Kundenportal-Link) sind nur für Eltern lesbar.
-- 3. Kinder sehen keine Eurobeträge: Auszahlungsbuchungen ohne Betrag (die alte Umrechnung war zudem fest 100:1).
-- 4. Plus läuft ab, während ein weiteres Kind lernt: die begonnene Einheit kann pausiert, gestoppt,
--    bearbeitet, eingereicht oder verworfen werden. Neu starten und weiterlernen bleibt Plus vorbehalten.
-- 5. Textkorrekturen in Meldungen.
-- Alles ist mit der bisherigen App verträglich (keine Signatur ändert sich, neue Funktionen sind zusätzlich).

-- ---------------------------------------------------------------------------
-- 1. Nutzungsbedingungen
-- ---------------------------------------------------------------------------
alter table public.members
  add column terms_version text,
  add column terms_accepted_at timestamptz;

-- Hält fest, welchem Textstand der angemeldete Elternteil bei der Registrierung zugestimmt hat.
-- Der Zeitpunkt kommt vom Server. Wiederholung mit gleichem Stand ändert nichts.
create or replace function public.accept_terms(p_version text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members; v_version text := left(trim(coalesce(p_version, '')), 40);
begin
  select * into m from public.members where user_id = auth.uid() and role = 'parent';
  if m.user_id is null then perform lh_private.fail('Nur für Eltern erlaubt.', 'FORBIDDEN'); end if;
  if v_version = '' then perform lh_private.fail('Textstand fehlt.'); end if;
  if m.terms_version is distinct from v_version then
    update public.members set terms_version = v_version, terms_accepted_at = now() where user_id = m.user_id returning * into m;
  end if;
  return jsonb_build_object('terms_version', m.terms_version, 'terms_accepted_at', m.terms_accepted_at);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Abo-Daten nur für Eltern
-- ---------------------------------------------------------------------------
drop policy family_plus_read on public.family_plus;
create policy family_plus_read on public.family_plus for select to authenticated
  using (family_id = lh_private.my_family() and lh_private.my_role() = 'parent');

create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('member', to_jsonb(m), 'family', to_jsonb(f), 'server_now', now(),
    'plus', jsonb_build_object(
      'active', lh_private.has_plus(f.id),
      'forever', coalesce(p.forever, false),
      'expires_at', p.expires_at,
      'cancelled_at', p.cancelled_at,
      'billing_issue_at', p.billing_issue_at,
      'management_url', case when m.role = 'parent' then p.management_url end,   -- Kundenportal: nie für Kinderkonten
      'environment', p.environment,
      'member_active', lh_private.has_plus(f.id) or lh_private.member_in_free_plan(m.user_id)))
  from public.members m join public.families f on f.id = m.family_id
  left join public.family_plus p on p.family_id = f.id
  where m.user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- 3. Auszahlung: Buchungstext ohne Eurobetrag
-- ---------------------------------------------------------------------------
create or replace function public.payout_decide(p_id uuid, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.payout_requests;
begin
  select * into r from public.payout_requests where id = p_id for update;
  if r.id is null then perform lh_private.fail('Anfrage nicht gefunden.', 'NOT_FOUND'); end if;
  perform lh_private.require_parent_of(r.child_id);
  if p_action not in ('paid', 'rejected') then perform lh_private.fail('Unbekannte Aktion.'); end if;
  if r.status = p_action then return to_jsonb(r); end if;  -- Doppelklick: nichts erneut buchen
  if r.status <> 'requested' then perform lh_private.fail('Diese Anfrage ist bereits erledigt.', 'STATE'); end if;
  perform 1 from public.child_wallets where child_id = r.child_id for update;
  update public.child_wallets set reserved = reserved - r.points where child_id = r.child_id;
  if p_action = 'paid' then
    -- Das Kind sieht die Buchung: nur Punkte, kein Eurobetrag (Eltern rechnen beim Auszahlen selbst um)
    perform lh_private.book(r.child_id, 'payout', -r.points, false, 'payout', r.id,
                            coalesce(nullif(trim(p_note), ''), 'Taschengeld'), null, null);
  end if;
  update public.payout_requests set status = p_action, note = nullif(trim(p_note), ''), decided_at = now(), decided_by = auth.uid()
  where id = p_id returning * into r;
  perform lh_private.log(r.family_id, r.child_id, 'payout', p_id, p_action, p_note);
  return to_jsonb(r);
end $$;

-- Bereits vorhandene Buchungen: automatisch erzeugten Text „Auszahlung 5.00 €“ ersetzen
update public.ledger set reason = 'Taschengeld'
 where kind = 'payout' and reason ~ '^Auszahlung [0-9]+[.,][0-9]{2} €$';

-- ---------------------------------------------------------------------------
-- 4. Begonnene Lerneinheit trotz pausiertem Konto abschließen
-- ---------------------------------------------------------------------------
-- Wie require_child(), aber ein pausiertes Kind darf an einer eigenen, bereits vorhandenen Einheit weiterarbeiten.
-- Neue Einheiten entstehen nur über session_start – dort gilt weiter die strenge Prüfung.
create or replace function lh_private.require_child_for_session(p_session uuid) returns public.members
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.members;
begin
  select * into v from public.members where user_id = auth.uid() and role = 'child';
  if v.user_id is null then perform lh_private.fail('Nur im Kinderkonto möglich.', 'FORBIDDEN'); end if;
  if not lh_private.has_plus(v.family_id) and not lh_private.member_in_free_plan(v.user_id)
     and not exists (select 1 from public.sessions s where s.id = p_session and s.child_id = v.user_id) then
    perform lh_private.fail('Dein Konto ist gerade pausiert. Frag deine Eltern – mit Blitzchecker Plus geht es sofort weiter.', 'PLUS');
  end if;
  return v;
end $$;

create or replace function public.session_event(
  p_session uuid, p_event_id uuid, p_kind text, p_client_at timestamptz default null, p_offline boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child_for_session(p_session); s public.sessions; t record; v_next text;
begin
  select * into s from public.sessions where id = p_session for update;
  if s.id is null or s.child_id <> m.user_id then perform lh_private.fail('Lerneinheit nicht gefunden.', 'NOT_FOUND'); end if;
  if exists (select 1 from public.session_events where id = p_event_id) then
    return lh_private.session_json(p_session);  -- schon verarbeitet
  end if;
  -- Pausiertes Konto: pausieren und stoppen ja, weiterlernen nein
  if p_kind = 'resume' and not lh_private.has_plus(m.family_id) and not lh_private.member_in_free_plan(m.user_id) then
    perform lh_private.fail('Dein Konto ist gerade pausiert. Du kannst diese Lerneinheit noch stoppen und einreichen – weiterlernen geht wieder mit Blitzchecker Plus.', 'PLUS');
  end if;
  v_next := case
    when p_kind = 'pause'  and s.status = 'running' then 'paused'
    when p_kind = 'resume' and s.status = 'paused' then 'running'
    when p_kind = 'stop'   and s.status in ('running', 'paused') then 'draft'
  end;
  if v_next is null then
    perform lh_private.fail('Diese Aktion passt nicht zum aktuellen Stand der Lerneinheit.', 'STATE');
  end if;
  select * into t from lh_private.event_time(p_session, p_client_at, p_offline);
  insert into public.session_events (id, session_id, kind, at, client_at, offline)
  values (p_event_id, p_session, p_kind, t.v_at, p_client_at, coalesce(p_offline, false));
  update public.sessions set status = v_next, updated_at = now(),
    flags = case when t.v_flag is not null and not (t.v_flag = any(flags)) then flags || t.v_flag else flags end,
    ended_at = case when p_kind = 'stop' then t.v_at else ended_at end
  where id = p_session;
  if p_kind = 'stop' then
    update public.sessions set measured_seconds = lh_private.active_seconds(p_session) where id = p_session;
  end if;
  return lh_private.session_json(p_session);
end $$;

create or replace function public.session_update(
  p_session uuid, p_subject uuid, p_goal text, p_exam uuid, p_task uuid, p_note text, p_no_photo boolean, p_no_photo_desc text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child_for_session(p_session); s public.sessions;
begin
  select * into s from public.sessions where id = p_session for update;
  if s.id is null or s.child_id <> m.user_id then perform lh_private.fail('Lerneinheit nicht gefunden.', 'NOT_FOUND'); end if;
  if s.status not in ('running', 'paused', 'draft', 'query') then
    perform lh_private.fail('Diese Lerneinheit kann nicht mehr geändert werden.', 'LOCKED');
  end if;
  if not exists (select 1 from public.subjects where id = p_subject and family_id = m.family_id) then perform lh_private.fail('Fach nicht gefunden.'); end if;
  if p_exam is not null and not exists (select 1 from public.exams where id = p_exam and child_id = m.user_id) then perform lh_private.fail('Termin nicht gefunden.'); end if;
  if p_task is not null and not exists (select 1 from public.exam_tasks where id = p_task and child_id = m.user_id) then perform lh_private.fail('Lernaufgabe nicht gefunden.'); end if;
  update public.sessions set subject_id = p_subject, goal = trim(p_goal), exam_id = p_exam, task_id = p_task,
    note = nullif(trim(p_note), ''), no_photo = coalesce(p_no_photo, false), no_photo_desc = nullif(trim(p_no_photo_desc), ''),
    updated_at = now()
  where id = p_session;
  return lh_private.session_json(p_session);
end $$;

create or replace function public.session_submit(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child_for_session(p_session); s public.sessions; v_photos int; v_long int;
begin
  select * into s from public.sessions where id = p_session for update;
  if s.id is null or s.child_id <> m.user_id then perform lh_private.fail('Lerneinheit nicht gefunden.', 'NOT_FOUND'); end if;
  if s.status = 'submitted' then return lh_private.session_json(p_session); end if;
  if s.status not in ('draft', 'query') then perform lh_private.fail('Diese Lerneinheit kann nicht eingereicht werden.', 'STATE'); end if;
  select count(*) into v_photos from public.photos where session_id = p_session and deleted_at is null;
  if v_photos = 0 and not (s.no_photo and coalesce(length(trim(s.no_photo_desc)), 0) >= 3) then
    perform lh_private.fail('Bitte ein Foto hinzufügen oder „Ohne Foto – bitte persönlich bestätigen“ wählen und kurz beschreiben, was du gemacht hast.', 'PROOF');
  end if;
  select long_session_seconds into v_long from public.families where id = s.family_id;
  update public.sessions set status = 'submitted', submitted_at = now(), updated_at = now(),
    flags = case when s.measured_seconds > v_long and not ('long' = any(flags)) then flags || 'long'::text else flags end
  where id = p_session;
  perform lh_private.log(s.family_id, s.child_id, 'session', s.id, 'submitted', null);
  return lh_private.session_json(p_session);
end $$;

create or replace function public.session_discard(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child_for_session(p_session); s public.sessions;
begin
  select * into s from public.sessions where id = p_session for update;
  if s.id is null or s.child_id <> m.user_id then perform lh_private.fail('Lerneinheit nicht gefunden.', 'NOT_FOUND'); end if;
  if s.status not in ('running', 'paused', 'draft') or s.submitted_at is not null then
    perform lh_private.fail('Nur nicht eingereichte Entwürfe können verworfen werden.', 'STATE');
  end if;
  update public.sessions set status = 'discarded', updated_at = now(),
    ended_at = coalesce(ended_at, now()), measured_seconds = coalesce(measured_seconds, lh_private.active_seconds(p_session))
  where id = p_session;
  return lh_private.session_json(p_session);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Textkorrekturen
-- ---------------------------------------------------------------------------
-- „Den Lernplan … gibt es mit Blitzchecker Plus.“ (vorher „Der Lernplan …“)
create or replace function public.upsert_exam(
  p_id uuid, p_child uuid, p_subject uuid, p_kind text, p_title text, p_exam_date date,
  p_exam_time time, p_topics text, p_lead_days int, p_status text, p_source text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform lh_private.require_plus(lh_private.require_parent_of(p_child), 'Den Lernplan mit Prüfungsterminen');
  return public.upsert_exam_base(p_id, p_child, p_subject, p_kind, p_title, p_exam_date, p_exam_time, p_topics, p_lead_days, p_status, p_source);
end $$;

-- Meldung nennt das Kästchen so, wie es in der App heißt
create or replace function public.achievement_submit(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); a public.achievements; r public.reward_rules;
begin
  select * into a from public.achievements where id = p_id for update;
  if a.id is null or a.child_id <> m.user_id then perform lh_private.fail('Leistung nicht gefunden.', 'NOT_FOUND'); end if;
  if a.status = 'submitted' then return to_jsonb(a); end if;
  if a.status not in ('draft', 'query') then perform lh_private.fail('Diese Leistung kann nicht eingereicht werden.', 'STATE'); end if;
  if not a.proof_in_person and not exists (select 1 from public.photos where achievement_id = p_id and deleted_at is null) then
    perform lh_private.fail('Bitte ein Foto oder eine Datei hinzufügen – oder „Den Nachweis zeige ich meinen Eltern persönlich“ ankreuzen.', 'PROOF');
  end if;
  -- Zusage zum Zeitpunkt der Einreichung festhalten
  r := lh_private.current_rule(a.family_id);
  update public.achievements set status = 'submitted', submitted_at = now(), rule_id = r.id,
    proposed_points = lh_private.grade_points(r, a.kind, a.grade)
  where id = p_id returning * into a;
  perform lh_private.log(a.family_id, a.child_id, 'achievement', a.id, 'submitted', null);
  return to_jsonb(a);
end $$;

-- „in Schritten von 100 Punkten“ (vorher „100-er-Schritten“)
create or replace function public.payout_request_base(p_id uuid, p_points int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); w public.child_wallets; f public.families; r public.payout_requests;
begin
  select * into r from public.payout_requests where id = p_id;
  if r.id is not null then
    if r.child_id <> m.user_id then perform lh_private.fail('Kein Zugriff.', 'FORBIDDEN'); end if;
    return to_jsonb(r);
  end if;
  select * into f from public.families where id = m.family_id;
  select * into w from public.child_wallets where child_id = m.user_id for update;
  if p_points < f.payout_min or p_points % f.payout_step <> 0 then
    perform lh_private.fail(format('Taschengeld kannst du ab %s Punkten in Schritten von %s Punkten anfragen.',
                                   lh_private.fmt_points(f.payout_min), lh_private.fmt_points(f.payout_step)), 'STEP');
  end if;
  if p_points > w.balance - w.reserved then
    perform lh_private.fail('Nicht genug verfügbares Guthaben.', 'INSUFFICIENT');
  end if;
  update public.child_wallets set reserved = reserved + p_points where child_id = m.user_id;
  insert into public.payout_requests (id, family_id, child_id, points, status) values (p_id, m.family_id, m.user_id, p_points, 'requested')
  returning * into r;
  perform lh_private.log(m.family_id, m.user_id, 'payout', p_id, 'requested', null);
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------------------
-- Ausführungsrechte (wie bisher; neue Funktionen eingeschlossen)
-- ---------------------------------------------------------------------------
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
