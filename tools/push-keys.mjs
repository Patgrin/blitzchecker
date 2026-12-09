// Erzeugt einmalig die Schlüssel für Push-Benachrichtigungen und speichert sie in .local/push.json
// (nicht eingecheckt). Bereits vorhandene Schlüssel werden NICHT überschrieben – neue Schlüssel würden
// alle bestehenden Geräte-Anmeldungen ungültig machen.
import { webcrypto as crypto, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const file = '.local/push.json';
const b64u = (b) => Buffer.from(b).toString('base64url');
let keys;
if (existsSync(file)) {
  keys = JSON.parse(readFileSync(file, 'utf8'));
  console.log(`${file} existiert bereits – Schlüssel bleiben unverändert.`);
} else {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  keys = { VAPID_PUBLIC_KEY: b64u(pub), VAPID_PRIVATE_KEY: jwk.d, PUSH_SECRET: randomBytes(32).toString('hex') };
  mkdirSync('.local', { recursive: true });
  writeFileSync(file, JSON.stringify(keys, null, 2));
  console.log(`Neue Schlüssel in ${file} gespeichert.`);
}
const subject = process.argv[2] ?? 'mailto:DEINE-ADRESSE@example.com';
console.log(`
1) Supabase-Secrets setzen:
   npx supabase secrets set VAPID_PUBLIC_KEY=${keys.VAPID_PUBLIC_KEY} VAPID_PRIVATE_KEY=<aus ${file}> PUSH_SECRET=<aus ${file}> VAPID_SUBJECT=${subject}
2) GitHub → Settings → Secrets and variables → Actions → Variables: VAPID_PUBLIC_KEY = ${keys.VAPID_PUBLIC_KEY}
3) Im Supabase SQL-Editor (einmalig):
   select vault.create_secret('https://<PROJECT-REF>.supabase.co/functions/v1/push-send', 'lernheld_push_url');
   select vault.create_secret('<PUSH_SECRET aus ${file}>', 'lernheld_push_secret');
`);
