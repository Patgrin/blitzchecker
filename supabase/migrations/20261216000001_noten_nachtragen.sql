-- Blitzchecker – Note nachtragen (Eltern) und Erinnerung an fehlende Noten (Kind und Eltern).
-- Ab 2 Tagen nach einem Prüfungstermin ohne eingereichte Note erscheint in der App ein Hinweis (bis 30 Tage danach);
-- Push-Nachrichten kommen an Tag 2 und dann alle 3 Tage, längstens 21 Tage nach dem Termin.

alter table public.exams
  add column if not exists grade_snooze_child date,    -- Kind: „Noch nicht zurück“ – bis zu diesem Tag nicht erinnern
  add column if not exists grade_snooze_parent date,   -- Eltern: dito
  add column if not exists no_grade boolean not null default false;  -- Eltern: für diesen Termin kommt keine Note

-- Termine eines Kindes, für die noch keine Note eingereicht ist. Entwürfe und abgelehnte Leistungen zählen nicht als
-- eingetragen. Leistungen ohne verknüpften Termin gehören zum letzten Termin desselben Fachs und Typs davor.
create or replace function lh_private.missing_grades(p_child uuid, p_role text) returns setof public.exams
language sql stable security definer set search_path = public, pg_temp as $$
  select e.* from public.exams e
  where e.child_id = p_child and e.status = 'planned' and not e.no_grade
    and e.exam_date between lh_private.today() - 30 and lh_private.today() - 2
    and coalesce(case when p_role = 'child' then e.grade_snooze_child else e.grade_snooze_parent end, e.exam_date) <= lh_private.today()
    and not exists (
      select 1 from public.achievements a
      where a.child_id = e.child_id and a.status in ('submitted', 'query', 'approved')
        and (a.exam_id = e.id
             or (a.exam_id is null and a.subject_id = e.subject_id and a.kind = e.kind and a.achieved_on >= e.exam_date
                 and not exists (select 1 from public.exams n
                                 where n.child_id = e.child_id and n.subject_id = e.subject_id and n.kind = e.kind and n.status = 'planned'
                                   and n.exam_date > e.exam_date and n.exam_date <= a.achieved_on))))
  order by e.exam_date, e.id
$$;

-- Für die App: Kind sieht die eigenen, Eltern die aller Kinder.
create or replace function public.missing_grades() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'exam_id', e.id, 'child_id', e.child_id, 'subject_id', e.subject_id, 'kind', e.kind, 'title', e.title,
      'exam_date', e.exam_date, 'days_ago', lh_private.today() - e.exam_date,
      'draft_id', (select a.id from public.achievements a where a.exam_id = e.id and a.status = 'draft' limit 1))
      order by e.exam_date, e.id), '[]'::jsonb)
  from public.members me
  join public.members c on c.family_id = me.family_id and c.role = 'child' and (me.role = 'parent' or c.user_id = me.user_id)
  cross join lateral lh_private.missing_grades(c.user_id, me.role) e
  where me.user_id = auth.uid()
$$;

-- „Noch nicht zurück“ (3 Tage Ruhe) bzw. nur für Eltern „Es kommt keine Note“ (p_never).
-- Das Kind verschiebt nur seine eigene Erinnerung, nicht die der Eltern.
create or replace function public.snooze_grade_reminder(p_exam uuid, p_never boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.exams; v_role text := lh_private.my_role();
begin
  select * into e from public.exams where id = p_exam for update;
  if e.id is null then perform lh_private.fail('Termin nicht gefunden.', 'NOT_FOUND'); end if;
  perform lh_private.require_child_or_parent(e.child_id);
  if v_role = 'parent' then
    update public.exams set no_grade = coalesce(p_never, false), grade_snooze_parent = lh_private.today() + 3,
      grade_snooze_child = lh_private.today() + 3 where id = p_exam;
  else
    if coalesce(p_never, false) then perform lh_private.fail('Das können nur deine Eltern einstellen.', 'FORBIDDEN'); end if;
    update public.exams set grade_snooze_child = lh_private.today() + 3 where id = p_exam;
  end if;
end $$;

-- Eltern tragen eine Note nach: sofort freigegeben, Punkte nach aktueller Regel (unbenotet: frei gewählte Punkte).
-- Ein begonnener Entwurf des Kindes zum selben Termin wird übernommen, damit nichts doppelt entsteht.
create or replace function public.parent_add_achievement(
  p_id uuid, p_child uuid, p_kind text, p_subject uuid, p_title text, p_date date, p_grade int, p_ungraded boolean,
  p_exam uuid, p_points int, p_reason text, p_ack_duplicate boolean
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_family uuid := lh_private.require_parent_of(p_child); a public.achievements; r public.reward_rules;
  v_ungraded boolean := coalesce(p_ungraded, false); v_grade int; v_pts int; v_reason text; v_title text := trim(coalesce(p_title, ''));
begin
  -- je Kind nacheinander, damit zwei gleichzeitige Einträge sich gegenseitig sehen
  perform 1 from public.child_wallets where child_id = p_child for update;
  select * into a from public.achievements where id = p_id;
  if a.id is not null then
    if a.child_id <> p_child then perform lh_private.fail('Kein Zugriff.', 'FORBIDDEN'); end if;
    return to_jsonb(a);   -- Wiederholung nach Netzwerkfehler
  end if;
  if p_kind is null or p_kind not in ('schularbeit', 'test', 'portfolio', 'referat') then perform lh_private.fail('Bitte die Art wählen.'); end if;
  if length(v_title) not between 1 and 80 then perform lh_private.fail('Bitte einen Titel eingeben (höchstens 80 Zeichen).'); end if;
  if p_date is null then perform lh_private.fail('Bitte ein Datum wählen.'); end if;
  if p_date > lh_private.today() then perform lh_private.fail('Das Datum liegt in der Zukunft.'); end if;
  if not exists (select 1 from public.subjects where id = p_subject and family_id = v_family) then perform lh_private.fail('Fach nicht gefunden.'); end if;
  if p_exam is not null and not exists (select 1 from public.exams where id = p_exam and child_id = p_child) then perform lh_private.fail('Termin nicht gefunden.'); end if;
  if v_ungraded and p_kind not in ('portfolio', 'referat') then perform lh_private.fail('„Unbenotet“ gibt es nur für Portfolio und Referat.'); end if;
  if not v_ungraded and (p_grade is null or p_grade not between 1 and 6) then perform lh_private.fail('Bitte eine Note von 1 bis 6 wählen.'); end if;

  r := lh_private.current_rule(v_family);
  if v_ungraded then
    if p_points is null or p_points < 0 then perform lh_private.fail('Bitte eine individuelle Belohnung festlegen (0 ist möglich).', 'POINTS_REQUIRED'); end if;
    if coalesce(length(trim(p_reason)), 0) < 3 then perform lh_private.fail('Bitte die Belohnung begründen.', 'REASON_REQUIRED'); end if;
    v_pts := p_points; v_reason := trim(p_reason);
  else
    v_grade := p_grade;
    v_pts := lh_private.grade_points(r, p_kind, v_grade);
    v_reason := initcap(p_kind) || ' ' || v_title || ': Note ' || v_grade;
  end if;

  if p_exam is not null then
    select * into a from public.achievements where exam_id = p_exam and status <> 'rejected' for update;
    if a.status = 'approved' then perform lh_private.fail('Für diesen Termin ist bereits eine Note eingetragen.', 'EXISTS'); end if;
    if a.status = 'submitted' then perform lh_private.fail('Euer Kind hat die Note für diesen Termin schon eingereicht. Bitte unter „Prüfen“ freigeben.', 'EXISTS'); end if;
  end if;
  if not coalesce(p_ack_duplicate, false) and exists (
    select 1 from public.achievements d
    where d.child_id = p_child and d.subject_id = p_subject and d.kind = p_kind and d.status in ('submitted', 'approved')
      and abs(d.achieved_on - p_date) <= 14
      and (p_exam is null or d.exam_id is null)   -- zwei verschiedene Termine sind nie doppelt
      and (lower(trim(d.title)) = lower(v_title) or d.grade is not distinct from v_grade)) then
    perform lh_private.fail('Eine sehr ähnliche Leistung ist schon eingetragen oder wartet unter „Prüfen“. Bitte prüfen und ausdrücklich bestätigen.', 'DUPLICATE');
  end if;

  if a.id is not null then
    update public.achievements set kind = p_kind, subject_id = p_subject, title = v_title, achieved_on = p_date, grade = v_grade,
      ungraded = v_ungraded, rule_id = r.id, proposed_points = case when v_ungraded then null else v_pts end
    where id = a.id;
  else
    insert into public.achievements (id, family_id, child_id, kind, subject_id, title, achieved_on, grade, ungraded, exam_id,
                                     proof_in_person, status, rule_id, proposed_points)
    values (p_id, v_family, p_child, p_kind, p_subject, v_title, p_date, v_grade, v_ungraded, p_exam,
            true, 'draft', r.id, case when v_ungraded then null else v_pts end)
    returning * into a;
  end if;
  if v_pts > 0 then
    perform lh_private.book(p_child, 'grade', v_pts, true, 'achievement', a.id, v_reason, r.id, null);
  end if;
  update public.achievements set status = 'approved', points_awarded = v_pts, award_reason = v_reason, proof_seen_note = 'Von den Eltern nachgetragen',
    submitted_at = coalesce(submitted_at, now()), reviewed_at = now(), reviewed_by = auth.uid()
  where id = a.id returning * into a;
  -- „approved“ löst die übliche Nachricht an das Kind aus
  perform lh_private.log(v_family, p_child, 'achievement', a.id, 'approved', 'Nachgetragen: ' || v_reason);
  return to_jsonb(a);
end $$;

-- ---------------------------------------------------------------------------
-- Push-Erinnerungen (Teil des Lernplans, daher wie bisher nur mit Plus)
-- ---------------------------------------------------------------------------
create or replace function lh_private.queue_grade_reminders(p_force boolean default false) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := lh_private.today();
  v_hour int := extract(hour from now() at time zone 'Europe/Vienna')::int;
  m record; v_count int; v_text text; v_exam uuid; v_n int := 0;
begin
  for m in
    select mb.user_id, mb.family_id, mb.role from public.members mb
    where mb.notify_reminders and (p_force or mb.remind_hour = v_hour)
      and lh_private.has_plus(mb.family_id)
      and exists (select 1 from public.push_subscriptions ps where ps.user_id = mb.user_id)
  loop
    select count(*), string_agg(case when m.role = 'parent' then c.display_name || ': ' else '' end
                                || e.title || ' (' || sj.name || ', ' || to_char(e.exam_date, 'DD.MM.') || ')', ', ' order by e.exam_date, e.id),
           (array_agg(e.id order by e.exam_date, e.id))[1]
      into v_count, v_text, v_exam
    from public.members c
    cross join lateral lh_private.missing_grades(c.user_id, m.role) e
    join public.subjects sj on sj.id = e.subject_id
    where c.family_id = m.family_id and c.role = 'child' and (m.role = 'parent' or c.user_id = m.user_id)
      and e.exam_date >= v_today - 21
      and (v_today - greatest(e.exam_date + 2, case when m.role = 'child' then e.grade_snooze_child else e.grade_snooze_parent end)) % 3 = 0;
    if v_count > 0 then
      if m.role = 'child' then
        perform lh_private.notify(m.user_id, '🏆 Schon eine Note bekommen?',
          v_text || ' – trag ' || case when v_count = 1 then 'deine Note' else 'deine Noten' end || ' ein, sobald du sie hast.',
          case when v_count = 1 then '#/leistung/neu?exam=' || v_exam else '#/' end, 'grade', true, 'grade:' || m.user_id || ':' || v_today);
      else
        perform lh_private.notify(m.user_id, case when v_count = 1 then '🏆 Note noch nicht eingetragen' else '🏆 ' || v_count || ' Noten noch nicht eingetragen' end,
          v_text || '. Fragt kurz nach oder tragt die Note selbst nach.', '#/', 'grade', true, 'grade:' || m.user_id || ':' || v_today);
      end if;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

create or replace function lh_private.push_cron() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if extract(minute from now())::int < 5 then
    perform lh_private.queue_reminders();
    perform lh_private.queue_grade_reminders();
  end if;
  if exists (select 1 from lh_private.push_outbox where sent_at is null and attempts < 5 and created_at > now() - interval '1 day'
               and (claimed_at is null or claimed_at < now() - interval '2 minutes')) then
    perform lh_private.kick_push();
  end if;
end $$;

-- Ausführungsrechte der neuen Funktionen
revoke execute on function public.missing_grades(), public.snooze_grade_reminder(uuid, boolean),
  public.parent_add_achievement(uuid, uuid, text, uuid, text, date, int, boolean, uuid, int, text, boolean) from public, anon;
grant execute on function public.missing_grades(), public.snooze_grade_reminder(uuid, boolean),
  public.parent_add_achievement(uuid, uuid, text, uuid, text, date, int, boolean, uuid, int, text, boolean) to authenticated;
revoke execute on function lh_private.missing_grades(uuid, text), lh_private.queue_grade_reminders(boolean), lh_private.push_cron() from public, anon, authenticated;
