-- Eltern löschen einzelne Nachweisfotos endgültig: Die Datei entfernt die App aus dem Speicher (Richtlinie proofs_delete
-- erlaubt das nur Eltern der eigenen Familie), diese Funktion entfernt den Eintrag. Punkte, Freigaben und Buchungen bleiben
-- unverändert. Kinder entfernen Fotos wie bisher nur vor dem Einreichen über remove_photo.
create or replace function public.delete_photo(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.photos;
begin
  select * into p from public.photos where id = p_id for update;
  if p.id is null then perform lh_private.fail('Foto nicht gefunden.', 'NOT_FOUND'); end if;
  if lh_private.my_role() is distinct from 'parent' or p.family_id is distinct from lh_private.my_family() then
    perform lh_private.fail('Nur Eltern der Familie können Fotos löschen.', 'FORBIDDEN');
  end if;
  delete from public.photos where id = p_id;
  perform lh_private.log(p.family_id, p.child_id, case when p.session_id is not null then 'session' else 'achievement' end,
                         coalesce(p.session_id, p.achievement_id), 'photo_deleted', null);
  return jsonb_build_object('id', p.id, 'path', p.path);
end $$;

-- Rechte (wie in den Migrationen davor)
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
