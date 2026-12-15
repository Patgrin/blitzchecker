-- Die Edge Function „billing“ liest und schreibt direkt in Tabellen (Service-Rolle). In Produktion bekommen neue Tabellen
-- keine automatischen Rechte für service_role (lokal schon) – daher hier ausdrücklich und nur das Nötige vergeben.
grant select on public.families, public.members to service_role;
grant select, insert, update on public.family_plus to service_role;
