// Schreibt app/js/config.js für die lokale Supabase-Instanz (npx supabase start).
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const s = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const host = process.argv[2] ?? '127.0.0.1';
const push = existsSync('.local/push.json') ? JSON.parse(readFileSync('.local/push.json', 'utf8')) : {};
writeFileSync('app/js/config.js', `// Lokal erzeugt (npm run config:local) – nicht einchecken.
export default {
  supabaseUrl: '${s.API_URL.replace('127.0.0.1', host)}',
  supabaseKey: '${s.ANON_KEY}',
  childEmailDomain: 'kinder.lernheld.invalid',
  vapidPublicKey: '${push.VAPID_PUBLIC_KEY ?? ''}',
  revenuecatKey: '${process.env.REVENUECAT_WEB_KEY ?? ''}',
  registrationOpen: ${process.env.REGISTRATION_OPEN !== 'false'},
};
`);
console.log('app/js/config.js geschrieben für', s.API_URL.replace('127.0.0.1', host));
