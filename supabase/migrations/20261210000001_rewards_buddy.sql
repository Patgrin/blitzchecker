-- Belohnungs-Shop (Handyzeit, Süßes, Erlebnisse …), Lernserie mit Joker und Lern-Buddy.
-- Belohnungen funktionieren wie Auszahlungen: Kind wünscht sich etwas → Punkte reserviert → Eltern
-- bestätigen „erhalten“ → Punkte werden einmalig abgebucht (zählt nicht gegen das Level).

-- ---------------------------------------------------------------------------
-- Belohnungen
-- ---------------------------------------------------------------------------

create table public.rewards (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null check (length(title) between 1 and 60),
  emoji text not null default '🎁' check (length(emoji) between 1 and 16),
  kind text not null default 'other' check (kind in ('screen', 'treat', 'activity', 'other')),
  minutes int check (minutes between 1 and 600),          -- bei Bildschirmzeit: wie viele Minuten
  cost_points int not null check (cost_points between 1 and 1000000),
  active boolean not null default true,
  sort int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.rewards (family_id);

create table public.reward_redemptions (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  child_id uuid not null references public.child_wallets(child_id) on delete cascade,
  reward_id uuid references public.rewards(id) on delete set null,
  title text not null,           -- Stand zum Zeitpunkt des Wunsches
  emoji text not null,
  minutes int,
  points int not null check (points > 0),
  status text not null check (status in ('requested', 'given', 'rejected', 'withdrawn')),
  note text,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id)
);
create index on public.reward_redemptions (child_id, status);

alter table public.rewards enable row level security;
alter table public.reward_redemptions enable row level security;
create policy rewards_read on public.rewards for select to authenticated using (family_id = lh_private.my_family());
create policy redeem_read on public.reward_redemptions for select to authenticated using (lh_private.can_see_child(family_id, child_id));
revoke insert, update, delete, truncate on public.rewards, public.reward_redemptions from anon, authenticated;
revoke all on public.rewards, public.reward_redemptions from anon;
grant select on public.rewards, public.reward_redemptions to authenticated;

alter table public.ledger drop constraint ledger_kind_check;
alter table public.ledger add constraint ledger_kind_check check (kind in ('time', 'grade', 'bonus', 'correction', 'payout', 'reward'));

-- Vorschläge für den Start (Eltern können alles ändern oder löschen). Handyzeit: 15 min für 20 min Lernen.
create or replace function lh_private.seed_rewards(p_family uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.rewards (family_id, title, emoji, kind, minutes, cost_points, sort)
  select p_family, t.title, t.emoji, t.kind, t.minutes, t.cost, t.sort
  from (values
    ('15 min Handyzeit', '📱', 'screen', 15, 25, 10),
    ('30 min Konsole/PC', '🎮', 'screen', 30, 50, 20),
    ('Etwas Süßes', '🍫', 'treat', null::int, 50, 30),
    ('Eis', '🍦', 'treat', null::int, 100, 40),
    ('Wunschessen', '🍕', 'activity', null::int, 300, 50),
    ('Filmabend', '🎬', 'activity', null::int, 400, 60),
    ('30 min später ins Bett', '🌙', 'activity', null::int, 150, 70)
  ) as t(title, emoji, kind, minutes, cost, sort)
  where not exists (select 1 from public.rewards r where r.family_id = p_family)
$$;

select lh_private.seed_rewards(id) from public.families;

create or replace function public.seed_default_rewards() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid := lh_private.require_parent();
begin
  perform lh_private.seed_rewards(v_family);
  return jsonb_build_object('count', (select count(*) from public.rewards where family_id = v_family));
end $$;

create or replace function public.upsert_reward(p_id uuid, p_title text, p_emoji text, p_kind text, p_minutes int,
                                                p_cost int, p_active boolean, p_sort int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid := lh_private.require_parent(); r public.rewards;
begin
  if coalesce(length(trim(p_title)), 0) < 1 then perform lh_private.fail('Bitte einen Namen angeben.'); end if;
  if p_cost is null or p_cost < 1 then perform lh_private.fail('Die Belohnung muss mindestens 1 Punkt kosten.'); end if;
  if p_kind = 'screen' and (p_minutes is null or p_minutes < 1) then perform lh_private.fail('Bitte die Minuten Bildschirmzeit angeben.'); end if;
  if p_id is not null and exists (select 1 from public.rewards where id = p_id) then
    update public.rewards set title = trim(p_title), emoji = coalesce(nullif(trim(p_emoji), ''), '🎁'), kind = p_kind,
      minutes = case when p_kind = 'screen' then p_minutes end, cost_points = p_cost, active = coalesce(p_active, true),
      sort = coalesce(p_sort, sort), updated_at = now()
    where id = p_id and family_id = v_family returning * into r;
    if r.id is null then perform lh_private.fail('Belohnung nicht gefunden.', 'NOT_FOUND'); end if;
  else
    insert into public.rewards (id, family_id, title, emoji, kind, minutes, cost_points, active, sort)
    values (coalesce(p_id, gen_random_uuid()), v_family, trim(p_title), coalesce(nullif(trim(p_emoji), ''), '🎁'), p_kind,
            case when p_kind = 'screen' then p_minutes end, p_cost, coalesce(p_active, true), coalesce(p_sort, 100))
    returning * into r;
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.delete_reward(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_family uuid := lh_private.require_parent();
begin
  -- Wünsche behalten ihren Titel; die Verknüpfung wird gelöst.
  delete from public.rewards where id = p_id and family_id = v_family;
end $$;

create or replace function public.reward_redeem(p_id uuid, p_reward uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); w public.child_wallets; rw public.rewards; r public.reward_redemptions;
begin
  select * into r from public.reward_redemptions where id = p_id;
  if r.id is not null then
    if r.child_id <> m.user_id then perform lh_private.fail('Kein Zugriff.', 'FORBIDDEN'); end if;
    return to_jsonb(r);
  end if;
  select * into rw from public.rewards where id = p_reward and family_id = m.family_id and active;
  if rw.id is null then perform lh_private.fail('Diese Belohnung gibt es nicht (mehr).', 'NOT_FOUND'); end if;
  select * into w from public.child_wallets where child_id = m.user_id for update;
  if rw.cost_points > w.balance - w.reserved then
    perform lh_private.fail(format('Dafür fehlen dir noch %s Punkte.', rw.cost_points - (w.balance - w.reserved)), 'INSUFFICIENT');
  end if;
  update public.child_wallets set reserved = reserved + rw.cost_points where child_id = m.user_id;
  insert into public.reward_redemptions (id, family_id, child_id, reward_id, title, emoji, minutes, points, status)
  values (p_id, m.family_id, m.user_id, rw.id, rw.title, rw.emoji, rw.minutes, rw.cost_points, 'requested')
  returning * into r;
  perform lh_private.log(m.family_id, m.user_id, 'reward', p_id, 'requested', rw.title);
  return to_jsonb(r);
end $$;

create or replace function public.reward_withdraw(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); r public.reward_redemptions;
begin
  select * into r from public.reward_redemptions where id = p_id for update;
  if r.id is null or r.child_id <> m.user_id then perform lh_private.fail('Wunsch nicht gefunden.', 'NOT_FOUND'); end if;
  if r.status = 'withdrawn' then return to_jsonb(r); end if;
  if r.status <> 'requested' then perform lh_private.fail('Dieser Wunsch ist bereits erledigt.', 'STATE'); end if;
  perform 1 from public.child_wallets where child_id = r.child_id for update;
  update public.child_wallets set reserved = reserved - r.points where child_id = r.child_id;
  update public.reward_redemptions set status = 'withdrawn', decided_at = now(), decided_by = auth.uid() where id = p_id returning * into r;
  perform lh_private.log(r.family_id, r.child_id, 'reward', p_id, 'withdrawn', null);
  return to_jsonb(r);
end $$;

create or replace function public.reward_decide(p_id uuid, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reward_redemptions;
begin
  select * into r from public.reward_redemptions where id = p_id for update;
  if r.id is null then perform lh_private.fail('Wunsch nicht gefunden.', 'NOT_FOUND'); end if;
  perform lh_private.require_parent_of(r.child_id);
  if p_action not in ('given', 'rejected') then perform lh_private.fail('Unbekannte Aktion.'); end if;
  if r.status = p_action then return to_jsonb(r); end if;  -- Doppelklick
  if r.status <> 'requested' then perform lh_private.fail('Dieser Wunsch ist bereits erledigt.', 'STATE'); end if;
  if p_action = 'rejected' and coalesce(length(trim(p_note)), 0) < 3 then perform lh_private.fail('Bitte kurz erklären.', 'REASON_REQUIRED'); end if;
  perform 1 from public.child_wallets where child_id = r.child_id for update;
  update public.child_wallets set reserved = reserved - r.points where child_id = r.child_id;
  if p_action = 'given' then
    perform lh_private.book(r.child_id, 'reward', -r.points, false, 'reward', r.id, r.emoji || ' ' || r.title, null, null);
  end if;
  update public.reward_redemptions set status = p_action, note = nullif(trim(p_note), ''), decided_at = now(), decided_by = auth.uid()
  where id = p_id returning * into r;
  perform lh_private.log(r.family_id, r.child_id, 'reward', p_id, p_action, coalesce(nullif(trim(p_note), ''), r.title));
  return to_jsonb(r);
end $$;

-- Gegenbuchung einer irrtümlich bestätigten Belohnung: wie bei Auszahlungen vollständig zurückgeben.
create or replace function public.reverse_ledger(p_id uuid, p_entry bigint, p_points int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.ledger; v_done int; v_amount int; v_entry bigint;
begin
  select * into l from public.ledger where id = p_entry for update;
  if l.id is null then perform lh_private.fail('Buchung nicht gefunden.', 'NOT_FOUND'); end if;
  perform lh_private.require_parent_of(l.child_id);
  if exists (select 1 from public.ledger where kind = 'correction' and source_type = 'correction' and source_id = p_id) then
    return (select to_jsonb(x) from public.ledger x where source_id = p_id and kind = 'correction');
  end if;
  if l.kind = 'correction' then perform lh_private.fail('Gegenbuchungen können nicht erneut berichtigt werden.'); end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then perform lh_private.fail('Bitte die Berichtigung begründen.', 'REASON_REQUIRED'); end if;
  select coalesce(sum(points), 0) into v_done from public.ledger where reverses = p_entry;
  if l.kind in ('payout', 'reward') then
    v_amount := -l.points - v_done;
    if v_amount <= 0 then perform lh_private.fail('Diese Buchung wurde bereits berichtigt.'); end if;
  else
    v_amount := -coalesce(p_points, l.points);
    if p_points is null or p_points <= 0 or p_points > l.points + v_done then
      perform lh_private.fail('Die Berichtigung darf die ursprüngliche Buchung nicht übersteigen.');
    end if;
  end if;
  v_entry := lh_private.book(l.child_id, 'correction', v_amount, l.affects_level, 'correction', p_id,
                             trim(p_reason), l.rule_id, null, p_entry);
  return (select to_jsonb(x) from public.ledger x where id = v_entry);
end $$;

-- ---------------------------------------------------------------------------
-- Lernserie: Tage mit mindestens 5 Minuten eingereichter/bestätigter Lernzeit. Ein Joker pro Woche
-- (Mo–So) überbrückt einen freien Tag – Lernen soll Spaß machen, nicht Druck.
-- ---------------------------------------------------------------------------

create or replace function lh_private.streak(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_today date := lh_private.today();
  v_days date[]; v_first date; d date; v_run int := 0; v_best int := 0; v_joker_week date; v_today_done boolean;
  v_week_days int; v_week date[];
begin
  select array_agg(day order by day) into v_days from (
    select x.day from public.sessions s, lateral lh_private.session_days(s.id) x
    where s.child_id = p_child and s.status in ('submitted', 'approved', 'query')
      and s.learn_date >= v_today - 731
    group by x.day having sum(x.seconds) >= 300) q;
  v_today_done := v_today = any(coalesce(v_days, '{}'));
  select count(*), coalesce(array_agg(u order by u), '{}') into v_week_days, v_week from unnest(coalesce(v_days, '{}')) u where u >= date_trunc('week', v_today)::date;
  if v_days is null then
    return jsonb_build_object('current', 0, 'best', 0, 'today_done', false, 'joker_used', false, 'week_days', 0, 'week', '[]'::jsonb);
  end if;
  v_first := v_days[1];
  d := v_first;
  while d <= v_today loop
    if d = any(v_days) then
      v_run := v_run + 1; v_best := greatest(v_best, v_run);
    elsif d = v_today then
      null;  -- heute ist noch offen
    elsif v_run > 0 and v_joker_week is distinct from date_trunc('week', d)::date then
      v_joker_week := date_trunc('week', d)::date;  -- Joker: Serie bleibt bestehen
    else
      v_run := 0;
    end if;
    d := d + 1;
  end loop;
  return jsonb_build_object('current', v_run, 'best', v_best, 'today_done', v_today_done,
    'joker_used', v_joker_week = date_trunc('week', v_today)::date and v_run > 0, 'week_days', v_week_days, 'week', to_jsonb(v_week));
end $$;

-- ---------------------------------------------------------------------------
-- Lern-Buddy: Name, Farbe und Ausrüstung. Freischaltungen hängen von Level, Serie und Einheiten ab.
-- ---------------------------------------------------------------------------

alter table public.members add column buddy jsonb not null default '{}'::jsonb;

create or replace function lh_private.buddy_items(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare w public.child_wallets; f public.families; v_level int; v_best int; v_approved int;
begin
  select * into w from public.child_wallets where child_id = p_child;
  select * into f from public.families where id = w.family_id;
  v_level := 1 + greatest(coalesce(w.lifetime_points, 0), 0) / f.level_points;
  v_best := (lh_private.streak(p_child) ->> 'best')::int;
  select count(*) into v_approved from public.sessions where child_id = p_child and status = 'approved';
  return (select jsonb_agg(jsonb_build_object('key', k, 'type', t, 'label', l, 'need', n,
                    'unlocked', case c when 'level' then v_level >= v when 'streak' then v_best >= v when 'sessions' then v_approved >= v else true end)
                  order by o)
    from (values
      (1, 'none', 'acc', 'Ohne', '', 'free', 0),
      (2, 'headband', 'acc', 'Stirnband', '3 Tage Lernserie', 'streak', 3),
      (3, 'glasses', 'acc', 'Schlaue Brille', 'Level 2', 'level', 2),
      (4, 'cap', 'acc', 'Kappe', '5 bestätigte Lerneinheiten', 'sessions', 5),
      (5, 'scarf', 'acc', 'Schal', 'Level 3', 'level', 3),
      (6, 'headphones', 'acc', 'Kopfhörer', '7 Tage Lernserie', 'streak', 7),
      (7, 'cape', 'acc', 'Heldenumhang', 'Level 4', 'level', 4),
      (8, 'crown', 'acc', 'Krone', 'Level 6', 'level', 6),
      (20, 'violet', 'color', 'Lila', '', 'free', 0),
      (21, 'teal', 'color', 'Türkis', '', 'free', 0),
      (22, 'orange', 'color', 'Orange', '', 'free', 0),
      (23, 'pink', 'color', 'Pink', 'Level 2', 'level', 2),
      (24, 'lime', 'color', 'Limette', '14 Tage Lernserie', 'streak', 14),
      (25, 'sky', 'color', 'Himmelblau', 'Level 3', 'level', 3),
      (26, 'gold', 'color', 'Gold', 'Level 5', 'level', 5)
    ) as x(o, k, t, l, n, c, v));
end $$;

create or replace function public.set_buddy(p_name text, p_color text, p_acc text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.members := lh_private.require_child(); v_items jsonb; v_buddy jsonb;
begin
  v_items := lh_private.buddy_items(m.user_id);
  if p_name is not null and (length(trim(p_name)) not between 1 and 20) then perform lh_private.fail('Name: 1–20 Zeichen.'); end if;
  if p_color is not null and not exists (select 1 from jsonb_array_elements(v_items) i where i->>'key' = p_color and i->>'type' = 'color' and (i->>'unlocked')::boolean) then
    perform lh_private.fail('Diese Farbe ist noch nicht freigeschaltet.', 'LOCKED');
  end if;
  if p_acc is not null and not exists (select 1 from jsonb_array_elements(v_items) i where i->>'key' = p_acc and i->>'type' = 'acc' and (i->>'unlocked')::boolean) then
    perform lh_private.fail('Das ist noch nicht freigeschaltet.', 'LOCKED');
  end if;
  v_buddy := m.buddy
    || case when p_name is not null then jsonb_build_object('name', trim(p_name)) else '{}'::jsonb end
    || case when p_color is not null then jsonb_build_object('color', p_color) else '{}'::jsonb end
    || case when p_acc is not null then jsonb_build_object('acc', p_acc) else '{}'::jsonb end;
  update public.members set buddy = v_buddy where user_id = m.user_id;
  return v_buddy;
end $$;

-- child_overview um Serie, Buddy und Belohnungs-Reservierungen ergänzen (bisherige Felder unverändert)
alter function public.child_overview(uuid) rename to child_overview_base;
create or replace function public.child_overview(p_child uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb; v_streak jsonb;
begin
  v := public.child_overview_base(p_child);   -- prüft auch die Berechtigung
  v_streak := lh_private.streak(p_child);
  return v
    || jsonb_build_object(
      'streak', v_streak,
      'buddy', (select buddy from public.members where user_id = p_child),
      'buddy_items', lh_private.buddy_items(p_child),
      'reserved_rewards', (select coalesce(sum(points), 0) from public.reward_redemptions where child_id = p_child and status = 'requested'),
      'badges', (v -> 'badges') || jsonb_build_array(
        jsonb_build_object('key', 'streak3', 'title', '3 Tage Lernserie', 'done', (v_streak->>'best')::int >= 3, 'progress', least((v_streak->>'best')::int, 3), 'target', 3),
        jsonb_build_object('key', 'streak7', 'title', '7 Tage Lernserie', 'done', (v_streak->>'best')::int >= 7, 'progress', least((v_streak->>'best')::int, 7), 'target', 7),
        jsonb_build_object('key', 'streak30', 'title', '30 Tage Lernserie', 'done', (v_streak->>'best')::int >= 30, 'progress', least((v_streak->>'best')::int, 30), 'target', 30)));
end $$;

-- Neue Familien bekommen gleich die Vorschläge
create or replace function lh_private.family_rewards_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform lh_private.seed_rewards(new.id);
  return null;
end $$;
create trigger families_seed_rewards after insert on public.families for each row execute function lh_private.family_rewards_trigger();

-- ---------------------------------------------------------------------------
-- Push für Belohnungswünsche (Erweiterung des bestehenden Triggers)
-- ---------------------------------------------------------------------------

create or replace function lh_private.reward_push_trigger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_child text; r public.reward_redemptions;
begin
  begin
    if new.entity_type <> 'reward' then return null; end if;
    select display_name into v_child from public.members where user_id = new.child_id;
    select * into r from public.reward_redemptions where id = new.entity_id;
    if new.action = 'requested' then
      perform lh_private.notify_parents(new.family_id, new.created_by, r.emoji || ' ' || v_child || ' wünscht sich etwas',
        r.title || ' (' || lh_private.fmt_points(r.points) || ' Punkte)', '#/auszahlungen', 'reward');
    elsif new.action = 'given' then
      perform lh_private.notify(new.child_id, '🎉 ' || r.title, 'Viel Spaß! ' || lh_private.fmt_points(r.points) || ' Punkte wurden eingelöst.', '#/shop', 'reward-' || r.id);
    elsif new.action = 'rejected' then
      perform lh_private.notify(new.child_id, r.emoji || ' ' || r.title || ' – noch nicht', coalesce(r.note, '') || ' Deine Punkte sind wieder frei.', '#/shop', 'reward-' || r.id);
    end if;
  exception when others then
    raise warning 'Blitzchecker push enqueue: %', sqlerrm;
  end;
  return null;
end $$;
create trigger review_log_reward_push after insert on public.review_log
  for each row when (new.entity_type = 'reward') execute function lh_private.reward_push_trigger();

-- Rechte
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.admin_register_member(uuid, uuid, text, text, text), public.admin_assert_parent(uuid, uuid),
  public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) from authenticated;
grant execute on function public.admin_register_member(uuid, uuid, text, text, text), public.admin_assert_parent(uuid, uuid),
  public.push_claim(int), public.push_done(bigint[], jsonb, uuid[], uuid[]) to service_role;
-- interne Basisfunktion nicht direkt aufrufbar machen ist unnötig: sie prüft selbst die Berechtigung
revoke execute on all functions in schema lh_private from public, anon, authenticated;
grant execute on function lh_private.my_family(), lh_private.my_role(), lh_private.can_see_child(uuid, uuid), lh_private.today() to authenticated;
