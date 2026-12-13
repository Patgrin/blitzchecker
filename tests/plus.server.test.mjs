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
