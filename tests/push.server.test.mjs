// Push-Benachrichtigungen gegen die lokale Supabase-Instanz: Postausgang, Einstellungen, Rechte, Erinnerungen
// und (wenn die Edge Function läuft) der komplette Weg Datenbank → pg_net → push-send → Push-Dienst → Gerät.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createECDH, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { makeFamily, sessionWithSeconds, approve, rpc, uuid, db, closeDb, env } from './helpers.mjs';

after(closeDb);
const b64u = (b) => Buffer.from(b).toString('base64url');
const fakeSub = () => ({ p_kind: 'web', p_endpoint: `https://127.0.0.1:1/push/${uuid()}`, p_p256dh: b64u(randomBytes(65)), p_auth: b64u(randomBytes(16)), p_device: 'Test' });
const outbox = async (user) => (await db().query('select * from lh_private.push_outbox where user_id = $1 order by id', [user])).rows;
const service = () => createClient(env().API_URL, env().SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const uid = async (c) => (await c.auth.getUser()).data.user.id;

test('Push: Ereignisse erzeugen Nachrichten an die richtigen Empfänger – nie an den Auslöser', async () => {
  const f = await makeFamily('push1');
  const parentId = await uid(f.parent);
  // ohne angemeldetes Gerät: nichts im Postausgang
  const s0 = await sessionWithSeconds(f, 600);
  assert.equal((await outbox(parentId)).length, 0);
  await approve(f, s0, 600);

  await rpc(f.parent, 'push_subscribe', fakeSub());
  await rpc(f.child, 'push_subscribe', fakeSub());
  const s1 = await sessionWithSeconds(f, 1500);
  let p = await outbox(parentId);
  assert.equal(p.length, 1);
  assert.match(p[0].title, /Max hat gelernt/);
  assert.match(p[0].body, /25 min – bitte prüfen/);
  assert.equal((await outbox(f.childId)).length, 0, 'Kind hat selbst eingereicht – keine Nachricht an sich selbst');

  await approve(f, s1, 1500);
  let c = await outbox(f.childId);
  assert.equal(c.length, 1);
  assert.equal(c[0].title, '✅ Lernzeit freigegeben');
  assert.match(c[0].body, /^\+25 Punkte/);   // 10 min Rest + 25 min = 35 min → ein 20-min-Block
  assert.equal(c[0].url, '#/verlauf');
  assert.equal((await outbox(parentId)).length, 1, 'Eltern bekommen ihre eigene Freigabe nicht gemeldet');

  // Rückfrage, Bonus, Auszahlung
  const s2 = await sessionWithSeconds(f, 300);
  await rpc(f.parent, 'review_session', { p_session: s2, p_action: 'query', p_message: 'Welche Seite?' });
  await rpc(f.parent, 'grant_bonus', { p_id: uuid(), p_child: f.childId, p_points: 1000, p_reason: 'Toller Einsatz' });
  const pr = uuid();
  await rpc(f.child, 'payout_request', { p_id: pr, p_points: 1000 });
  await rpc(f.parent, 'payout_decide', { p_id: pr, p_action: 'paid', p_note: null });
  c = await outbox(f.childId);
  assert.deepEqual(c.slice(1).map((m) => m.title), ['💬 Rückfrage zu deiner Lerneinheit', '🎁 Bonus: +1.000 Punkte', '💶 Taschengeld ausgezahlt']);
  assert.equal(c[1].body, 'Welche Seite?');
  assert.equal(c[1].url, `#/einheit/${s2}`);
  assert.equal(c[3].body, '1.000 Punkte wurden dir als Taschengeld ausgezahlt.');
  p = await outbox(parentId);
  assert.equal(p.at(-1).title, '💶 Taschengeld-Wunsch');
  assert.equal(p.at(-1).body, 'Max möchte 1.000 Punkte als Taschengeld (10,00 €).');
});

test('Push: Einstellungen, Abmelden, Rechte', async () => {
  const f = await makeFamily('push2');
  const parentId = await uid(f.parent);
  const sub = fakeSub();
  await rpc(f.parent, 'push_subscribe', sub);
  // Ereignisse ausgeschaltet → nichts
  const prefs = await rpc(f.parent, 'set_notify_prefs', { p_events: false, p_reminders: null, p_hour: null });
  assert.equal(prefs.notify_events, false);
  await sessionWithSeconds(f, 600);
  assert.equal((await outbox(parentId)).length, 0);
  await rpc(f.parent, 'set_notify_prefs', { p_events: true, p_reminders: null, p_hour: null });
  // Testnachricht
  await rpc(f.parent, 'push_test');
  assert.equal((await outbox(parentId)).at(-1).tag, 'test');
  // Gerät wechselt den Besitzer (Abmelden/anderes Konto auf demselben Gerät)
  await rpc(f.child, 'push_subscribe', sub);
  assert.equal((await f.parent.from('push_subscriptions').select('*')).data.length, 0);
  assert.equal((await f.child.from('push_subscriptions').select('*')).data.length, 1);
  await rpc(f.child, 'push_unsubscribe', { p_endpoint: sub.p_endpoint });
  assert.equal((await f.child.from('push_subscriptions').select('*')).data.length, 0);
  await assert.rejects(rpc(f.parent, 'push_test'), /kein Gerät/);
  // Clients dürfen den Postausgang nicht abholen und nicht direkt schreiben
  await assert.rejects(rpc(f.parent, 'push_claim', { p_limit: 10 }));
  const ins = await f.parent.from('push_subscriptions').insert({ user_id: parentId, kind: 'web', endpoint: 'https://x.example.com/abcdefghijklmnopqrstuvwxyz', p256dh: 'a', auth: 'b' });
  assert.ok(ins.error);
  await assert.rejects(rpc(f.parent, 'push_subscribe', { ...fakeSub(), p_endpoint: 'http://unsicher.example.com/abcdefghijklmnop' }));
  await assert.rejects(rpc(f.parent, 'set_notify_prefs', { p_events: null, p_reminders: null, p_hour: 23 }));
});

test('Push: Erinnerungen – Prüfung morgen und Aufgaben heute, höchstens einmal pro Tag', async () => {
  const f = await makeFamily('push3');
  await rpc(f.child, 'push_subscribe', fakeSub());
  const { rows: [{ d }] } = await db().query(`select (lh_private.today() + 1)::text d`);
  await rpc(f.parent, 'upsert_exam', { p_id: uuid(), p_child: f.childId, p_subject: f.subj.M, p_kind: 'test', p_title: 'Test Brüche', p_exam_date: d, p_exam_time: null, p_topics: null, p_lead_days: 3, p_status: 'planned', p_source: 'Test' });
  await db().query('select lh_private.queue_reminders(true)');
  await db().query('select lh_private.queue_reminders(true)');
  const r = (await outbox(f.childId)).filter((m) => m.tag === 'reminder');
  assert.equal(r.length, 1, 'nur eine Erinnerung pro Tag');
  assert.match(r[0].body, /📝 Morgen: M Test Brüche/);
  // Erinnerungen ausgeschaltet → keine
  await rpc(f.child, 'set_notify_prefs', { p_events: null, p_reminders: false, p_hour: null });
  await db().query(`delete from lh_private.push_outbox where user_id = $1`, [f.childId]);
  await db().query('select lh_private.queue_reminders(true)');
  assert.equal((await outbox(f.childId)).length, 0);
});

test('Push: push_claim/push_done (Service-Rolle) – Zustellung, Wiederholung, ungültige Geräte', async () => {
  const f = await makeFamily('push4');
  const parentId = await uid(f.parent);
  await rpc(f.parent, 'push_subscribe', fakeSub());
  // Nachricht ohne Anstoß der Edge Function anlegen, damit sie nicht schon vorher abgeholt wird
  const cn = await db().connect();
  try {
    await cn.query('begin');
    await cn.query(`set local lernheld.no_push_kick = 'on'`);
    await cn.query(`insert into lh_private.push_outbox (user_id, title, body, tag) values ($1, 'T', 'B', 'test')`, [parentId]);
    await cn.query('commit');
  } finally { cn.release(); }
  const sr = service();
  // Andere Tests können parallel Nachrichten erzeugen – nur die eigene betrachten
  const mine = (list) => list.filter((m) => m.subs.some((s) => s.endpoint.includes('127.0.0.1:1')) && m.tag === 'test');
  let { data, error } = await sr.rpc('push_claim', { p_limit: 500 });
  assert.ifError(error);
  const own = (await outbox(parentId)).at(-1);
  own.id = Number(own.id); // bigint kommt aus pg als Text
  const m = data.find((x) => x.id === own.id);
  assert.ok(m, 'eigene Nachricht abgeholt');
  assert.equal(m.subs.length, 1);
  assert.ok(m.subs[0].p256dh && m.subs[0].auth);
  // sofort erneut abholen: gesperrt
  ({ data } = await sr.rpc('push_claim', { p_limit: 500 }));
  assert.ok(!data.some((x) => x.id === own.id));
  // fehlgeschlagen → bleibt 2 min gesperrt (keine Wiederholung in derselben Runde), danach neuer Versuch
  await sr.rpc('push_done', { p_sent: [], p_failed: [{ id: own.id, error: '500 kaputt' }], p_gone: [], p_ok: [] });
  ({ data } = await sr.rpc('push_claim', { p_limit: 500 }));
  assert.ok(!data.some((x) => x.id === own.id));
  assert.equal((await outbox(parentId)).at(-1).last_error, '500 kaputt');
  await db().query(`update lh_private.push_outbox set claimed_at = now() - interval '3 minutes' where id = $1`, [own.id]);
  ({ data } = await sr.rpc('push_claim', { p_limit: 500 }));
  assert.ok(data.some((x) => x.id === own.id));
  // Gerät abgemeldet (410) → wird gelöscht; Nachricht gilt als erledigt
  await sr.rpc('push_done', { p_sent: [own.id], p_failed: [], p_gone: [m.subs[0].id], p_ok: [] });
  assert.equal((await f.parent.from('push_subscriptions').select('*')).data.length, 0);
  assert.ok((await outbox(parentId)).at(-1).sent_at);
  void mine;
});

// ---------------------------------------------------------------------------
// Ende-zu-Ende (nur wenn die Edge Function push-send lokal läuft und die Vault-Einträge gesetzt sind)
// ---------------------------------------------------------------------------
function decrypt(body, ua) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  const ikm = Buffer.from(hkdfSync('sha256', ua.ecdh.computeSecret(asPublic), ua.auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.ecdh.getPublicKey(), asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
}

test('Push Ende-zu-Ende: Freigabe → Edge Function → Push-Dienst → entschlüsselte Nachricht', async (t) => {
  const { rows } = await db().query(`select count(*)::int n from vault.decrypted_secrets where name in ('lernheld_push_url', 'lernheld_push_secret')`);
  if (rows[0].n < 2) { t.skip('Vault-Einträge für den lokalen Push fehlen (siehe README)'); return; }
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push({ headers: req.headers, body: Buffer.concat(chunks), url: req.url }); res.writeHead(201).end(); });
  });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  t.after(() => server.close());
  const f = await makeFamily('push5');
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const ua = { ecdh, auth: randomBytes(16) };
  // Der Push-Dienst ist hier ein lokaler Server; die Edge Function läuft in Docker und erreicht den Rechner über host.docker.internal.
  await db().query(`insert into public.push_subscriptions (user_id, kind, endpoint, p256dh, auth, device) values ($1, 'web', $2, $3, $4, 'E2E')`,
    [f.childId, `http://host.docker.internal:${server.address().port}/push/${uuid()}`, b64u(ecdh.getPublicKey()), b64u(ua.auth)]);
  const s = await sessionWithSeconds(f, 1200);
  await approve(f, s, 1200);
  const deadline = Date.now() + 20000;
  while (!received.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  assert.equal(received.length, 1, 'Push-Dienst wurde aufgerufen');
  const req = received[0];
  assert.equal(req.headers['content-encoding'], 'aes128gcm');
  assert.match(req.headers.authorization, /^vapid t=.+, k=.+/);
  const msg = decrypt(req.body, ua);
  assert.equal(msg.title, '✅ Lernzeit freigegeben');
  assert.match(msg.body, /^\+25 Punkte für Mathematik/);
  // Datenbank vermerkt die Zustellung
  await new Promise((r) => setTimeout(r, 500));
  const ob = (await outbox(f.childId)).at(-1);
  assert.ok(ob.sent_at, 'als zugestellt markiert');
});
