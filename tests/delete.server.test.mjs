// Familie endgültig löschen (tools/familie-loeschen.mjs) – gegen die lokale Supabase-Instanz, RevenueCat nachgestellt.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { makeFamily, setPlus, sessionWithSeconds, approve, rpc, uuid, db, closeDb, client, env } from './helpers.mjs';
import { deleteFamily, deleteRest, familyInfo, listFiles } from '../tools/familie-loeschen.mjs';

after(closeDb);
const admin = () => createClient(env().API_URL, env().SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const fakeRc = (status = 200) => { const calls = []; return { calls, fetcher: async (url, o) => { calls.push([o.method, url]); return { ok: status < 300, status }; } }; };
const email = async (f) => (await f.parent.auth.getUser()).data.user.email;

/** Zählt Zeilen, die in irgendeiner Tabelle (auch künftigen) noch auf die IDs zeigen */
async function traces(ids) {
  const cols = (await db().query(`select c.table_schema s, c.table_name t, c.column_name c from information_schema.columns c
    join information_schema.tables x using (table_schema, table_name)
    where c.table_schema in ('public', 'lh_private', 'auth') and x.table_type = 'BASE TABLE' and c.data_type = 'uuid'`)).rows;
  const found = {};
  for (const { s, t, c } of cols) {
    const n = (await db().query(`select count(*)::int n from "${s}"."${t}" where "${c}" = any($1)`, [ids])).rows[0].n;
    if (n) found[`${s}.${t}.${c}`] = n;
  }
  return found;
}

async function fullFamily(tag) {
  const f = await makeFamily(tag);
  const parentId = (await f.parent.auth.getUser()).data.user.id;
  const s = await sessionWithSeconds(f, 2400);
  await approve(f, s, 2400);
  const open = await sessionWithSeconds(f, 600, { submit: false });
  const path = `${f.familyId}/${f.childId}/${uuid()}.png`;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const up = await f.child.storage.from('proofs').upload(path, png, { contentType: 'image/png' });
  assert.equal(up.error, null);
  await db().query(`insert into photos (id, family_id, child_id, session_id, path, sha256, mime, size_bytes, uploaded_by) values ($1,$2,$3,$4,$5,$6,'image/png',$7,$3)`,
    [uuid(), f.familyId, f.childId, open, path, createHash('sha256').update(png).digest('hex'), png.length]);
  await db().query(`insert into session_corrections (session_id, family_id, child_id, old_seconds, new_seconds, reason, created_by) values ($1,$2,$3,1,2,'Test',$4)`, [s, f.familyId, f.childId, parentId]);
  const rw = (await f.child.from('rewards').select('*').eq('cost_points', 25)).data[0];
  await rpc(f.child, 'reward_redeem', { p_id: uuid(), p_reward: rw.id });
  const b64u = (n) => randomBytes(n).toString('base64url');
  await rpc(f.child, 'push_subscribe', { p_kind: 'web', p_endpoint: `https://127.0.0.1:1/push/${uuid()}`, p_p256dh: b64u(65), p_auth: b64u(16), p_device: 'Test' });
  return { ...f, parentId, path, ids: [f.familyId, f.childId, parentId] };
}

test('Löscht Datenbank, Konten, Dateien und RevenueCat-Kunden; andere Familien bleiben unverändert', async () => {
  const [a, b] = [await fullFamily('del1'), await fullFamily('del2')];
  // Parallel laufende Tests stellen Erinnerungen für alle Familien in den Postausgang: beim Vergleich auslassen
  const stable = async (ids) => { const t = await traces(ids); delete t['lh_private.push_outbox.user_id']; return t; };
  const before = await stable(b.ids);
  assert.ok(Object.keys(await traces(a.ids)).length > 15, 'Testfamilie hat Daten in vielen Tabellen');
  const info = await familyInfo(admin(), (await email(a)).toUpperCase());
  assert.equal(info.family_id, a.familyId);
  assert.equal(info.photos, 1);
  const mail = await email(a), rc = fakeRc();
  const r = await deleteFamily({ admin: admin(), familyId: a.familyId, rcKey: 'test', fetcher: rc.fetcher });
  assert.deepEqual(r, { accounts: 2, files: 1, revenuecat: 'gelöscht' });
  assert.deepEqual(rc.calls, [['DELETE', `https://api.revenuecat.com/v1/subscribers/${a.familyId}`]]);
  assert.deepEqual(await traces(a.ids), {});
  assert.ok((await admin().storage.from('proofs').download(a.path)).error, 'Datei ist weg');
  assert.ok((await client().auth.signInWithPassword({ email: mail, password: 'Passwort-123' })).error, 'Anmeldung nicht mehr möglich');
  assert.deepEqual(await stable(b.ids), before);
  assert.equal((await listFiles(admin(), b.familyId)).length, 1);
});

test('Laufendes Abo sperrt das Löschen, gekündigtes nicht', async () => {
  const f = await makeFamily('del3', { exams: false });
  const rc = fakeRc(404), go = () => deleteFamily({ admin: admin(), familyId: f.familyId, rcKey: 'test', fetcher: rc.fetcher });
  await setPlus(f.familyId, { active: true, expiresAt: new Date(Date.now() + 864e5) });
  await assert.rejects(go(), /zuerst kündigen/);
  assert.equal(rc.calls.length, 0);
  assert.ok((await traces([f.familyId]))['public.families.id']);
  await db().query('update family_plus set cancelled_at = now() where family_id = $1', [f.familyId]);
  assert.equal((await go()).revenuecat, 'nicht vorhanden');
});

test('Abbruch bei RevenueCat lässt sich nachholen; Rest nie bei bestehender Familie', async () => {
  const f = await fullFamily('del4');
  const base = { admin: admin(), familyId: f.familyId, rcKey: 'test' };
  await assert.rejects(deleteRest({ ...base, fetcher: fakeRc().fetcher }), /besteht noch/);
  await assert.rejects(deleteFamily({ ...base, rcKey: '' }), /RC_SECRET_API_KEY/);
  assert.equal((await listFiles(admin(), f.familyId)).length, 1);
  await assert.rejects(deleteFamily({ ...base, fetcher: fakeRc(500).fetcher }), /500/);
  assert.deepEqual(await deleteRest({ ...base, fetcher: fakeRc().fetcher }), { files: 0, revenuecat: 'gelöscht' });
  assert.deepEqual(await traces(f.ids), {});
});

test('Auflisten über mehrere Seiten; Eltern, Kinder und Fremde dürfen nicht löschen', async () => {
  const f = await makeFamily('del5', { exams: false });
  for (let i = 0; i < 5; i++) assert.equal((await f.child.storage.from('proofs').upload(`${f.familyId}/${f.childId}/${uuid()}.png`, Buffer.from('x'), { contentType: 'image/png' })).error, null);
  assert.equal(new Set(await listFiles(admin(), f.familyId, 2)).size, 5);
  for (const c of [f.parent, f.child, client()]) {
    await assert.rejects(rpc(c, 'admin_delete_family', { p_family: f.familyId }), /permission denied/);
    await assert.rejects(rpc(c, 'admin_family_info', { p_email: 'a@example.com' }), /permission denied/);
  }
  await deleteFamily({ admin: admin(), familyId: f.familyId, rcKey: 'test', fetcher: fakeRc().fetcher });
  assert.deepEqual(await listFiles(admin(), f.familyId), []);
});
