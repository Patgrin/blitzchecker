// Note nachtragen (Eltern) und Erinnerung an fehlende Noten – gegen die lokale Supabase-Instanz.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { makeFamily, rpc, uuid, db, closeDb } from './helpers.mjs';

after(closeDb);
const b64u = (b) => Buffer.from(b).toString('base64url');
const fakeSub = () => ({ p_kind: 'web', p_endpoint: `https://127.0.0.1:1/push/${uuid()}`, p_p256dh: b64u(randomBytes(65)), p_auth: b64u(randomBytes(16)), p_device: 'Test' });
const outbox = async (user) => (await db().query('select * from lh_private.push_outbox where user_id = $1 order by id', [user])).rows;
const uid = async (c) => (await c.auth.getUser()).data.user.id;
const day = async (n) => (await db().query('select (lh_private.today() + $1::int)::text d', [n])).rows[0].d;
const addExam = async (f, n, title, subject = 'M') => {
  const e = await rpc(f.parent, 'upsert_exam', { p_id: uuid(), p_child: f.childId, p_subject: f.subj[subject], p_kind: 'test', p_title: title,
    p_exam_date: await day(n), p_exam_time: null, p_topics: null, p_lead_days: 3, p_status: 'planned', p_source: 'Test' });
  return e.id;
};

test('Fehlende Noten: Hinweis ab Tag 2, eigene Texte für Kind und Eltern, Verschieben, Ruhe nach dem Eintragen', async () => {
  const f = await makeFamily('note1', { exams: false });
  const parentId = await uid(f.parent);
  await rpc(f.parent, 'push_subscribe', fakeSub());
  await rpc(f.child, 'push_subscribe', fakeSub());
  const missing = async (c) => (await rpc(c, 'missing_grades')).map((m) => m.title);
  const push = async (user) => {
    await db().query('select lh_private.queue_grade_reminders(true)');
    return (await outbox(user)).filter((m) => m.tag === 'grade');
  };
  const clear = () => db().query('delete from lh_private.push_outbox where user_id = any($1)', [[f.childId, parentId]]);
  const move = (id, n) => db().query('update exams set exam_date = lh_private.today() - $2::int where id = $1', [id, n]);

  const e1 = await addExam(f, -1, 'Test Brüche');
  assert.deepEqual(await missing(f.child), [], 'nach einem Tag noch kein Hinweis');
  assert.equal((await push(f.childId)).length, 0);

  await move(e1, 2);
  assert.deepEqual(await missing(f.child), ['Test Brüche']);
  assert.deepEqual(await missing(f.parent), ['Test Brüche']);
  await push(f.childId);
  const c = await push(f.childId), p = await push(parentId);
  assert.equal(c.length, 1, 'höchstens einmal pro Tag');
  assert.equal(c[0].title, '🏆 Schon eine Note bekommen?');
  assert.match(c[0].body, /^Test Brüche \(Mathematik, .+\) – trag deine Note ein/);
  assert.equal(c[0].url, `#/leistung/neu?exam=${e1}`);
  assert.equal(p.length, 1);
  assert.equal(p[0].title, '🏆 Note noch nicht eingetragen');
  assert.match(p[0].body, /^Max: Test Brüche/);

  // Rhythmus: Push an Tag 2, 5, 8 … bis 21; der Hinweis in der App bleibt bis Tag 30
  for (const [n, count, inApp] of [[3, 0, 1], [4, 0, 1], [5, 1, 1], [20, 1, 1], [23, 0, 1], [31, 0, 0]]) {
    await clear();
    await move(e1, n);
    assert.equal((await push(f.childId)).length, count, `Push an Tag ${n}`);
    assert.equal((await missing(f.child)).length, inApp, `Hinweis an Tag ${n}`);
  }
  await move(e1, 5);

  // Kind verschiebt nur die eigene Erinnerung; abschalten dürfen nur Eltern
  await rpc(f.child, 'snooze_grade_reminder', { p_exam: e1 });
  assert.deepEqual(await missing(f.child), []);
  assert.deepEqual(await missing(f.parent), ['Test Brüche']);
  await assert.rejects(rpc(f.child, 'snooze_grade_reminder', { p_exam: e1, p_never: true }), /nur deine Eltern/);
  const other = await makeFamily('note2', { exams: false });
  await assert.rejects(rpc(other.parent, 'snooze_grade_reminder', { p_exam: e1 }));
  assert.deepEqual(await missing(other.parent), []);
  await rpc(f.parent, 'snooze_grade_reminder', { p_exam: e1, p_never: true });
  assert.deepEqual(await missing(f.parent), []);

  // Entwurf zählt nicht, eingereicht schon – auch ohne verknüpften Termin (gehört zum letzten passenden Termin)
  const v1 = await addExam(f, -9, 'Vokabeltest 1', 'E');
  await addExam(f, -4, 'Vokabeltest 2', 'E');
  const a = uuid();
  await rpc(f.child, 'achievement_save', { p_id: a, p_kind: 'test', p_subject: f.subj.E, p_title: 'Vokabeln', p_date: await day(0), p_grade: 2, p_ungraded: false, p_exam: null, p_proof_in_person: true });
  assert.deepEqual(await missing(f.parent), ['Vokabeltest 1', 'Vokabeltest 2']);
  await rpc(f.child, 'achievement_submit', { p_id: a });
  assert.deepEqual(await missing(f.parent), ['Vokabeltest 1']);

  // Erinnerungen ausgeschaltet → Eltern bekommen keine Push-Nachricht
  await clear();
  await move(v1, 5);
  await rpc(f.parent, 'set_notify_prefs', { p_events: null, p_reminders: false, p_hour: null });
  assert.equal((await push(parentId)).length, 0);
  assert.equal((await push(f.childId)).length, 1);
});

test('Note nachtragen: sofort freigegeben, Punkte einmalig, Entwurf übernommen, Rechte', async () => {
  const f = await makeFamily('note3', { exams: false });
  await rpc(f.child, 'push_subscribe', fakeSub());
  const d = await day(-3);
  const balance = async () => (await rpc(f.parent, 'child_overview', { p_child: f.childId })).balance;
  const args = (o = {}) => ({ p_id: uuid(), p_child: f.childId, p_kind: 'schularbeit', p_subject: f.subj.M, p_title: '1. Schularbeit', p_date: d, p_grade: 2,
    p_ungraded: false, p_exam: null, p_points: null, p_reason: null, p_ack_duplicate: false, ...o });
  const add = (a) => rpc(f.parent, 'parent_add_achievement', a);
  const hint = (p) => p.then(() => null, (e) => e.hint);

  const first = args();
  const a = await add(first);
  assert.equal(a.status, 'approved');
  assert.equal(a.points_awarded, 1000);
  assert.equal(await balance(), 1000);
  assert.equal((await outbox(f.childId)).at(-1).title, '🏆 Leistung freigegeben');
  await add(first);
  assert.equal(await balance(), 1000, 'Wiederholung bucht nicht doppelt');
  assert.equal(await hint(add(args())), 'DUPLICATE');
  await add(args({ p_ack_duplicate: true }));
  assert.equal(await balance(), 2000);

  // Note 5 ohne Punkte; unbenotet mit eigener Belohnung
  assert.equal((await add(args({ p_grade: 5, p_title: '2. Schularbeit' }))).points_awarded, 0);
  await assert.rejects(add(args({ p_grade: null, p_ungraded: true })), /Unbenotet/);
  assert.equal((await add(args({ p_kind: 'referat', p_title: 'Vulkane', p_grade: null, p_ungraded: true, p_points: 300, p_reason: 'Toll erzählt' }))).points_awarded, 300);

  // Termin: Entwurf des Kindes wird übernommen, danach kein zweites Ergebnis
  const ex = await addExam(f, -3, 'Diktat', 'D');
  const draft = uuid();
  await rpc(f.child, 'achievement_save', { p_id: draft, p_kind: 'test', p_subject: f.subj.D, p_title: 'Diktat', p_date: d, p_grade: 1, p_ungraded: false, p_exam: ex, p_proof_in_person: true });
  assert.equal((await rpc(f.child, 'missing_grades'))[0].draft_id, draft);
  const onExam = (o = {}) => args({ p_kind: 'test', p_subject: f.subj.D, p_title: 'Diktat', p_grade: 3, p_exam: ex, ...o });
  const r = await add(onExam());
  assert.equal(r.id, draft);
  assert.equal(r.grade, 3);
  assert.deepEqual(await rpc(f.parent, 'missing_grades'), []);
  assert.equal(await hint(add(onExam())), 'EXISTS');

  // Kind und fremde Eltern dürfen nicht
  await assert.rejects(rpc(f.child, 'parent_add_achievement', args({ p_title: 'X' })));
  const other = await makeFamily('note4', { exams: false });
  await assert.rejects(rpc(other.parent, 'parent_add_achievement', args({ p_title: 'X' })));
});
