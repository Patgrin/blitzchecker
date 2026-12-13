// Blitzchecker Plus: Gratis-Umfang, Plus-Funktionen, Verhalten nach Ablauf.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeFamily, setPlus, sessionWithSeconds, approve, overview, rpc, uuid, db, closeDb, client, env } from './helpers.mjs';

after(closeDb);

const rejects = async (p, hint) => {
  try { await p; } catch (e) { if (hint) assert.equal(e.hint, hint, `erwartet ${hint}, erhalten ${e.hint}: ${e.message}`); return e; }
  assert.fail('Fehler erwartet');
};

async function addChild(f, name = 'Mia') {
  const username = `k${name.toLowerCase()}${Date.now() % 1e8}${Math.floor(Math.random() * 1000)}`.slice(0, 24);
  const res = await f.parent.functions.invoke('family-admin', { body: { action: 'create_child', username, display_name: name, password: 'Kind-Passwort-1' } });
  if (res.error) return { error: JSON.parse(await res.error.context.text()) };
  const c = client();
  const si = await c.auth.signInWithPassword({ email: `${username}@kinder.lernheld.invalid`, password: 'Kind-Passwort-1' });
  if (si.error) throw si.error;
  return { id: res.data.user_id, client: c };
}

async function addParent(f) {
  const email = `p2_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
  const res = await f.parent.functions.invoke('family-admin', { body: { action: 'create_parent', email, display_name: 'Papa', password: 'Passwort-123' } });
  if (res.error) return { error: JSON.parse(await res.error.context.text()) };
  const c = client();
  const si = await c.auth.signInWithPassword({ email, password: 'Passwort-123' });
  if (si.error) throw si.error;
  return { id: res.data.user_id, client: c };
}

test('Gratis: ein Kind, Timer, Freigabe, Punkte und Shop funktionieren vollständig', async () => {
  const f = await makeFamily('free1', { plus: false, exams: false });
  const who = await rpc(f.parent, 'whoami');
  assert.equal(who.plus.active, false);
  assert.equal(who.plus.member_active, true);
  const id = await sessionWithSeconds(f, 1200);
  await approve(f, id, 1200);
  assert.equal((await overview(f)).available, 25);
  const rw = (await f.child.from('rewards').select('*').eq('cost_points', 25)).data[0];
  await rpc(f.child, 'reward_redeem', { p_id: uuid(), p_reward: rw.id });
});

test('Gratis: zweites Kind, zweiter Elternteil, Lernplan und Taschengeld nur mit Plus', async () => {
  const f = await makeFamily('free2', { plus: false, exams: false });
  const c2 = await addChild(f);
  assert.match(c2.error.error, /Plus/);
  assert.equal(c2.error.hint, 'PLUS');
  const p2 = await addParent(f);
  assert.match(p2.error.error, /Plus/);
  const { rows } = await db().query('select count(*)::int n from members where family_id=$1', [f.familyId]);
  assert.equal(rows[0].n, 2, 'kein Konto angelegt');

  await rejects(rpc(f.parent, 'upsert_exam', { p_id: null, p_child: f.childId, p_subject: f.subj.M, p_kind: 'test', p_title: 'Test',
    p_exam_date: '2027-03-01', p_exam_time: null, p_topics: null, p_lead_days: null, p_status: 'planned', p_source: null }), 'PLUS');
  await rejects(rpc(f.parent, 'set_payout_settings', { p_enabled: true, p_points_per_euro: 100, p_min: 100, p_step: 100 }), 'PLUS');
  await rpc(f.parent, 'set_payout_settings', { p_enabled: false, p_points_per_euro: 100, p_min: 100, p_step: 100 });
  await rejects(rpc(f.child, 'payout_request', { p_id: uuid(), p_points: 1000 }), 'PLUS');
});

test('Plus schaltet frei; nach Ablauf pausieren nur zusätzliche Konten, nichts geht verloren', async () => {
  const f = await makeFamily('plus1', { plus: false, exams: false });
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  assert.equal((await rpc(f.parent, 'whoami')).plus.active, true);
  const c2 = await addChild(f, 'Ben');
  assert.ok(c2.id, 'zweites Kind mit Plus');
  const p2 = await addParent(f);
  assert.ok(p2.id, 'zweiter Elternteil mit Plus');
  await rpc(f.parent, 'upsert_exam', { p_id: null, p_child: f.childId, p_subject: f.subj.M, p_kind: 'test', p_title: 'Test',
    p_exam_date: '2027-03-01', p_exam_time: null, p_topics: null, p_lead_days: null, p_status: 'planned', p_source: null });
  // Zweites Kind lernt mit Plus
  const s2 = uuid();
  await rpc(c2.client, 'session_start', { p_id: s2, p_event_id: uuid(), p_subject: f.subj.D, p_goal: 'Lesen', p_exam: null, p_task: null });
  await rpc(c2.client, 'session_event', { p_session: s2, p_event_id: uuid(), p_kind: 'stop' });

  // Abo abgelaufen
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() - 1000).toISOString() });
  const who2 = await rpc(c2.client, 'whoami');
  assert.equal(who2.plus.active, false);
  assert.equal(who2.plus.member_active, false);
  await rejects(rpc(c2.client, 'session_start', { p_id: uuid(), p_event_id: uuid(), p_subject: f.subj.D, p_goal: 'x', p_exam: null, p_task: null }), 'PLUS');
  await rejects(rpc(p2.client, 'grant_bonus', { p_id: uuid(), p_child: f.childId, p_points: 10, p_reason: 'Toll' }), 'PLUS');
  // Erstes Kind und erster Elternteil arbeiten weiter
  assert.equal((await rpc(f.child, 'whoami')).plus.member_active, true);
  const id = await sessionWithSeconds(f, 1200);
  await approve(f, id, 1200);
  // Termine bleiben erhalten, nur Ändern braucht Plus
  const { rows } = await db().query('select count(*)::int n from exams where family_id=$1', [f.familyId]);
  assert.equal(rows[0].n, 1);
  // Verlängert → alles wieder aktiv
  await setPlus(f.familyId, { active: true, expiresAt: null });
  assert.equal((await rpc(c2.client, 'whoami')).plus.member_active, true);
});

test('Plus-Status ist nur lesbar, nicht vom Client änderbar', async () => {
  const f = await makeFamily('plus2', { plus: false, exams: false });
  const ins = await f.parent.from('family_plus').insert({ family_id: f.familyId, forever: true });
  assert.ok(ins.error, 'Eltern dürfen Plus nicht selbst setzen');
  const g = await makeFamily('plus3');
  const other = (await f.parent.from('family_plus').select('*').eq('family_id', g.familyId)).data;
  assert.equal(other.length, 0, 'fremde Familie unsichtbar');
});

test('whoami meldet Kündigung, Plus bleibt bis zum Ablauf aktiv', async () => {
  const f = await makeFamily('plus4', { plus: false, exams: false });
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  assert.equal((await rpc(f.parent, 'whoami')).plus.cancelled_at, null);
  await db().query('update family_plus set cancelled_at = now() where family_id = $1', [f.familyId]);
  const p = (await rpc(f.parent, 'whoami')).plus;
  assert.equal(p.active, true);
  assert.ok(p.cancelled_at);
  assert.equal(p.billing_issue_at, null);
  await db().query('update family_plus set cancelled_at = null, billing_issue_at = now() where family_id = $1', [f.familyId]);
  assert.ok((await rpc(f.parent, 'whoami')).plus.billing_issue_at);
});

test('Edge Function billing: ohne Berechtigung kein Abgleich', async () => {
  const e = env();
  const res = await fetch(`${e.API_URL}/functions/v1/billing`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: { app_user_id: uuid() } }) });
  assert.ok([401, 503].includes(res.status), `Status ${res.status}`);
});

// --- Abnahme 12/2026 ---------------------------------------------------------
test('Abo-Verwaltungslink (management_url) ist für Kinder auf keinem Weg lesbar', async () => {
  const f = await makeFamily('mgmt1', { plus: false, exams: false });
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  await db().query(`update family_plus set management_url = 'https://example.com/portal/geheim' where family_id = $1`, [f.familyId]);
  // Eltern sehen den Link
  assert.equal((await rpc(f.parent, 'whoami')).plus.management_url, 'https://example.com/portal/geheim');
  assert.equal((await f.parent.from('family_plus').select('*')).data.length, 1);
  // Kind: weder über whoami noch über die Tabelle noch über andere Abfragen
  const who = await rpc(f.child, 'whoami');
  assert.equal(who.plus.active, true, 'den Plus-Status selbst kennt das Kind weiterhin');
  assert.equal(who.plus.management_url ?? null, null);
  assert.doesNotMatch(JSON.stringify(who), /geheim/);
  assert.deepEqual((await f.child.from('family_plus').select('*')).data ?? [], []);
  assert.deepEqual((await f.child.from('family_plus').select('management_url').eq('family_id', f.familyId)).data ?? [], []);
  assert.doesNotMatch(JSON.stringify(await rpc(f.child, 'child_overview', { p_child: f.childId })), /geheim/);
  assert.doesNotMatch(JSON.stringify((await f.child.from('families').select('*')).data), /geheim/);
});

test('Plus läuft während einer Lerneinheit ab: Begonnenes lässt sich pausieren, stoppen und einreichen – aber nicht fortsetzen oder neu starten', async () => {
  const f = await makeFamily('plus7', { plus: false, exams: false });
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  const c2 = await addChild(f, 'Ben');
  const start = (id) => rpc(c2.client, 'session_start', { p_id: id, p_event_id: uuid(), p_subject: f.subj.D, p_goal: 'Lesen', p_exam: null, p_task: null });
  const ev = (id, kind) => rpc(c2.client, 'session_event', { p_session: id, p_event_id: uuid(), p_kind: kind });
  const upd = (id) => rpc(c2.client, 'session_update', { p_session: id, p_subject: f.subj.D, p_goal: 'Lesen', p_exam: null, p_task: null, p_note: null, p_no_photo: true, p_no_photo_desc: 'Mündlich abgefragt' });
  const s1 = uuid();
  await start(s1);

  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await rpc(c2.client, 'whoami')).plus.member_active, false);
  // laufende Einheit: Pause geht, Weiterlernen nicht, Stoppen und Einreichen gehen
  assert.equal((await ev(s1, 'pause')).status, 'paused');
  await rejects(ev(s1, 'resume'), 'PLUS');
  assert.equal((await ev(s1, 'stop')).status, 'draft');
  await upd(s1);
  assert.equal((await rpc(c2.client, 'session_submit', { p_session: s1 })).status, 'submitted');
  // die Gratis-Grenze bleibt: kein Neustart, kein Bonus-Umweg, keine fremde Einheit
  await rejects(start(uuid()), 'PLUS');
  await rejects(rpc(c2.client, 'payout_request', { p_id: uuid(), p_points: 1000 }));
  const foreign = await sessionWithSeconds(f, 600, { submit: false });
  await rejects(ev(foreign, 'pause'));
  await rejects(rpc(c2.client, 'session_submit', { p_session: foreign }));
  await rejects(rpc(c2.client, 'session_submit', { p_session: uuid() }));
  // Eltern geben frei, die Punkte kommen an
  await rpc(f.parent, 'approve_session', { p_session: s1, p_confirmed_seconds: 1200, p_correction_reason: 'Zeit bestätigt', p_ack_flags: true });
  assert.equal((await rpc(f.parent, 'child_overview', { p_child: c2.id })).balance, 25);

  // Entwurf, der beim Ablauf schon gestoppt war, lässt sich verwerfen; laufende Einheit direkt stoppen
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  const s2 = uuid(), s3 = uuid();
  await start(s2); await ev(s2, 'stop');
  await start(s3);
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await rpc(c2.client, 'session_discard', { p_session: s2 })).status, 'discarded');
  assert.equal((await ev(s3, 'stop')).status, 'draft');
  await rejects(start(uuid()), 'PLUS');
});
