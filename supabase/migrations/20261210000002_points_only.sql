-- Taschengeld wählbar; die App zeigt überall Punkte. Nur beim Auszahlen rechnen Eltern Punkte in Euro um
-- (Umrechnung frei wählbar, Standard 100 Punkte = 1 €). Sparziele sind jetzt Punkteziele.

alter table public.families
  add column payout_enabled boolean not null default true,
  add column points_per_euro int not null default 100 check (points_per_euro between 1 and 100000);

drop function if exists lh_private.fmt_euro(int);
create or replace function lh_private.fmt_euro(p int, p_per_euro int default 100) returns text
language sql immutable as $$ select replace(to_char(p::numeric / greatest(p_per_euro, 1), 'FM999999990.00'), '.', ',') || ' €' $$;

create or replace function public.set_payout_settings(p_enabled boolean, p_points_per_euro int, p_min int, p_step int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid := lh_private.require_parent();
begin
  if p_points_per_euro is null or p_points_per_euro < 1 then perform lh_private.fail('Bitte eine gültige Umrechnung angeben.'); end if;
  if p_min is null or p_min < 1 or p_step is null or p_step < 1 then perform lh_private.fail('Mindestbetrag und Schritte müssen mindestens 1 Punkt sein.'); end if;
  update public.families set payout_enabled = coalesce(p_enabled, true), points_per_euro = p_points_per_euro,
    payout_min = p_min, payout_step = p_step where id = v_family;
  return public.whoami();
end $$;

-- Taschengeld nur, wenn die Familie es eingeschaltet hat
alter function public.payout_request(uuid, int) rename to payout_request_base;
create or replace function public.payout_request(p_id uuid, p_points int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.members m join public.families f on f.id = m.family_id
             where m.user_id = auth.uid() and not f.payout_enabled)
     and not exists (select 1 from public.payout_requests where id = p_id) then
    perform lh_private.fail('Taschengeld-Auszahlungen sind in deiner Familie ausgeschaltet. Löse deine Punkte im Shop ein!', 'DISABLED');
  end if;
  return public.payout_request_base(p_id, p_points);
end $$;

create or replace function lh_private.log_push_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_child text; v_subject text; s public.sessions; a public.achievements; r public.payout_requests; v_ppe int;
begin
  begin
    select display_name into v_child from public.members where user_id = new.child_id;
    select points_per_euro into v_ppe from public.families where id = new.family_id;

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
        perform lh_private.notify_parents(new.family_id, new.created_by, '💶 Taschengeld-Wunsch',
          v_child || ' möchte ' || lh_private.fmt_points(r.points) || ' Punkte als Taschengeld (' || lh_private.fmt_euro(r.points, v_ppe) || ').', '#/auszahlungen', 'payout');
      elsif new.action = 'paid' then
        perform lh_private.notify(new.child_id, '💶 Taschengeld ausgezahlt', lh_private.fmt_points(r.points) || ' Punkte wurden dir als Taschengeld ausgezahlt.', '#/konto', 'payout-' || r.id);
      elsif new.action = 'rejected' then
        perform lh_private.notify(new.child_id, '💶 Taschengeld noch nicht ausgezahlt',
          coalesce(nullif(trim(new.message), ''), 'Deine Punkte sind wieder frei verfügbar.'), '#/konto', 'payout-' || r.id);
      end if;
    end if;
  exception when others then
    raise warning 'Blitzchecker push enqueue: %', sqlerrm;
  end;
  return null;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.admin_register_member(uuid, uuid, text, text, text), public.admin_assert_parent(uuid, uuid),
  public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) from authenticated;
revoke execute on function public.payout_request_base(uuid, int), public.child_overview_base(uuid) from authenticated;
revoke execute on all functions in schema lh_private from public, anon, authenticated;
grant execute on function lh_private.my_family(), lh_private.my_role(), lh_private.can_see_child(uuid, uuid), lh_private.today() to authenticated;
