// Responsive-Test der App: öffnet alle Bildschirme (Kind + Eltern, dazu wichtige Dialoge) auf vielen Gerätegrößen,
// in WebKit (wie Safari auf iPhone/iPad) und Chromium (wie Chrome auf Android), macht Screenshots und meldet
// Elemente, die seitlich aus dem Bild oder aus ihrer Karte ragen. NUR gegen die LOKALE Instanz.
// Voraussetzungen: npm run db:start, Edge Functions laufen, npm run serve (Port 5173);
//   WebKit einmalig: npx playwright-core install webkit
// Aufruf: node tools/responsive.mjs [filter] [ausgabeordner]
//   filter = Teil eines Gerätenamens, Browsers oder Bildschirms, z. B. "iphone-se", "webkit", "leistung"
// Exit-Code 1 bei Befunden.
import { chromium, webkit } from 'playwright-core';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const filter = process.argv[2] ?? '';
const out = process.argv[3] ?? 'shots_responsive';
const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const DEVICES = [
  { name: 'iphone-se', w: 320, h: 568, dpr: 2 }, // kleinstes noch verbreitetes Format (SE 1. Gen.)
  { name: 'iphone-se3', w: 375, h: 667, dpr: 2 },
  { name: 'iphone-15', w: 393, h: 852, dpr: 3 },
  { name: 'iphone-17-pro', w: 402, h: 874, dpr: 3 },
  { name: 'iphone-pro-max', w: 430, h: 932, dpr: 3 },
  { name: 'android-klein', w: 360, h: 640, dpr: 2 },
  { name: 'pixel-7', w: 412, h: 915, dpr: 2.6 },
  { name: 'fold-aussen', w: 344, h: 882, dpr: 2 },
  { name: 'fold-innen', w: 673, h: 841, dpr: 2 },
  { name: 'ipad', w: 820, h: 1180, dpr: 2 },
  { name: 'tablet-quer', w: 1280, h: 800, dpr: 1.5 },
  { name: 'desktop', w: 1440, h: 900, dpr: 1 },
];
const BROWSERS = [
  ['webkit', () => webkit.launch()],
  ['chromium', () => chromium.launch({ executablePath: CHROME })],
];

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
// eine vergangene Prüfung ohne Note, damit die Erinnerung bei Kind und Eltern erscheint
await db.query('update exams set exam_date = current_date - 3 where id = (select id from exams where child_id = $1 and id <> $2 order by exam_date limit 1)', [created.user_id, examId]);
await db.end();

const sessionOf = async (c) => JSON.stringify((await c.auth.getSession()).data.session);
const clickText = (t) => async (p) => { await p.getByRole('button', { name: t }).first().click(); };
const SCREENS = {
  child: [
    ['start', '#/'], ['termine', '#/termine'], ['termin', `#/termin/${examId}`], ['verlauf', '#/verlauf'],
    ['leistungen', '#/leistungen'], ['leistung-neu', '#/leistung/neu'], ['shop', '#/shop'], ['konto', '#/konto'],
  ],
  parent: [
    ['pruefen', '#/'], ['wuensche', '#/auszahlungen'], ['termine', '#/termine'], ['termin-neu', '#/termine', clickText(/Neuer Termin/)],
    ['buchungen', '#/buchungen'], ['note-nachtragen', '#/buchungen', clickText(/Note nachtragen/)], ['note-termin', '#/', clickText(/Note nachtragen/)], ['uebersicht', '#/uebersicht'], ['mehr', '#/verwaltung'], ['noten-hinweis', '#/verwaltung', clickText(/Hinweis zu Punkten für Noten/)], ['noten-plus', '#/verwaltung', async (p) => { for (const n of [4, 5, 6]) await clickText(new RegExp('\\+ Note ' + n))(p); }],
    ['kind-anlegen', '#/verwaltung', clickText(/Kinderkonto anlegen/)],
  ],
};
const sessions = { child: await sessionOf(cc), parent: await sessionOf(pc) };
const userIds = { child: created.user_id, parent: JSON.parse(sessions.parent).user.id };

// Befunde: sichtbare Elemente, die über den Bildschirmrand oder über eine Karte/ein Dialogfenster hinausragen
function findOverflow() {
  const vw = document.documentElement.clientWidth;
  const res = [];
  const scrollsX = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
  const label = (el) => `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} „${(el.innerText || el.value || el.placeholder || '').trim().slice(0, 30)}“`;
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    if (scrollsX(el)) continue;
    if (r.right > vw + 1 || r.left < -1) { res.push(`ragt aus dem Bildschirm (${Math.round(r.left)}–${Math.round(r.right)} von ${vw}px): ${label(el)}`); continue; }
    const box = el.parentElement?.closest('.card, .modal, .sheet, dialog, .item');
    if (box) {
      const b = box.getBoundingClientRect();
      if (r.right > b.right + 1) res.push(`ragt ${Math.round(r.right - b.right)}px aus ${box.className || box.tagName}: ${label(el)}`);
    }
  }
  // nur das äußerste Element je Problem melden
  return [...new Set(res)].slice(0, 12);
}

let problems = 0;
mkdirSync(out, { recursive: true });
for (const [bname, launch] of BROWSERS) {
  if (filter && !DEVICES.some((d) => d.name.includes(filter)) && !bname.includes(filter) && !Object.values(SCREENS).flat().some(([n]) => n.includes(filter))) continue;
  const browser = await launch();
  for (const d of DEVICES) {
    if (filter && d.name.includes(filter) === false && bname.includes(filter) === false && !Object.values(SCREENS).flat().some(([n]) => n.includes(filter))) continue;
    for (const role of ['child', 'parent']) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, hasTouch: d.w < 900, ...(bname === 'chromium' ? { isMobile: d.w < 900 } : {}) });
      await ctx.addInitScript(([s, k]) => { localStorage.setItem('lernheld-auth', s); localStorage.setItem(k, '1'); }, [sessions[role], `tour-${role}-${userIds[role]}`]);
      const page = await ctx.newPage();
      for (const [name, hash, prep] of SCREENS[role]) {
        if (filter && !d.name.includes(filter) && !bname.includes(filter) && !name.includes(filter)) continue;
        await page.goto('about:blank');
        await page.goto(APP + hash, { waitUntil: 'networkidle' }).catch(() => {});
        await page.waitForTimeout(900);
        if (prep) { try { await prep(page); await page.waitForTimeout(600); } catch (e) { console.log(`⚠ ${bname}/${d.name}/${role}-${name}: ${e.message.split('\n')[0]}`); } }
        const found = await page.evaluate(findOverflow);
        const dir = `${out}/${bname}/${d.name}`;
        mkdirSync(dir, { recursive: true });
        await page.screenshot({ path: `${dir}/${role}-${name}.png`, fullPage: true });
        if (found.length) { problems += found.length; console.log(`✖ ${bname} ${d.name} ${role}-${name}\n   ${found.join('\n   ')}`); }
      }
      await ctx.close();
    }
  }
  await browser.close();
}
console.log(problems ? `${problems} Befunde – Screenshots in ${out}/` : `Keine Befunde – Screenshots in ${out}/`);
process.exit(problems ? 1 : 0);
