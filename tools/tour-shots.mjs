// Screenshots aller Schritte der Einführung (Kind und Eltern) – für Kontrolle und Website.
// Voraussetzungen wie tools/responsive.mjs (lokale Supabase, Edge Functions, npm run serve).
// Aufruf: node tools/tour-shots.mjs [Ausgabeordner]
import { chromium, webkit } from 'playwright-core';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const out = process.argv[2] ?? 'shots_tour';
const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// ---------- Beispielfamilie (lokal, mit Plus, damit alle Bildschirme erreichbar sind) ----------
const st = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
if (!/127\.0\.0\.1|localhost/.test(st.API_URL)) throw new Error('Nur für die lokale Instanz!');
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const pc = createClient(st.API_URL, st.ANON_KEY, opts);
const cc = createClient(st.API_URL, st.ANON_KEY, opts);
const db = new pg.Client({ connectionString: st.DB_URL });
await db.connect();
const ok = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data; };
const tag = Date.now().toString(36);
const pw = 'Rt-' + randomBytes(6).toString('hex');
ok(await pc.auth.signUp({ email: `responsive-${tag}@example.com`, password: pw }), 'signUp');
const fam = ok(await pc.rpc('create_family', { p_family_name: 'Familie Mustermann-Langname', p_display_name: 'Mama' }), 'create_family');
const familyId = fam?.family?.id ?? fam?.id ?? fam;
await db.query('insert into public.family_plus (family_id, forever) values ($1, true) on conflict (family_id) do update set forever = true', [familyId]);
const username = `kind${tag}`.slice(0, 24);
const created = ok(await pc.functions.invoke('family-admin', { body: { action: 'create_child', display_name: 'Maximilian', username, password: pw } }), 'create_child');
await db.query('select lh_private.seed_initial_exams($1)', [created.user_id]);
try { ok(await pc.rpc('seed_default_rewards', {}), 'rewards'); } catch { /* evtl. schon da */ }
ok(await cc.auth.signInWithPassword({ email: `${username}@kinder.lernheld.invalid`, password: pw }), 'child login');
const examId = (await db.query('select id from exams where child_id = $1 order by exam_date limit 1', [created.user_id])).rows[0]?.id;
// eine Prüfung morgen, damit der Lernplan (nächste 14 Tage) Aufgaben mit „Starten“/„Bearbeiten“ zeigt
if (examId) { await db.query('update exams set exam_date = current_date + 1 where id = $1', [examId]); await db.query('select lh_private.regenerate_tasks($1)', [examId]); }
await db.end();

const sessionOf = async (c) => JSON.stringify((await c.auth.getSession()).data.session);
const sessions = { child: await sessionOf(cc), parent: await sessionOf(pc) };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME });
for (const role of ['child', 'parent']) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctx.addInitScript((s) => localStorage.setItem('lernheld-auth', s), sessions[role]);
  const page = await ctx.newPage();
  await page.goto(APP, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForSelector('.tour', { timeout: 15000 });
  for (let n = 1; n < 20; n++) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${role}-${String(n).padStart(2, '0')}.png` });
    const next = page.getByRole('button', { name: /Weiter/ });
    if (!(await next.count())) break;
    await next.first().click();
  }
  console.log(`${role}: fertig`);
  await ctx.close();
}
await browser.close();
