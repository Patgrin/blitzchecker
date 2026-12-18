// Veröffentlichung bei Hetzner: echter SFTP-Ablauf gegen das lokale Programm sftp-server (ohne Netz).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appConfig, check, deploy, hashDir, MANIFEST, plan, stage } from '../tools/deploy-hetzner.mjs';

const LIVE = { SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', VAPID_PUBLIC_KEY: 'v', REVENUECAT_WEB_KEY: 'r', REGISTRATION_OPEN: 'true' };
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); } };
const SERVER = [process.env.SFTP_SERVER, 'C:/Program Files/Git/usr/lib/ssh/sftp-server.exe', '/usr/lib/openssh/sftp-server', '/usr/lib/ssh/sftp-server'].find((p) => p && existsSync(p));

test('Hosting: Live-Einstellungen der App werden geprüft', () => {
  assert.match(appConfig(LIVE), /"registrationOpen": true/);
  assert.throws(() => appConfig({ ...LIVE, SUPABASE_URL: 'http://127.0.0.1:54321' }), /Live-Adresse/);
  assert.throws(() => appConfig({ ...LIVE, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_x' }), /geheimer/);
  assert.throws(() => appConfig({ ...LIVE, REVENUECAT_WEB_KEY: '' }), /REVENUECAT_WEB_KEY/);
});

test('Hosting: App-Paket enthält Live-Einstellungen und keine Demo-Anmeldung', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bc-t-'));
  try {
    stage('app', dir, LIVE);
    const files = hashDir(dir);
    assert.ok(files['.htaccess'] && files['sw.js'] && !files['.demo-login.js']);
    assert.match(readFileSync(join(dir, 'js/config.js'), 'utf8'), /abc\.supabase\.co/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Hosting: Service Worker zuletzt, fremde Pfade werden nie gelöscht', () => {
  const p = plan({ 'alt.js': '1', '../fremd': '1', 'a/../../x': '1' }, { 'sw.js': '2', 'index.html': '2', 'z.css': '2' });
  assert.deepEqual(p, { upload: ['z.css', 'index.html', 'sw.js'], remove: ['alt.js'] });
});

test('Hosting: hochladen, ändern, löschen, nach Abbruch fortsetzen', { skip: !SERVER && 'sftp-server fehlt' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'bc-t-')), src = join(base, 'src'), cwd = process.cwd();
  const server = join(base, 'server'); mkdirSync(server); mkdirSync(src);
  process.chdir(server); // sftp-server startet im aktuellen Ordner
  // Gits sftp teilt -D an Leerzeichen; der 8.3-Pfad unter Windows hat keine
  const program = process.platform === 'win32' ? execFileSync('cmd', ['/c', `for %I in ("${SERVER}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim().replaceAll('\\', '/') : SERVER;
  const opts = { args: ['-D', program], log: () => {} };
  if (process.platform === 'win32') process.env.SFTP_BIN = 'C:/Program Files/Git/usr/bin/sftp.exe';
  const at = (f) => join(server, 'public_html/seite', f);
  try {
    put(src, { 'index.html': 'eins', 'js/a.js': 'a', 'js/b.js': 'b', '.htaccess': 'h' });
    assert.equal(deploy(src, 'public_html/seite', opts).upload.length, 4);
    assert.ok(!existsSync(at('index.html')), 'Vorschau darf nichts hochladen');
    deploy(src, 'public_html/seite', { ...opts, apply: true });
    assert.equal(readFileSync(at('js/a.js'), 'utf8'), 'a');

    put(server, { 'public_html/seite/fremd.txt': 'bleibt' });
    put(src, { 'index.html': 'zwei' }); rmSync(join(src, 'js/b.js'));
    assert.deepEqual(deploy(src, 'public_html/seite', { ...opts, apply: true }), { upload: ['index.html'], remove: ['js/b.js'] });
    assert.equal(readFileSync(at('index.html'), 'utf8'), 'zwei');
    assert.ok(!existsSync(at('js/b.js')) && existsSync(at('fremd.txt')));
    assert.deepEqual(deploy(src, 'public_html/seite', { ...opts, apply: true }), { upload: [], remove: [] });

    // Abbruch mitten im Hochladen: „neu“ ist auf dem Server eine Datei, deshalb scheitert neu/x.js nach js/a.js
    put(server, { 'public_html/seite/neu': 'stört' });
    put(src, { 'index.html': 'drei', 'js/a.js': 'a3', 'neu/x.js': 'x' });
    assert.throws(() => deploy(src, 'public_html/seite', { ...opts, apply: true }), /SFTP fehlgeschlagen/);
    assert.equal(readFileSync(at('js/a.js'), 'utf8'), 'a3');
    assert.equal(readFileSync(at('index.html'), 'utf8'), 'zwei');
    rmSync(join(src, 'neu'), { recursive: true });
    put(src, { 'index.html': 'zwei', 'js/a.js': 'a' }); // zurück auf den alten Stand: muss trotzdem neu hochladen
    assert.deepEqual(deploy(src, 'public_html/seite', { ...opts, apply: true }).upload, ['js/a.js', 'index.html']);
    assert.equal(readFileSync(at('js/a.js'), 'utf8'), 'a');
    assert.deepEqual(JSON.parse(readFileSync(at(MANIFEST), 'utf8')), hashDir(src));
  } finally { process.chdir(cwd); delete process.env.SFTP_BIN; rmSync(base, { recursive: true, force: true }); }
});

test('Hosting: Prüfung erkennt falschen Inhalt und sichtbare Verwaltungsdateien', async () => {
  const src = mkdtempSync(join(tmpdir(), 'bc-t-'));
  put(src, { 'index.html': 'start', 'js/a.js': 'a' });
  let files = { '/': 'start', '/js/a.js': 'a' };
  const srv = http.createServer((req, res) => req.headers.host === 'x.test' && files[req.url] !== undefined
    ? res.writeHead(200, { 'Content-Type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html' }).end(files[req.url]) : res.writeHead(404).end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const ip = `127.0.0.1:${srv.address().port}`;
  try {
    assert.deepEqual(await check(src, 'x.test', ip), []);
    files = { '/': 'anders', '/js/a.js': 'a', [`/${MANIFEST}`]: '{}' };
    assert.deepEqual(await check(src, 'x.test', ip), ['index.html: anderer Inhalt', `/${MANIFEST}: Status 200 statt 404`]);
  } finally { srv.close(); rmSync(src, { recursive: true, force: true }); }
});
