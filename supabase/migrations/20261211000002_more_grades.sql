-- Blitzchecker – Noten 4, 5 und 6 belohnbar machen.
-- Eltern legen fest, bis zu welcher Note es Punkte geben kann (3 bis 6; 6 für Deutschland).
-- Die Notenpunkte haben je Leistungsart jetzt 6 Einträge (Note 1–6); fehlende Einträge zählen als 0.

alter table public.reward_rules add column if not exists max_grade int not null default 3
  check (max_grade between 3 and 6);

-- bestehende Regeln auf 6 Einträge auffüllen (Bedeutung unverändert: fehlend = 0)
update public.reward_rules r set grade_points = (
  select jsonb_object_agg(k, case when jsonb_typeof(v) = 'array' and jsonb_array_length(v) < 6
    then v || (select coalesce(jsonb_agg(0), '[]'::jsonb) from generate_series(1, 6 - jsonb_array_length(v)))
    else v end)
  from jsonb_each(r.grade_points) as e(k, v))
where exists (select 1 from jsonb_each(r.grade_points) e(k, v) where jsonb_typeof(v) = 'array' and jsonb_array_length(v) < 6);

alter table public.achievements drop constraint if exists achievements_grade_check;
alter table public.achievements add constraint achievements_grade_check check (grade between 1 and 6);

-- Neue Regelversion, jetzt mit p_max_grade (ohne Angabe bleibt der bisherige Wert – ältere App-Versionen funktionieren weiter).
drop function if exists public.set_reward_rules(int, int, jsonb);
create or replace function public.set_reward_rules(p_points_per_block int, p_block_minutes int, p_grade_points jsonb, p_max_grade int default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_family uuid := lh_private.require_parent();
  old_r public.reward_rules; new_r public.reward_rules; w record; lg record; lr public.reward_rules;
  k text; v_gp jsonb := '{}'::jsonb; v_arr jsonb; v_max int;
begin
  if p_points_per_block < 1 or p_block_minutes < 1 then perform lh_private.fail('Ungültiger Vergütungssatz.'); end if;
  if p_max_grade is not null and p_max_grade not between 3 and 6 then perform lh_private.fail('Noten bis 3, 4, 5 oder 6 möglich.'); end if;
  foreach k in array array['schularbeit', 'test', 'portfolio', 'referat'] loop
    v_arr := p_grade_points -> k;
    if jsonb_typeof(v_arr) is distinct from 'array' or jsonb_array_length(v_arr) not between 5 and 6
       or exists (select 1 from jsonb_array_elements(v_arr) x where jsonb_typeof(x) <> 'number' or x::text::numeric < 0 or x::text::numeric <> floor(x::text::numeric)) then
      perform lh_private.fail('Notenpunkte unvollständig: ' || k);
    end if;
    if jsonb_array_length(v_arr) = 5 then v_arr := v_arr || '[0]'::jsonb; end if;
    v_gp := v_gp || jsonb_build_object(k, v_arr);
  end loop;
  perform 1 from public.families where id = v_family for update;
  old_r := lh_private.current_rule(v_family);
  v_max := coalesce(p_max_grade, old_r.max_grade, 3);
  insert into public.reward_rules (family_id, version, time_points_per_block, time_block_seconds, grade_points, max_grade, created_by)
  values (v_family, old_r.version + 1, p_points_per_block, p_block_minutes * 60, v_gp, v_max, auth.uid())
  returning * into new_r;

  for w in select * from public.child_wallets where family_id = v_family for update loop
    -- ältere Restzeiten, deren Satz nicht besser ist als der neue, in die laufende Bank übernehmen
    for lg in select * from public.time_bank_legacy where child_id = w.child_id loop
      select * into lr from public.reward_rules where id = lg.rule_id;
      if new_r.time_points_per_block::bigint * lr.time_block_seconds >= lr.time_points_per_block::bigint * new_r.time_block_seconds then
        update public.child_wallets set bank_seconds = bank_seconds + lg.seconds where child_id = w.child_id;
        delete from public.time_bank_legacy where id = lg.id;
      end if;
    end loop;
    select * into lr from public.reward_rules where id = w.bank_rule_id;
    if new_r.time_points_per_block::bigint * lr.time_block_seconds >= lr.time_points_per_block::bigint * new_r.time_block_seconds then
      update public.child_wallets set bank_rule_id = new_r.id where child_id = w.child_id;
    else
      if w.bank_seconds > 0 then
        insert into public.time_bank_legacy (child_id, family_id, rule_id, seconds) values (w.child_id, v_family, lr.id, w.bank_seconds);
      end if;
      update public.child_wallets set bank_seconds = 0, bank_rule_id = new_r.id where child_id = w.child_id;
    end if;
    -- volle Blöcke nach Übernahme sofort gutschreiben
    if (select bank_seconds from public.child_wallets where child_id = w.child_id) >= new_r.time_block_seconds then
      perform lh_private.credit_time(w.child_id, 0, null, 'Restzeit nach Regeländerung');
    end if;
  end loop;
  return to_jsonb(new_r);
end $$;

-- Leistung speichern: Noten 1–6 (Punkte gibt es nach der Tabelle; Noten ohne Eintrag zählen 0)
create or replace function public.achievement_save(
  p_id uuid, p_kind text, p_subject uuid, p_title text, p_date date, p_grade int, p_ungraded boolean,
  p_exam uuid, p_proof_in_person boolean
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); a public.achievements; r public.reward_rules;
begin
  if p_exam is not null and not exists (select 1 from public.exams where id = p_exam and child_id = m.user_id) then
    perform lh_private.fail('Termin nicht gefunden.');
  end if;
  if not exists (select 1 from public.subjects where id = p_subject and family_id = m.family_id) then perform lh_private.fail('Fach nicht gefunden.'); end if;
  if coalesce(p_ungraded, false) and p_kind not in ('portfolio', 'referat') then
    perform lh_private.fail('„Unbenotet“ gibt es nur für Portfolio und Referat.');
  end if;
  if not coalesce(p_ungraded, false) and (p_grade is null or p_grade not between 1 and 6) then
    perform lh_private.fail('Bitte eine Note von 1 bis 6 wählen.');
  end if;
  if p_date > lh_private.today() then perform lh_private.fail('Das Datum liegt in der Zukunft.'); end if;
  r := lh_private.current_rule(m.family_id);
  select * into a from public.achievements where id = p_id for update;
  begin
    if a.id is null then
      insert into public.achievements (id, family_id, child_id, kind, subject_id, title, achieved_on, grade, ungraded, exam_id,
                                       proof_in_person, status, rule_id, proposed_points)
      values (p_id, m.family_id, m.user_id, p_kind, p_subject, trim(p_title), p_date,
              case when coalesce(p_ungraded, false) then null else p_grade end, coalesce(p_ungraded, false), p_exam,
              coalesce(p_proof_in_person, false), 'draft', r.id,
              lh_private.grade_points(r, p_kind, case when coalesce(p_ungraded, false) then null else p_grade end))
      returning * into a;
    else
      if a.child_id <> m.user_id then perform lh_private.fail('Kein Zugriff.', 'FORBIDDEN'); end if;
      if a.status not in ('draft', 'query') then perform lh_private.fail('Diese Leistung kann nicht mehr geändert werden.', 'LOCKED'); end if;
      update public.achievements set kind = p_kind, subject_id = p_subject, title = trim(p_title), achieved_on = p_date,
        grade = case when coalesce(p_ungraded, false) then null else p_grade end, ungraded = coalesce(p_ungraded, false),
        exam_id = p_exam, proof_in_person = coalesce(p_proof_in_person, false), rule_id = r.id,
        proposed_points = lh_private.grade_points(r, p_kind, case when coalesce(p_ungraded, false) then null else p_grade end)
      where id = p_id returning * into a;
    end if;
  exception when unique_violation then
    perform lh_private.fail('Für diesen Prüfungstermin wurde bereits ein Ergebnis eingereicht.', 'DUPLICATE');
  end;
  return to_jsonb(a);
end $$;

revoke execute on function public.set_reward_rules(int, int, jsonb, int) from public, anon;
grant execute on function public.set_reward_rules(int, int, jsonb, int) to authenticated;
