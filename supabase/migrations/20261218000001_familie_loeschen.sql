-- Löschanfragen (Art. 17 DSGVO): eine ganze Familie samt allen Konten endgültig löschen.
-- Nur für die Service-Rolle, aufgerufen von tools/familie-loeschen.mjs. Dateien im Bucket „proofs“ und der Kunde bei
-- RevenueCat liegen außerhalb der Datenbank und werden dort gelöscht.

-- Übersicht vor dem Löschen; die Familie wird über die E-Mail-Adresse eines Elternkontos gefunden.
create or replace function public.admin_family_info(p_email text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'family_id', f.id, 'name', f.name, 'created_at', f.created_at,
    'parents', (select count(*) from public.members x where x.family_id = f.id and x.role = 'parent'),
    'children', (select count(*) from public.members x where x.family_id = f.id and x.role = 'child'),
    'sessions', (select count(*) from public.sessions x where x.family_id = f.id),
    'achievements', (select count(*) from public.achievements x where x.family_id = f.id),
    'photos', (select count(*) from public.photos x where x.family_id = f.id))
  from auth.users u
  join public.members m on m.user_id = u.id and m.role = 'parent'
  join public.families f on f.id = m.family_id
  where lower(u.email) = lower(trim(p_email))
$$;

create or replace function public.admin_delete_family(p_family uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_users uuid[]; v_plus public.family_plus; v_n int;
begin
  perform 1 from public.families where id = p_family for update;
  if not found then perform lh_private.fail('Familie nicht gefunden.', 'NOT_FOUND'); end if;

  -- Ein laufendes Abo würde nach dem Löschen weiter abgebucht: erst bei Paddle kündigen.
  select * into v_plus from public.family_plus where family_id = p_family for update;
  if v_plus.active and not v_plus.forever and v_plus.cancelled_at is null
     and (v_plus.expires_at is null or v_plus.expires_at > now()) then
    perform lh_private.fail('Das Plus-Abo läuft noch. Bitte zuerst kündigen.', 'PLUS_ACTIVE');
  end if;

  select array_agg(user_id) into v_users from public.members where family_id = p_family;

  -- Reihenfolge wegen der Fremdschlüssel ohne „on delete cascade“
  delete from public.review_log          where family_id = p_family;
  delete from public.session_corrections where family_id = p_family;
  delete from public.time_credits        where family_id = p_family;
  delete from public.photos              where family_id = p_family;
  delete from public.ledger              where family_id = p_family;
  delete from public.payout_requests     where family_id = p_family;
  delete from public.reward_redemptions  where family_id = p_family;
  delete from public.sessions            where family_id = p_family;
  delete from public.achievements        where family_id = p_family;
  delete from public.exam_tasks          where family_id = p_family;
  delete from public.exams               where family_id = p_family;
  delete from public.time_bank_legacy    where family_id = p_family;
  delete from public.savings_goals       where family_id = p_family;
  delete from public.child_wallets       where family_id = p_family;
  delete from public.families            where id = p_family;
  delete from auth.users where id = any(v_users);
  get diagnostics v_n = row_count;
  return jsonb_build_object('family_id', p_family, 'accounts', v_n);
end $$;

revoke execute on function public.admin_family_info(text), public.admin_delete_family(uuid) from public, anon, authenticated;
grant execute on function public.admin_family_info(text), public.admin_delete_family(uuid) to service_role;
