-- Neue Familien starten ohne vorgegebene Prüfungstermine.
-- Bisher hat admin_register_member beim ersten Kinderkonto die zehn Untis-Termine der
-- Gründerfamilie übernommen. Das passt für fremde Familien nicht. Bereits übernommene
-- Termine bleiben unverändert (nur der automatische Aufruf entfällt).
-- lh_private.seed_initial_exams bleibt bestehen: Die Server-Tests nutzen sie als Beispieldaten.

create or replace function public.admin_register_member(p_parent uuid, p_user uuid, p_role text, p_display_name text, p_username text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid;
begin
  select family_id into v_family from public.members where user_id = p_parent and role = 'parent';
  if v_family is null then perform lh_private.fail('Nur für Eltern erlaubt.', 'FORBIDDEN'); end if;
  insert into public.members (user_id, family_id, role, display_name, username)
  values (p_user, v_family, p_role, trim(p_display_name), case when p_role = 'child' then p_username end);
  if p_role = 'child' then
    insert into public.child_wallets (child_id, family_id, bank_rule_id)
    values (p_user, v_family, (lh_private.current_rule(v_family)).id);
  end if;
  return jsonb_build_object('user_id', p_user, 'family_id', v_family);
end $$;

comment on function lh_private.seed_initial_exams(uuid) is
  'Nur Testdaten: zehn Beispieltermine. Wird nicht mehr automatisch aufgerufen.';
