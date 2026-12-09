// Belohnungs-Shop, Lernserie mit Joker, Lern-Buddy – gegen die lokale Supabase-Instanz.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeFamily, sessionWithSeconds, approve, overview, rpc, uuid, db, closeDb } from './helpers.mjs';

after(closeDb);
const rejects = async (p, hint) => {
  try { await p; } catch (e) { if (hint) assert.equal(e.hint, hint, `erwartet ${hint}, erhalten ${e.hint}: ${e.message}`); return e; }
  assert.fail('Fehler erwartet');
};

test('Shop: Vorschläge, Einlösen mit Reservierung, Erhalten bucht einmalig ab, Level bleibt', async () => {
  const f = await makeFamily('shop1');
  const rewards = (await f.parent.from('rewards').select('*').order('sort')).data;
  assert.ok(rewards.length >= 5, 'neue Familie hat Vorschläge');
  const phone = rewards.find((r) => r.kind === 'screen' && r.minutes === 15);
  assert.equal(phone.cost_points, 25, '15 min Handyzeit = 25 Punkte = 20 min Lernen');
  // Kind kann den Shop sehen, aber nicht ändern
  assert.equal((await f.child.from('rewards').select('*')).data.length, rewards.length);
  await rejects(rpc(f.child, 'upsert_reward', { p_id: null, p_title: 'Hack', p_emoji: '💣', p_kind: 'other', p_minutes: null, p_cost: 1, p_active: true, p_sort: 1 }), 'FORBIDDEN');

  // zu wenig Punkte
  await rejects(rpc(f.child, 'reward_redeem', { p_id: uuid(), p_reward: phone.id }), 'INSUFFICIENT');
  const s = await sessionWithSeconds(f, 2400);   // 40 min = 50 Punkte
  await approve(f, s, 2400);
  let o = await overview(f);
  assert.equal(o.available, 50);

  const w1 = uuid();
  await rpc(f.child, 'reward_redeem', { p_id: w1, p_reward: phone.id });
  await rpc(f.child, 'reward_redeem', { p_id: w1, p_reward: phone.id });   // Doppelklick
  o = await overview(f);
  assert.deepEqual([o.balance, o.reserved, o.available, o.reserved_rewards], [50, 25, 25, 25]);
  // Auszahlung kann die reservierten Punkte nicht nutzen
  const w2 = uuid();
  await rpc(f.child, 'reward_redeem', { p_id: w2, p_reward: phone.id });
  await rejects(rpc(f.child, 'reward_redeem', { p_id: uuid(), p_reward: phone.id }), 'INSUFFICIENT');
  // Zurückziehen gibt frei, Ablehnen braucht Begründung und gibt frei
  await rpc(f.child, 'reward_withdraw', { p_id: w2 });
  assert.equal((await overview(f)).available, 25);
  await rpc(f.parent, 'reward_decide', { p_id: w1, p_action: 'given', p_note: null });
  await rpc(f.parent, 'reward_decide', { p_id: w1, p_action: 'given', p_note: null });   // Doppelklick: nur einmal gebucht
  o = await overview(f);
  assert.deepEqual([o.balance, o.reserved, o.lifetime_points], [25, 0, 50], 'abgebucht, Level unverändert');
  const led = (await f.parent.from('ledger').select('*').eq('kind', 'reward')).data;
  assert.equal(led.length, 1);
  assert.equal(led[0].points, -25);
  assert.match(led[0].reason, /15 min Handyzeit/);

  const w3 = uuid();
  await rpc(f.child, 'reward_redeem', { p_id: w3, p_reward: phone.id });
  await rejects(rpc(f.parent, 'reward_decide', { p_id: w3, p_action: 'rejected', p_note: '' }), 'REASON_REQUIRED');
  await rpc(f.parent, 'reward_decide', { p_id: w3, p_action: 'rejected', p_note: 'Heute nicht, am Wochenende gern' });
  await rejects(rpc(f.parent, 'reward_decide', { p_id: w3, p_action: 'given', p_note: null }), 'STATE');
  assert.equal((await overview(f)).available, 25);

  // Gegenbuchung einer irrtümlich bestätigten Belohnung gibt alles zurück
  await rpc(f.parent, 'reverse_ledger', { p_id: uuid(), p_entry: led[0].id, p_points: null, p_reason: 'Versehentlich bestätigt' });
  assert.equal((await overview(f)).balance, 50);

  // Eltern pflegen den Shop; deaktivierte Belohnungen sind nicht einlösbar
  const own = await rpc(f.parent, 'upsert_reward', { p_id: null, p_title: '45 min Tablet', p_emoji: '📱', p_kind: 'screen', p_minutes: 45, p_cost: 40, p_active: false, p_sort: 5 });
  await rejects(rpc(f.child, 'reward_redeem', { p_id: uuid(), p_reward: own.id }), 'NOT_FOUND');
  await rejects(rpc(f.parent, 'upsert_reward', { p_id: null, p_title: 'Handy', p_emoji: '📱', p_kind: 'screen', p_minutes: null, p_cost: 10, p_active: true, p_sort: 1 }));
  // fremde Familie sieht nichts
  const g = await makeFamily('shop1b');
  assert.equal((await g.parent.from('rewards').select('*').eq('id', own.id)).data.length, 0);
  await rejects(rpc(g.child, 'reward_redeem', { p_id: uuid(), p_reward: phone.id }), 'NOT_FOUND');
});

async function learnOn(f, isoDate, seconds = 600) {
  return sessionWithSeconds(f, seconds, { startAt: `${isoDate}T14:00:00Z` });
}
const day = async (offset) => (await db().query(`select (lh_private.today() + $1::int)::text d`, [offset])).rows[0].d;

test('Lernserie: zählt Tage ≥ 5 min, heute bleibt offen, ein Joker pro Woche', async () => {
  const f = await makeFamily('streak1');
  let st = (await overview(f)).streak;
  assert.deepEqual([st.current, st.best, st.today_done], [0, 0, false]);
  // gestern und vorgestern gelernt, heute noch nicht → Serie 2 (heute noch offen)
  await learnOn(f, await day(-2)); await learnOn(f, await day(-1));
  st = (await overview(f)).streak;
  assert.deepEqual([st.current, st.today_done], [2, false]);
  // heute 3 min → zählt nicht (unter 5 min)
  await learnOn(f, await day(0), 180);
  assert.equal((await overview(f)).streak.today_done, false);
  await learnOn(f, await day(0), 300);
  st = (await overview(f)).streak;
  assert.deepEqual([st.current, st.best, st.today_done], [3, 3, true]);

  // Lücke von einem Tag wird per Joker überbrückt, zwei Tage hintereinander nicht
  const g = await makeFamily('streak2');
  // Tage −10, −9, (−8 frei), −7 … −5
  for (const o of [-10, -9, -7, -6, -5]) await learnOn(g, await day(o));
  st = (await overview(g)).streak;
  // −4 … −1 und heute frei → mehr als ein freier Tag in Folge: Serie gebrochen, Bestwert bleibt
  assert.equal(st.current, 0);
  assert.equal(st.best, 5, 'Bestwert: Joker überbrückt den freien Tag −8');
  // abgelehnte oder verworfene Einheiten zählen nicht
  const h = await makeFamily('streak3');
  const s = await learnOn(h, await day(-1));
  await rpc(h.parent, 'review_session', { p_session: s, p_action: 'rejected', p_message: 'Doppelt' });
  assert.equal((await overview(h)).streak.current, 0);
});

test('Buddy: Name, Farbe, Ausrüstung – Gesperrtes ist serverseitig gesperrt', async () => {
  const f = await makeFamily('buddy1');
  let o = await overview(f);
  const items = Object.fromEntries(o.buddy_items.map((i) => [i.key, i]));
  assert.equal(items.violet.unlocked, true);
  assert.equal(items.crown.unlocked, false);
  assert.equal(items.glasses.need, 'Level 2');
  const b = await rpc(f.child, 'set_buddy', { p_name: 'Blitz', p_color: 'teal', p_acc: 'none' });
  assert.deepEqual(b, { name: 'Blitz', color: 'teal', acc: 'none' });
  await rejects(rpc(f.child, 'set_buddy', { p_name: null, p_color: null, p_acc: 'crown' }), 'LOCKED');
  await rejects(rpc(f.child, 'set_buddy', { p_name: null, p_color: 'gold', p_acc: null }), 'LOCKED');
  await rejects(rpc(f.parent, 'set_buddy', { p_name: 'X', p_color: null, p_acc: null }), 'FORBIDDEN');
  // Level 2 durch 1000 Punkte (Bonus zählt fürs Level) → Brille frei
  await rpc(f.parent, 'grant_bonus', { p_id: uuid(), p_child: f.childId, p_points: 1000, p_reason: 'Toll gemacht' });
  o = await overview(f);
  assert.equal(o.level, 2);
  assert.equal(o.buddy_items.find((i) => i.key === 'glasses').unlocked, true);
  const b2 = await rpc(f.child, 'set_buddy', { p_name: null, p_color: 'pink', p_acc: 'glasses' });
  assert.deepEqual(b2, { name: 'Blitz', color: 'pink', acc: 'glasses' });
  assert.deepEqual(o.badges.map((x) => x.key).slice(-3), ['streak3', 'streak7', 'streak30']);
});

test('Taschengeld: abschaltbar, Umrechnung frei wählbar, Kind sieht nur Punkte', async () => {
  const f = await makeFamily('money1');
  await rpc(f.parent, 'grant_bonus', { p_id: uuid(), p_child: f.childId, p_points: 2000, p_reason: 'Startguthaben' });
  // Standard: an, 100 Punkte = 1 €
  const p1 = uuid();
  await rpc(f.child, 'payout_request', { p_id: p1, p_points: 1000 });
  await rpc(f.child, 'payout_withdraw', { p_id: p1 });
  // ausschalten → keine neuen Anfragen; bestehende Anfrage-IDs bleiben idempotent
  let who = await rpc(f.parent, 'set_payout_settings', { p_enabled: false, p_points_per_euro: 200, p_min: 500, p_step: 500 });
  assert.equal(who.family.payout_enabled, false);
  assert.equal(who.family.points_per_euro, 200);
  await rejects(rpc(f.child, 'payout_request', { p_id: uuid(), p_points: 1000 }), 'DISABLED');
  assert.equal((await rpc(f.child, 'payout_request', { p_id: p1, p_points: 1000 })).status, 'withdrawn');
  await rejects(rpc(f.child, 'set_payout_settings', { p_enabled: true, p_points_per_euro: 1, p_min: 1, p_step: 1 }), 'FORBIDDEN');
  // wieder an mit neuer Umrechnung → Push an Eltern rechnet um
  who = await rpc(f.parent, 'set_payout_settings', { p_enabled: true, p_points_per_euro: 200, p_min: 500, p_step: 500 });
  await rpc(f.parent, 'push_subscribe', { p_kind: 'web', p_endpoint: `https://127.0.0.1:1/push/${uuid()}`, p_p256dh: 'x'.repeat(80), p_auth: 'y'.repeat(20), p_device: 'T' });
  await rpc(f.child, 'payout_request', { p_id: uuid(), p_points: 500 });
  const parentId = (await f.parent.auth.getUser()).data.user.id;
  const { rows } = await db().query(`select body from lh_private.push_outbox where user_id = $1 order by id desc limit 1`, [parentId]);
  assert.equal(rows[0].body, 'Max möchte 500 Punkte als Taschengeld (2,50 €).');
  await rejects(rpc(f.parent, 'set_payout_settings', { p_enabled: true, p_points_per_euro: 0, p_min: 1, p_step: 1 }));
});
