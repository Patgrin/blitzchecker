// Web-Push-Verschlüsselung und VAPID-Signatur, gegengeprüft mit Node-Kryptografie (createECDH, HKDF, AES-GCM)
// – also wie ein Browser (User Agent), der die Nachricht empfängt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createDecipheriv, hkdfSync, randomBytes, createPublicKey, verify, webcrypto } from 'node:crypto';
import { encryptPayload, importVapid, vapidHeader, sendWebPush, b64uEncode, b64uDecode } from '../supabase/functions/push-send/webpush.js';

const b64u = (b) => Buffer.from(b).toString('base64url');

function makeBrowser() {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, p256dh: b64u(ecdh.getPublicKey()), authB64: b64u(auth) };
}

// RFC 8291, Empfängerseite
function decrypt(body, ua) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const cipher = buf.subarray(21 + idlen);
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  const ecdhSecret = ua.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ua.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, ua.auth, info, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'Padding-Trenner 0x02 am Ende');
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

async function vapidKeys() {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  return { publicKey: b64u(pub), privateKey: jwk.d, jwk };
}

test('base64url hin und zurück', () => {
  const b = randomBytes(77);
  assert.deepEqual(Buffer.from(b64uDecode(b64uEncode(b))), b);
});

test('Nachricht lässt sich vom Browser entschlüsseln (aes128gcm)', async () => {
  const ua = makeBrowser();
  const msg = JSON.stringify({ title: '✅ Lernzeit freigegeben', body: '+25 Punkte für Mathematik. Super gemacht! äöüß' });
  const body = await encryptPayload(msg, ua.p256dh, ua.authB64);
  assert.equal(decrypt(body, ua), msg);
});

test('Falscher Empfänger kann nicht entschlüsseln', async () => {
  const ua = makeBrowser(), other = makeBrowser();
  const body = await encryptPayload('geheim', ua.p256dh, ua.authB64);
  assert.throws(() => decrypt(body, { ...other, auth: ua.auth }));
});

test('VAPID-Kopf: gültige ES256-Signatur, richtige Zielgruppe, Ablauf ≤ 24 h', async () => {
  const k = await vapidKeys();
  const vapid = await importVapid(k.publicKey, k.privateKey);
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc:def', vapid, 'mailto:test@example.com');
  const m = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m, header);
  assert.equal(m[2], k.publicKey);
  const [h64, c64, s64] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(c64, 'base64url'));
  assert.equal(JSON.parse(Buffer.from(h64, 'base64url')).alg, 'ES256');
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:test@example.com');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: k.jwk.x, y: k.jwk.y }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${h64}.${c64}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s64, 'base64url')));
});

test('sendWebPush: Kopfzeilen, 201 = zugestellt, 410 = Gerät abgemeldet', async () => {
  const k = await vapidKeys();
  const vapid = await importVapid(k.publicKey, k.privateKey);
  const ua = makeBrowser();
  const sub = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/xyz', p256dh: ua.p256dh, auth: ua.authB64 };
  let seen;
  const ok = await sendWebPush(sub, { title: 'T', body: 'B', url: '#/', tag: 'session-1' }, {
    vapid, subject: 'mailto:a@b.c',
    fetchFn: async (url, init) => { seen = { url, init }; return new Response(null, { status: 201 }); },
  });
  assert.deepEqual([ok.ok, ok.gone], [true, false]);
  assert.equal(seen.url, sub.endpoint);
  assert.equal(seen.init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(seen.init.headers.TTL, '86400');
  assert.equal(seen.init.headers.Topic, 'session-1');
  assert.deepEqual(JSON.parse(decrypt(seen.init.body, ua)), { title: 'T', body: 'B', url: '#/', tag: 'session-1' });
  const gone = await sendWebPush(sub, { title: 'T', body: 'B' }, { vapid, subject: 'mailto:a@b.c', fetchFn: async () => new Response('weg', { status: 410 }) });
  assert.deepEqual([gone.ok, gone.gone], [false, true]);
  const err = await sendWebPush(sub, { title: 'T', body: 'B' }, { vapid, subject: 'mailto:a@b.c', fetchFn: async () => new Response('kaputt', { status: 500 }) });
  assert.deepEqual([err.ok, err.gone], [false, false]);
});
