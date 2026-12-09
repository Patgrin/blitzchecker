// Schaltet Push-Benachrichtigungen auf dem verknüpften Supabase-Projekt live und veröffentlicht die App.
// Bewusst von Hand zu starten (ändert Produktion):  node tools/push-live.mjs
// Schritte: Migrationen → Secrets → Edge Function → Vault-Einträge → Kontrolle → git push (GitHub Pages).
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';

const keys = JSON.parse(readFileSync('.local/push.json', 'utf8'));
const ref = readFileSync('supabase/.temp/project-ref', 'utf8').trim();
const APP_URL = 'https://blitzchecker.grinity.eu';
const SUBJECT = process.env.VAPID_SUBJECT ?? `${APP_URL}/`;
// Kontenverwaltung (family-admin) nimmt nur Anfragen von diesen Adressen an; die alte bleibt für den Übergang erlaubt.
const ORIGINS = `${APP_URL},https://patgrin.github.io`;
const run = (title, cmd) => { console.log(`\n▶ ${title}`); execSync(cmd, { stdio: 'inherit' }); };
const tmp = [];
const temp = (name, content) => { writeFileSync(name, content, { mode: 0o600 }); tmp.push(name); return name; };

try {
  run('Datenbank-Migrationen', 'npx supabase db push --remote --yes');
  run('Secrets für die Edge Function', `npx supabase secrets set --yes --env-file ${temp('.local/push-secrets.env',
    `VAPID_PUBLIC_KEY=${keys.VAPID_PUBLIC_KEY}\nVAPID_PRIVATE_KEY=${keys.VAPID_PRIVATE_KEY}\nPUSH_SECRET=${keys.PUSH_SECRET}\nVAPID_SUBJECT=${SUBJECT}\nALLOWED_ORIGINS=${ORIGINS}\n`)}`);
  run('Edge Function push-send', 'npx supabase functions deploy push-send --no-verify-jwt --yes');
  const url = `https://${ref}.supabase.co/functions/v1/push-send`;
  run('Vault: Adresse und Geheimnis der Funktion', `npx supabase db query --remote --yes -f ${temp('.local/push-vault.sql', `
delete from vault.secrets where name in ('lernheld_push_url', 'lernheld_push_secret');
select vault.create_secret('${url}', 'lernheld_push_url');
select vault.create_secret('${keys.PUSH_SECRET}', 'lernheld_push_secret');`)}`);
  run('Kontrolle', `npx supabase db query --remote --read-only "select (select count(*) from vault.secrets where name like 'lernheld_push_%') as vault_eintraege, (select count(*) from cron.job where jobname = 'lernheld-push') as zeitplan"`);
  run('App veröffentlichen (GitHub Pages)', 'git push origin main');
  console.log(`\n✅ Fertig. In 1–2 Minuten ist die neue Version unter ${APP_URL} online.`);
  console.log(`Noch von Hand: Supabase → Authentication → URL Configuration → Site URL auf ${APP_URL} setzen.`);
  console.log('Dann in der App: Konto/Mehr → 🔔 Mitteilungen → Einschalten → Test senden.');
} catch {
  console.error('\n❌ Abgebrochen – siehe Meldung oben. Bereits erledigte Schritte können gefahrlos erneut ausgeführt werden.');
  process.exitCode = 1;
} finally {
  for (const f of tmp) if (existsSync(f)) unlinkSync(f);
}
