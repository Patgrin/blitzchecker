// Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) und Apple Push (APNs) nur mit Web Crypto und fetch.
// Ohne Abhängigkeiten, damit dieselbe Datei in der Edge Function (Deno) und in den Node-Tests läuft.

const enc = new TextEncoder();

export function b64uEncode(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** Verschlüsselt eine Nachricht für ein Abo (p256dh/auth base64url). Liefert den Request-Body. */
export async function encryptPayload(payload, p256dh, authSecret, { salt, localKeys } = {}) {
  const uaPublic = b64uDecode(p256dh);
  const auth = b64uDecode(authSecret);
  const kp = localKeys ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, kp.privateKey, 256));
  const prkKey = await hmac(auth, ecdh);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  salt = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const data = concat(typeof payload === 'string' ? enc.encode(payload) : payload, new Uint8Array([2]));
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, data));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

/** VAPID-Schlüssel (öffentlich = 65 Byte unkomprimiert, privat = 32 Byte, beide base64url) importieren */
export async function importVapid(publicKey, privateKey) {
  const pub = b64uDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY ungültig');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: privateKey, ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { publicKey, key };
}

async function es256Jwt(header, claims, key) {
  const input = `${b64uEncode(enc.encode(JSON.stringify(header)))}.${b64uEncode(enc.encode(JSON.stringify(claims)))}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(input));
  return `${input}.${b64uEncode(sig)}`;
}

export async function vapidHeader(endpoint, vapid, subject) {
  const aud = new URL(endpoint).origin;
  const jwt = await es256Jwt({ typ: 'JWT', alg: 'ES256' }, { aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }, vapid.key);
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/** Schickt eine Web-Push-Nachricht. Ergebnis: { ok, gone, status, error } */
export async function sendWebPush(sub, message, { vapid, subject, ttl = 86400, fetchFn = fetch }) {
  const body = await encryptPayload(JSON.stringify(message), sub.p256dh, sub.auth);
  const res = await fetchFn(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm',
      TTL: String(ttl), Urgency: 'normal', Authorization: await vapidHeader(sub.endpoint, vapid, subject),
      ...(message.tag ? { Topic: String(message.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'blitzchecker' } : {}),
    },
    body,
    signal: AbortSignal.timeout(15000),
  });
  const text = res.ok ? '' : await res.text().catch(() => '');
  return { ok: res.ok, gone: res.status === 404 || res.status === 410, status: res.status, error: res.ok ? null : `${res.status} ${text}`.slice(0, 300) };
}

// --- APNs (native iOS-App) --------------------------------------------------
let apnsCache = null;
async function apnsToken({ keyId, teamId, privateKeyPem }) {
  const now = Math.floor(Date.now() / 1000);
  if (apnsCache && apnsCache.keyId === keyId && now - apnsCache.iat < 40 * 60) return apnsCache.jwt;
  const der = b64uDecode(privateKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_'));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const jwt = await es256Jwt({ alg: 'ES256', kid: keyId }, { iss: teamId, iat: now }, key);
  apnsCache = { keyId, iat: now, jwt };
  return jwt;
}

export async function sendApns(sub, message, { apns, fetchFn = fetch }) {
  const host = apns.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  const res = await fetchFn(`${host}/3/device/${sub.endpoint}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await apnsToken(apns)}`, 'apns-topic': apns.bundleId, 'apns-push-type': 'alert',
      'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
      ...(message.tag ? { 'apns-collapse-id': String(message.tag).slice(0, 64) } : {}),
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ aps: { alert: { title: message.title, body: message.body }, sound: 'default', 'thread-id': message.tag ?? 'blitzchecker' }, url: message.url }),
  });
  const text = res.ok ? '' : await res.text().catch(() => '');
  const gone = res.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(text);
  return { ok: res.ok, gone, status: res.status, error: res.ok ? null : `${res.status} ${text}`.slice(0, 300) };
}
