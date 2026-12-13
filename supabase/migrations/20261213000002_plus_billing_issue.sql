-- Plus: fehlgeschlagene Zahlung anzeigen. billing_issue_at = Zeitpunkt laut RevenueCat, null = alles bezahlt.
-- expires_at ist dann bereits das Ende der Schonfrist (14 Tage, siehe functions/billing/status.js).
-- Vor der neuen Version der Edge Function „billing“ einspielen (sie schreibt diese Spalte).
alter table public.family_plus add column billing_issue_at timestamptz;

create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('member', to_jsonb(m), 'family', to_jsonb(f), 'server_now', now(),
    'plus', jsonb_build_object(
      'active', lh_private.has_plus(f.id),
      'forever', coalesce(p.forever, false),
      'expires_at', p.expires_at,
      'cancelled_at', p.cancelled_at,
      'billing_issue_at', p.billing_issue_at,
      'management_url', p.management_url,
      'environment', p.environment,
      'member_active', lh_private.has_plus(f.id) or lh_private.member_in_free_plan(m.user_id)))
  from public.members m join public.families f on f.id = m.family_id
  left join public.family_plus p on p.family_id = f.id
  where m.user_id = auth.uid()
$$;
