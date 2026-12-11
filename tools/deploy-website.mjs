// Baut die Website und veröffentlicht website/dist im Repo blitzchecker-website (GitHub Pages, Branch main).
// Aufruf: npm run website:deploy   (optional: WEBSITE_REPO=https://github.com/<user>/<repo>.git)
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.WEBSITE_REPO ?? 'https://github.com/Patgrin/blitzchecker-website.git';
const DOMAIN = process.env.CNAME ?? 'blitzchecker.com';
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, CNAME: DOMAIN, SITE_URL: `https://${DOMAIN}` } });

run('node tools/build-website.mjs', ROOT);
const rev = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
const dirty = execSync('git status --porcelain website tools/build-website.mjs', { cwd: ROOT }).toString().trim() ? ' (+ lokale Änderungen)' : '';
const tmp = mkdtempSync(join(tmpdir(), 'bc-site-'));
try {
  run(`git -c core.autocrlf=false clone --depth 1 ${REPO} .`, tmp);
  run('git config core.autocrlf false', tmp);
  for (const key of ['user.name', 'user.email']) { // Identität aus dem Blitzchecker-Repo übernehmen
    const val = execSync(`git config ${key}`, { cwd: ROOT }).toString().trim();
    execSync(`git config ${key} "${val}"`, { cwd: tmp });
  }
  for (const f of readdirSync(tmp)) if (f !== '.git') rmSync(join(tmp, f), { recursive: true, force: true });
  cpSync(join(ROOT, 'website', 'dist'), tmp, { recursive: true });
  run('git add -A', tmp);
  if (!execSync('git status --porcelain', { cwd: tmp }).toString().trim()) { console.log('Keine Änderungen – nichts zu veröffentlichen.'); process.exit(0); }
  run(`git commit -q -m "Website aus blitzchecker@${rev}${dirty}"`, tmp);
  run('git push -q origin HEAD:main', tmp);
  console.log(`Veröffentlicht: https://${DOMAIN}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
