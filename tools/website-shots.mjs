// Echte App-Screenshots für die Website – NUR gegen die LOKALE Instanz.
// Legt eine Beispielfamilie (Lena + Mama) mit Lernzeiten, Noten, Wünschen an und fotografiert die App
// im Handyformat (390×844 @2x) als WebP nach website/src/img/screens/.
// Voraussetzungen: npm run db:start, Edge Functions laufen (npx supabase functions serve …), npm run serve (Port 5173).
//   node tools/website-shots.mjs
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import puppeteer from 'puppeteer-core';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID as uuid, randomBytes } from 'node:crypto';

const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const OUT = new URL('../website/src/img/screens/', import.meta.url);
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const st = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
if (!/127\.0\.0\.1|localhost/.test(st.API_URL)) throw new Error('Nur für die lokale Instanz!');

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const pc = createClient(st.API_URL, st.ANON_KEY, opts);
const cc = createClient(st.API_URL, st.ANON_KEY, opts);
const db = new pg.Client({ connectionString: st.DB_URL });
await db.connect();

const ok = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data; };
const rpc = async (c, fn, args) => ok(await c.rpc(fn, args), fn);

// ---------- Beispielfamilie ----------
const tag = Date.now().toString(36);
const parent = { email: `mama-${tag}@example.com`, password: 'Demo-' + randomBytes(6).toString('hex') };
const child = { username: `lena${tag}`.slice(0, 24), password: 'Demo-' + randomBytes(6).toString('hex') };
ok(await pc.auth.signUp(parent), 'signUp');
await rpc(pc, 'create_family', { p_family_name: 'Familie Berger', p_display_name: 'Mama' });
const created = ok(await pc.functions.invoke('family-admin', { body: { action: 'create_child', display_name: 'Lena', ...child } }), 'create_child');
ok(await cc.auth.signInWithPassword({ email: `${child.username}@kinder.lernheld.invalid`, password: child.password }), 'child login');
const me = await rpc(cc, 'whoami');
const childId = me.user_id ?? me.member?.user_id ?? created?.user_id;
const familyId = me.family_id ?? me.member?.family_id;
// Screenshots zeigen den vollen Umfang (Lernplan, Taschengeld) → Familie mit Plus
await db.query('insert into public.family_plus (family_id, forever) values ($1, true) on conflict (family_id) do update set forever = true', [familyId]);
const subjects = Object.fromEntries(ok(await pc.from('subjects').select('id, code'), 'subjects').map((s) => [s.code, s.id]));
try { await rpc(pc, 'seed_default_rewards', {}); } catch { /* evtl. schon angelegt */ }

// Eigene Beispieltermine statt der Starttermine
await db.query(`delete from public.exam_tasks where child_id = $1`, [childId]);
await db.query(`delete from public.exams where child_id = $1`, [childId]);
const inDays = (n) => ymd(at(-n, 9, 0));
for (const [code, kind, title, d, topics] of [
  ['M', 'schularbeit', 'Schularbeit', 5, 'Gleichungen, Textaufgaben'], ['E', 'test', 'Vokabeltest', 9, 'Unit 4'],
  ['D', 'schularbeit', 'Schularbeit', 16, 'Erörterung'], ['BIOUB', 'test', 'Test', 23, 'Zelle und Gewebe']]) {
  await rpc(pc, 'upsert_exam', { p_id: null, p_child: childId, p_subject: subjects[code], p_kind: kind, p_title: title, p_exam_date: inDays(d),
    p_exam_time: null, p_topics: topics, p_lead_days: 7, p_status: 'planned', p_source: 'Manuell (Eltern)' });
}

// Notizheft-Foto als Nachweis (im Browser gerendert)
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--hide-scrollbars'] });
async function notebookJpeg(lines) {
  const p = await browser.newPage();
  await p.setViewport({ width: 1000, height: 760 });
  await p.setContent(`<body style="margin:0;background:#e9e4d8"><div style="margin:30px 40px;height:640px;background:#fffdf6 repeating-linear-gradient(transparent 0 47px,#b9d3ea 47px 49px);
    border-left:4px solid #f2a3a3;box-shadow:0 10px 30px #0003;transform:rotate(-1.2deg);padding:30px 50px;font:34px/48px 'Segoe Print','Comic Sans MS',cursive;color:#23336b">
    ${lines.map((l) => `<div>${l}</div>`).join('')}</div></body>`);
  const buf = await p.screenshot({ type: 'jpeg', quality: 80 });
  await p.close();
  return buf;
}
async function attachPhoto(target, kind, lines) {
  const id = uuid(), path = `${familyId}/${childId}/${id}.jpg`, img = await notebookJpeg(lines);
  ok(await cc.storage.from('proofs').upload(path, img, { contentType: 'image/jpeg' }), 'upload');
  const sha = (await import('node:crypto')).createHash('sha256').update(img).digest('hex');
  await rpc(cc, 'register_photo', { p_id: id, p_session: kind === 'session' ? target : null, p_achievement: kind === 'achievement' ? target : null,
    p_path: path, p_sha256: sha, p_mime: 'image/jpeg', p_size: img.length });
}

function at(daysAgo, hh, mm) { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hh, mm, 0, 0); return d; }
function ymd(d) { return d.toLocaleDateString('sv-SE'); }

async function session(code, goal, daysAgo, minutes, { approve = true, photo = null, hour = 15 } = {}) {
  const id = uuid();
  await rpc(cc, 'session_start', { p_id: id, p_event_id: uuid(), p_subject: subjects[code], p_goal: goal, p_exam: null, p_task: null });
  await rpc(cc, 'session_event', { p_session: id, p_event_id: uuid(), p_kind: 'stop' });
  const start = at(daysAgo, hour, 20), end = new Date(start.getTime() + minutes * 60e3);
  await db.query(`update public.session_events set at = case kind when 'start' then $2::timestamptz else $3::timestamptz end where session_id = $1`, [id, start, end]);
  await db.query(`update public.sessions set started_at = $2, ended_at = $3, learn_date = $4, measured_seconds = $5 where id = $1`, [id, start, end, ymd(start), minutes * 60]);
  if (photo) await attachPhoto(id, 'session', photo);
  await rpc(cc, 'session_update', { p_session: id, p_subject: subjects[code], p_goal: goal, p_exam: null, p_task: null, p_note: null,
    p_no_photo: !photo, p_no_photo_desc: photo ? null : 'Mit Mama mündlich geübt' });
  await rpc(cc, 'session_submit', { p_session: id });
  await db.query(`update public.sessions set submitted_at = $2 where id = $1`, [id, end]);
  if (approve) {
    await rpc(pc, 'approve_session', { p_session: id, p_confirmed_seconds: minutes * 60, p_correction_reason: null, p_ack_flags: true });
    await db.query(`update public.sessions set reviewed_at = $2 where id = $1`, [id, new Date(end.getTime() + 3600e3)]);
  }
  return id;
}

const plan = [
  ['M', 'Bruchrechnen üben', 9, 40], ['E', 'Vokabeln Unit 3', 8, 25], ['D', 'Aufsatz: Einleitung', 7, 35],
  ['M', 'Textaufgaben', 6, 45], ['BIOUB', 'Zellaufbau lernen', 5, 30], ['E', 'Simple Past', 4, 25],
  ['GWB', 'Klimazonen', 3, 30], ['M', 'Gleichungen', 2, 50], ['D', 'Rechtschreibung', 1, 20],
];
for (const [code, goal, d, min] of plan) await session(code, goal, d, min);
await session('M', 'Schularbeit vorbereiten: Gleichungen', 0, 42, { approve: false,
  photo: ['Gleichungen – Übung 12', '3x + 7 = 22  →  3x = 15  →  x = 5 ✓', '2(x − 4) = 10  →  2x = 18  →  x = 9 ✓', '5x − 3 = 2x + 9  →  3x = 12  →  x = 4 ✓', '½x + 4 = 10  →  x = 12 ✓', '7 − x = 3x − 5  →  x = 3 ✓'] });

// Noten: Test Mathe Note 1 (freigegeben), Englisch-Schularbeit Note 2 (wartet)
const a1 = uuid();
await rpc(cc, 'achievement_save', { p_id: a1, p_kind: 'test', p_subject: subjects.M, p_title: 'Bruchrechnen', p_date: ymd(at(6, 9, 0)),
  p_grade: 1, p_ungraded: false, p_exam: null, p_proof_in_person: true });
await rpc(cc, 'achievement_submit', { p_id: a1 });
await rpc(pc, 'approve_achievement', { p_id: a1, p_points: null, p_reason: null, p_ack_duplicate: true }).catch(async () =>
  rpc(pc, 'approve_achievement', { p_id: a1, p_points: 500, p_reason: null, p_ack_duplicate: true }));
const a2 = uuid();
await rpc(cc, 'achievement_save', { p_id: a2, p_kind: 'schularbeit', p_subject: subjects.E, p_title: 'Unit 1–3', p_date: ymd(at(1, 9, 0)),
  p_grade: 2, p_ungraded: false, p_exam: null, p_proof_in_person: false });
await attachPhoto(a2, 'achievement', ['English – Schularbeit 1', 'Unit 1–3 · Simple Past', '1) went · saw · bought ✓', '2) She didn\'t like it ✓', 'Note: Gut (2)  ★ Great job!', '']);
await rpc(cc, 'achievement_submit', { p_id: a2 });

await rpc(pc, 'grant_bonus', { p_id: uuid(), p_child: childId, p_points: 150, p_reason: 'Super Lernwoche – weiter so!' });
for (const [name, color, acc] of [['Stormi', 'teal', 'headphones'], ['Stormi', 'teal', 'headband'], ['Stormi', 'teal', 'none']]) {
  try { await rpc(cc, 'set_buddy', { p_name: name, p_color: color, p_acc: acc }); break; } catch { /* noch nicht freigeschaltet */ }
}
try { await rpc(cc, 'set_savings_goal', { p_name: 'Neues Skateboard', p_target_cents: 3000 }); } catch (e) { console.warn('Sparziel:', e.message); }
const rewards = ok(await cc.from('rewards').select('id, title, cost_points').eq('active', true).order('cost_points'), 'rewards');
if (rewards[0]) await rpc(cc, 'reward_redeem', { p_id: uuid(), p_reward: rewards[0].id });

// ---------- Screenshots ----------
mkdirSync(OUT, { recursive: true });
async function shoot(client, role, shots) {
  const { data: { session: sess } } = await client.auth.getSession();
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument((s, key) => {
    localStorage.setItem('lernheld-auth', s);
    localStorage.setItem(key, '1');
  }, JSON.stringify(sess), `tour-${role}-${childId === sess.user.id ? childId : sess.user.id}`);
  for (const [name, hash, prep] of shots) {
    await page.goto(APP + hash, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1200));
    if (prep) { await prep(page); await new Promise((r) => setTimeout(r, 800)); }
    const buf = await page.screenshot({ type: 'webp', quality: 82 });
    writeFileSync(new URL(`${name}.webp`, OUT), buf);
    console.log('📸', name);
  }
  await page.close();
}

await shoot(cc, 'child', [
  ['kind-start', '#/'],
  ['kind-shop', '#/shop'],
  ['kind-konto', '#/konto'],
  ['kind-termine', '#/termine'],
  ['kind-leistungen', '#/leistungen'],
]);
// laufende Lerneinheit (Timer) – Start 17:42 min zurückdatieren
const run = uuid();
await rpc(cc, 'session_start', { p_id: run, p_event_id: uuid(), p_subject: subjects.E, p_goal: 'Vokabeln Unit 4', p_exam: null, p_task: null });
const s0 = new Date(Date.now() - (17 * 60 + 42) * 1000);
await db.query(`update public.session_events set at = $2 where session_id = $1`, [run, s0]);
await db.query(`update public.sessions set started_at = $2 where id = $1`, [run, s0]);
await shoot(cc, 'child', [['kind-timer', '#/', (p) => p.evaluate(() => document.querySelector('.timer')?.scrollIntoView({ block: 'center' }))]]);

await shoot(pc, 'parent', [
  ['eltern-pruefen', '#/'],
  ['eltern-wuensche', '#/auszahlungen'],
  ['eltern-uebersicht', '#/uebersicht'],
]);

await browser.close();
await db.end();
console.log('Fertig →', OUT.pathname);
