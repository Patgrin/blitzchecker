// Veröffentlicht Website oder App per SFTP bei Hetzner Webhosting (Tarif S: kein SSH/rsync).
//   node tools/deploy-hetzner.mjs website|app                  zeigt nur, was sich ändern würde
//   node tools/deploy-hetzner.mjs website|app --hochladen      lädt geänderte Dateien hoch, löscht entfernte
//   node tools/deploy-hetzner.mjs website|app --pruefen [IP]   vergleicht die ausgelieferten Dateien; mit IP schon vor der DNS-Umstellung
// Zugang: HETZNER_HOST, HETZNER_USER, HETZNER_KEY_FILE, HETZNER_KNOWN_HOSTS (Dateien); Zielordner: HETZNER_DIR_WEBSITE, HETZNER_DIR_APP.
// App zusätzlich: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VAPID_PUBLIC_KEY, REVENUECAT_WEB_KEY, REGISTRATION_OPEN.
// Gelöscht wird nur, was dieses Werkzeug selbst hochgeladen hat (.deploy-manifest.json im Zielordner).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = '.deploy-manifest.json';
export const SITES = {
  website: { domain: 'blitzchecker.com', dir: () => process.env.HETZNER_DIR_WEBSITE ?? 'public_html/blitzchecker.com' },
  app: { domain: 'blitzchecker.grinity.eu', dir: () => process.env.HETZNER_DIR_APP ?? 'public_html/blitzchecker-app' },
};
const SAFE = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/; // keine Leerzeichen, Platzhalter oder „..“
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/** Alle Dateien eines Ordners als { 'pfad/datei': sha256 } */
export function hashDir(dir) {
  const out = {};
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const p = join(e.parentPath, e.name), rel = relative(dir, p).replaceAll('\\', '/');
    if (!SAFE.test(rel)) throw new Error(`Dateiname nicht erlaubt: ${rel}`);
    out[rel] = sha(readFileSync(p));
  }
  return out;
}

/** Inhalt von js/config.js für die Live-App; lokale oder fehlende Werte sind ein Fehler. */
export function appConfig(env) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(env.SUPABASE_URL ?? '')) throw new Error('SUPABASE_URL fehlt oder ist nicht die Live-Adresse.');
  for (const k of ['SUPABASE_PUBLISHABLE_KEY', 'VAPID_PUBLIC_KEY', 'REVENUECAT_WEB_KEY']) if (!env[k]) throw new Error(`${k} fehlt.`);
  if (!['true', 'false'].includes(env.REGISTRATION_OPEN)) throw new Error('REGISTRATION_OPEN muss true oder false sein.');
  if (/^sb_secret_/.test(env.SUPABASE_PUBLISHABLE_KEY)) throw new Error('SUPABASE_PUBLISHABLE_KEY ist ein geheimer Schlüssel.');
  return `export default ${JSON.stringify({
    supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY, childEmailDomain: 'kinder.lernheld.invalid',
    vapidPublicKey: env.VAPID_PUBLIC_KEY, revenuecatKey: env.REVENUECAT_WEB_KEY, registrationOpen: env.REGISTRATION_OPEN === 'true',
  }, null, 2)};\n`;
}

/** Stellt die Dateien so zusammen, wie sie auf dem Server liegen sollen. */
export function stage(site, target, env = process.env) {
  if (site === 'website') {
    execFileSync(process.execPath, [join(ROOT, 'tools/build-website.mjs')], {
      stdio: 'inherit', env: { ...process.env, CNAME: '', SITE_URL: `https://${SITES.website.domain}` } });
    cpSync(join(ROOT, 'website/dist'), target, { recursive: true });
    rmSync(join(target, '.nojekyll'), { force: true });
  } else {
    const config = appConfig(env);
    cpSync(join(ROOT, 'app'), target, { recursive: true });
    rmSync(join(target, '.demo-login.js'), { force: true });
    writeFileSync(join(target, 'js/config.js'), config);
  }
  cpSync(join(ROOT, `hosting/${site}.htaccess`), join(target, '.htaccess'));
}

/** Unterschiede zum letzten Stand. Seiten kommen nach ihren Bausteinen, der Service Worker ganz zuletzt. */
export function plan(old, now) {
  const rank = (f) => f === 'sw.js' ? 2 : f.endsWith('.html') ? 1 : 0;
  return {
    upload: Object.keys(now).filter((f) => old[f] !== now[f]).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)),
    remove: Object.keys(old).filter((f) => !(f in now) && f !== MANIFEST && SAFE.test(f)),
  };
}

function connection(env = process.env) {
  for (const k of ['HETZNER_HOST', 'HETZNER_USER', 'HETZNER_KEY_FILE', 'HETZNER_KNOWN_HOSTS']) if (!env[k]) throw new Error(`${k} fehlt.`);
  return ['-P', '22', '-i', env.HETZNER_KEY_FILE, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile="${env.HETZNER_KNOWN_HOSTS.replaceAll('\\', '/')}"`, '-o', 'ConnectTimeout=20', `${env.HETZNER_USER}@${env.HETZNER_HOST}`];
}

/** Führt SFTP-Befehle aus; ein fehlgeschlagener Befehl ohne „-“ bricht alles ab. */
function sftp(args, commands, work) {
  const batch = join(work, 'batch.txt');
  writeFileSync(batch, commands.join('\n') + '\n');
  const r = spawnSync(process.env.SFTP_BIN ?? 'sftp', ['-q', '-b', batch, ...args], { encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`SFTP fehlgeschlagen (${r.status}): ${r.stderr.trim()}`);
}
const q = (p) => `"${p.replaceAll('\\', '/')}"`;

export function deploy(source, remote, { args = connection(), apply = false, log = console.log } = {}) {
  if (!SAFE.test(remote)) throw new Error(`Zielordner nicht erlaubt: ${remote}`);
  const work = mkdtempSync(join(tmpdir(), 'bc-sftp-'));
  try {
    const got = join(work, 'alt.json'), next = join(work, 'neu.json');
    sftp(args, ['pwd', `-get ${q(`${remote}/${MANIFEST}`)} ${q(got)}`], work); // fehlt beim ersten Mal
    const old = existsSync(got) ? JSON.parse(readFileSync(got, 'utf8')) : {};
    const now = hashDir(source), { upload, remove } = plan(old, now);
    log(`${upload.length} hochladen, ${remove.length} löschen, ${Object.keys(now).length - upload.length} unverändert`);
    for (const f of upload) log(`  + ${f}`);
    for (const f of remove) log(`  - ${f}`);
    if (!apply || !(upload.length + remove.length)) return { upload, remove };

    // Vorab vermerken, was gerade in Arbeit ist: Nach einem Abbruch lädt der nächste Lauf genau das neu hoch.
    writeFileSync(next, JSON.stringify({ ...old, ...Object.fromEntries(upload.map((f) => [f, 'in Arbeit'])) }));
    const dirs = new Set();
    for (const f of [...upload.map((u) => `${remote}/${u}`), `${remote}/x`]) {
      const parts = f.split('/').slice(0, -1);
      parts.forEach((_, i) => dirs.add(parts.slice(0, i + 1).join('/')));
    }
    sftp(args, [...[...dirs].sort().map((d) => `-mkdir ${q(d)}`), `put ${q(next)} ${q(`${remote}/${MANIFEST}`)}`,
      ...upload.map((f) => `put ${q(join(source, f))} ${q(`${remote}/${f}`)}`),
      ...remove.map((f) => `-rm ${q(`${remote}/${f}`)}`)], work);
    writeFileSync(next, JSON.stringify(now, null, 1));
    sftp(args, [`put ${q(next)} ${q(`${remote}/${MANIFEST}`)}`], work);
    return { upload, remove };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

const get = (domain, path, ip, tls = !ip) => new Promise((ok, fail) => {
  const [host, port] = (ip ?? domain).split(':');
  (tls ? https : http).get({ host, port, path, servername: domain, headers: { Host: domain }, timeout: 20000 }, (res) => {
    // Ist die HTTPS-Umleitung schon an, dieselbe Datei verschlüsselt vom selben Server holen
    if (!tls && res.headers.location === `https://${domain}${path}`) { res.resume(); return get(domain, path, ip, true).then(ok, fail); }
    const parts = [];
    res.on('data', (d) => parts.push(d)).on('error', fail).on('end', () => ok({ status: res.statusCode, type: res.headers['content-type'] ?? '', body: Buffer.concat(parts) }));
  }).on('timeout', function () { this.destroy(new Error('Zeitüberschreitung')); }).on('error', fail);
});

/** Vergleicht jede Datei mit dem, was der Server ausliefert. Gibt die Liste der Fehler zurück. */
export async function check(source, domain, ip) {
  const errors = [], files = Object.entries(hashDir(source)).filter(([f]) => !f.startsWith('.'));
  for (let i = 0; i < files.length; i += 8) {
    await Promise.all(files.slice(i, i + 8).map(async ([f, hash]) => {
      const r = await get(domain, '/' + f.replace(/(^|\/)index\.html$/, '$1'), ip);
      if (r.status !== 200) errors.push(`${f}: Status ${r.status}`);
      else if (sha(r.body) !== hash) errors.push(`${f}: anderer Inhalt`);
      else if (f.endsWith('.js') && !/javascript/.test(r.type)) errors.push(`${f}: falscher Typ ${r.type}`);
    }));
  }
  for (const p of ['/gibt-es-nicht-404', `/${MANIFEST}`, '/.htaccess']) {
    const r = await get(domain, p, ip);
    if (![403, 404].includes(r.status)) errors.push(`${p}: Status ${r.status} statt 404`);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, mode, ip] = process.argv.slice(2);
  if (!Object.hasOwn(SITES, site ?? '') || ![undefined, '--hochladen', '--pruefen'].includes(mode)) {
    console.error('Aufruf: node tools/deploy-hetzner.mjs website|app [--hochladen | --pruefen [IP]]'); process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), 'bc-stage-'));
  try {
    stage(site, dir);
    if (mode === '--pruefen') {
      const errors = await check(dir, SITES[site].domain, ip);
      for (const e of errors) console.error(`  ✗ ${e}`);
      console.log(errors.length ? `${errors.length} Abweichungen` : 'Alles stimmt überein.');
      process.exitCode = errors.length ? 1 : 0;
    } else {
      deploy(dir, SITES[site].dir(), { apply: mode === '--hochladen' });
      console.log(mode ? 'Hochgeladen.' : 'Nur Vorschau. Mit --hochladen veröffentlichen.');
    }
  } catch (e) { console.error(`Fehler: ${e.message}`); process.exitCode = 1; } finally { rmSync(dir, { recursive: true, force: true }); }
}
