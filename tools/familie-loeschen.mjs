// Löschanfrage einer Familie ausführen: Datenbank und Konten → Fotodateien → Kunde bei RevenueCat.
//   node tools/familie-loeschen.mjs --email <Adresse des Elternkontos>                 zeigt nur, was gelöscht würde
//   node tools/familie-loeschen.mjs --email <Adresse> --loeschen <Familien-ID>         löscht endgültig
//   node tools/familie-loeschen.mjs --rest <Familien-ID>                               nach einem Abbruch: Dateien und RevenueCat nachholen
// Umgebung: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RC_SECRET_API_KEY. Schlüssel nie einchecken.
// Vorher prüfen: Die Anfrage kommt von der Adresse des Elternkontos und ein Plus-Abo ist gekündigt.
import { createClient } from '@supabase/supabase-js';
import { pathToFileURL } from 'node:url';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check = ({ data, error }, was) => { if (error) throw new Error(`${was}: ${error.message}`); return data; };

/** Alle Dateien unter <Familie>/ im Bucket „proofs“ (Ordner haben keine id) */
export async function listFiles(admin, prefix, pageSize = 100) {
  const files = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = check(await admin.storage.from('proofs').list(prefix, { limit: pageSize, offset, sortBy: { column: 'name', order: 'asc' } }), 'Dateien auflisten');
    for (const f of page) {
      if (f.id) files.push(`${prefix}/${f.name}`);
      else files.push(...await listFiles(admin, `${prefix}/${f.name}`, pageSize));
    }
    if (page.length < pageSize) return files;
  }
}

export async function familyInfo(admin, email) {
  return check(await admin.rpc('admin_family_info', { p_email: email }), 'Familie suchen');
}

/** Dateien und RevenueCat. Darf beliebig oft laufen, auch wenn schon alles weg ist. */
export async function deleteRest({ admin, familyId, rcKey, rcBase = 'https://api.revenuecat.com', fetcher = fetch }) {
  if (!UUID_RE.test(familyId)) throw new Error('Ungültige Familien-ID.');
  if (!rcKey) throw new Error('RC_SECRET_API_KEY fehlt.');
  const left = check(await admin.from('families').select('id').eq('id', familyId), 'Familie prüfen');
  if (left.length) throw new Error('Die Familie besteht noch. Bitte zuerst die Datenbank löschen.');
  const files = await listFiles(admin, familyId);
  for (let i = 0; i < files.length; i += 100) check(await admin.storage.from('proofs').remove(files.slice(i, i + 100)), 'Dateien löschen');
  const rest = await listFiles(admin, familyId);
  if (rest.length) throw new Error(`${rest.length} Dateien konnten nicht gelöscht werden.`);
  const res = await fetcher(`${rcBase}/v1/subscribers/${encodeURIComponent(familyId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${rcKey}` } });
  if (!res.ok && res.status !== 404) throw new Error(`RevenueCat antwortet mit ${res.status}.`);
  return { files: files.length, revenuecat: res.status === 404 ? 'nicht vorhanden' : 'gelöscht' };
}

export async function deleteFamily(opts) {
  if (!UUID_RE.test(opts.familyId)) throw new Error('Ungültige Familien-ID.');
  if (!opts.rcKey) throw new Error('RC_SECRET_API_KEY fehlt.');   // vor dem ersten Löschen prüfen
  const done = check(await opts.admin.rpc('admin_delete_family', { p_family: opts.familyId }), 'Datenbank löschen');
  return { accounts: done.accounts, ...await deleteRest(opts) };
}

async function main() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] ?? ''; };
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, RC_SECRET_API_KEY: rcKey } = process.env;
  if (!url || !key) throw new Error('SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY fehlen.');
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  console.log('Server:', new URL(url).host);
  if (arg('--rest')) return console.log('Erledigt:', await deleteRest({ admin, familyId: arg('--rest'), rcKey }));
  if (!arg('--email')) throw new Error('Bitte --email <Adresse des Elternkontos> angeben.');
  const info = await familyInfo(admin, arg('--email'));
  if (!info) throw new Error('Kein Elternkonto mit dieser Adresse gefunden.');
  console.log(info);
  console.log('Dateien:', (await listFiles(admin, info.family_id)).length);
  const confirm = arg('--loeschen');
  if (confirm === null) return console.log(`Nichts gelöscht. Endgültig löschen: --loeschen ${info.family_id}`);
  if (confirm !== info.family_id) throw new Error('Die Familien-ID passt nicht zur E-Mail-Adresse. Nichts gelöscht.');
  console.log('Gelöscht:', await deleteFamily({ admin, familyId: info.family_id, rcKey }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('Fehler:', e.message); process.exitCode = 1; });
}
