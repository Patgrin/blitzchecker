// Baut die Reihe „Stormi erklärt“ als Hochformat-Videos (1080×1920, 30 fps, MP4) für Instagram, TikTok und YouTube Shorts.
// Voraussetzung: npm run serve (Port 5173) und ffmpeg (Umgebungsvariable FFMPEG oder die Kopie aus dem Grumpy-Scampi-Projekt).
//   npm run social:reels               alle Folgen nach social/build/
//   npm run social:reels -- handyzeit  nur eine Folge
//   npm run social:reels -- --standbild nur je Szene ein Bild zur Kontrolle
// Musik: social/musik.py legt sie in social/musik/ ab (nicht im Repo). Dann passt sich jede Folge der Musiklänge an und
// die Szenen wechseln auf betonten Stellen. Ohne Musik: stille Spur und die Zeiten aus den Szenen.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FFMPEG = process.env.FFMPEG ?? 'C:/Users/Pat/Projekte/GrumpyScampi/.venv/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe';
const FPS = 30;
const TEMPO = 1.3;   // größer = langsamer (gilt für Szenendauer und Sprechtempo)
const WORT = 0.16 * TEMPO;   // Sekunden pro Wort in der Sprechblase
const root = (p) => fileURLToPath(new URL('../' + p, import.meta.url));
const OUT = root('social/build/');
mkdirSync(OUT, { recursive: true });

// Szene: text (Sprechblase), mood/acc (Stormi), screen (App-Bild), y (Bildausschnitt: Pixel im 780×1688-Bild, der oben liegt), sec (Dauer)
const ENDE = { text: 'Kostenlos ausprobieren: blitzchecker.com/app', mood: 'wave', end: true, sec: 3 };
const EPISODES = {
  '01-stormi': [
    { text: 'Hi! Ich bin Stormi. Ich wohne in einer Lern-App.', mood: 'wave', sec: 3 },
    { text: 'Kinder stoppen hier ihre Lernzeit …', mood: 'happy', screen: 'kind-timer', y: 480, sec: 3 },
    { text: '… und tauschen Punkte gegen Belohnungen.', mood: 'cheer', screen: 'kind-shop', y: 900, sec: 3 },
    { text: 'Und ich? Ich bekomme eine Krone!', mood: 'proud', acc: 'crown', sec: 2.6 }, ENDE],
  '02-handyzeit': [
    { text: '„Nur noch fünf Minuten!“ Kennt ihr, oder?', mood: 'think', sec: 3 },
    { text: 'Neue Regel: Handyzeit wird verdient.', mood: 'happy', sec: 2.6 },
    { text: '20 Minuten lernen bringt 25 Punkte.', mood: 'happy', screen: 'kind-timer', y: 480, sec: 3 },
    { text: '25 Punkte sind 15 Minuten Handyzeit.', mood: 'cheer', screen: 'kind-shop', y: 900, sec: 3 },
    { text: 'Die Regeln bestimmt ihr als Familie.', mood: 'proud', screen: 'eltern-wuensche', y: 780, sec: 3 }, ENDE],
  '03-ablauf': [
    { text: 'So geht Blitzchecker. In vier Schritten!', mood: 'wave', sec: 2.6 },
    { text: '1. Kind startet den Timer und lernt.', mood: 'happy', screen: 'kind-timer', y: 480, sec: 2.8 },
    { text: '2. Foto vom Ergebnis machen und abschicken.', mood: 'happy', screen: 'eltern-pruefen', y: 380, sec: 3 },
    { text: '3. Eltern schauen drauf und geben frei.', mood: 'think', acc: 'glasses', screen: 'eltern-pruefen', y: 620, sec: 3 },
    { text: '4. Punkte einlösen. Juhu!', mood: 'cheer', acc: 'cape', screen: 'kind-shop', y: 900, sec: 2.8 }, ENDE],
  '04-noten': [
    { text: 'Muss man lauter Einser haben? Nö!', mood: 'happy', sec: 2.8 },
    { text: 'Bei mir zählt jede Minute, die du lernst.', mood: 'proud', screen: 'kind-timer', y: 480, sec: 3 },
    { text: 'Gute Noten können extra Punkte bringen.', mood: 'cheer', screen: 'kind-leistungen', y: 100, sec: 3 },
    { text: 'Und für schlechte wird nichts abgezogen.', mood: 'happy', acc: 'scarf', sec: 3 },
    { text: 'Würdet ihr Noten belohnen? Schreibt’s mir!', mood: 'think', sec: 3 }, ENDE],
  '05-lernserie': [
    { text: 'Fünf Minuten am Tag. Mehr will ich gar nicht.', mood: 'happy', sec: 3 },
    { text: 'So wächst deine Lernserie, Tag für Tag.', mood: 'cheer', screen: 'kind-start', y: 330, sec: 3 },
    { text: 'Ein Tag vergessen? Ein Joker pro Woche rettet dich.', mood: 'proud', acc: 'cape', sec: 3.2 },
    { text: 'Und ich bekomme neue Farben und Ausrüstung!', mood: 'cheer', acc: 'headphones', screen: 'kind-konto', y: 880, sec: 3 }, ENDE],
  '06-installieren': [
    { text: 'Psst! Für mich brauchst du keinen App Store.', mood: 'wave', sec: 3 },
    { text: 'Geh auf blitzchecker.com/app', mood: 'happy', sec: 2.8 },
    { text: 'iPhone: Teilen, dann „Zum Home-Bildschirm“.', mood: 'think', acc: 'glasses', sec: 3.4 },
    { text: 'Android: Menü mit den drei Punkten, „App installieren“.', mood: 'think', acc: 'cap', sec: 3.4 },
    { text: 'Fertig! Bis gleich!', mood: 'cheer', screen: 'kind-start', y: 60, sec: 2.6 }, ENDE],
};

const TAKT = existsSync(root('social/musik/takt.json')) ? JSON.parse(readFileSync(root('social/musik/takt.json'), 'utf8')) : null;
const MUSIK = {};
for (const [name, scenes] of Object.entries(EPISODES)) {
  const list = EPISODES[name] = scenes.map((s) => ({ ...s, sec: s.sec * TEMPO }));
  if (!TAKT) continue;
  const sum = list.slice(0, -1).reduce((n, s) => n + s.sec, 0);   // ohne Endkarte, die kommt auf den Schlussakzent
  const fits = Object.entries(TAKT).sort((a, b) => a[1].finale - b[1].finale);
  const [file, m] = fits.find(([, x]) => x.finale > sum * 0.95) ?? fits.at(-1);   // lieber etwas langsamer als gehetzt
  MUSIK[name] = file;
  let soll = 0, start = 0;
  for (const [i, s] of list.entries()) {
    soll += s.sec * m.finale / sum;
    // stärkste Betonung in der Nähe, weiter entfernte zählen weniger
    const near = m.schlag.filter(([t]) => Math.abs(t - soll) < 0.35).sort((a, b) => b[1] - Math.abs(b[0] - soll) - (a[1] - Math.abs(a[0] - soll)))[0];
    const end = Math.round((i === list.length - 1 ? m.sec : i === list.length - 2 ? m.finale : near?.[0] ?? soll) * FPS) / FPS;
    s.sec = end - start; start = end;
  }
}

const args = process.argv.slice(2);
const still = args.includes('--standbild');
const only = args.find((a) => !a.startsWith('--'));
const list = Object.entries(EPISODES).filter(([n]) => !only || n.includes(only));
if (!list.length) throw new Error(`Keine Folge „${only}“. Vorhanden: ${Object.keys(EPISODES).join(', ')}`);
const data = (p, type) => `data:${type};base64,${readFileSync(root(p)).toString('base64')}`;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
page.on('pageerror', (e) => { throw e; });
await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
await page.goto(APP + 'icons/icon-192.png');   // gleicher Ursprung, damit buddy.js geladen werden darf
const screens = Object.fromEntries([...new Set(list.flatMap(([, s]) => s.map((x) => x.screen)).filter(Boolean))].map((n) => [n, data(`website/src/img/screens/${n}.webp`, 'image/webp')]));

await page.evaluate(async (app, font, screens, WORT) => {
  const { buddySvg } = await import(app + 'js/buddy.js');
  document.head.innerHTML = `<style>@font-face{font-family:F;src:url(${font});font-weight:300 700}
    *{box-sizing:border-box;margin:0}body{width:1080px;height:1920px;overflow:hidden;background:#bfe6ee!important;font-family:F;color:#091125;position:relative}
    .bolt{position:absolute;width:150px;opacity:.75}
    .tag{position:absolute;left:70px;top:130px;background:#097d97;color:#fff;border:6px solid #091125;border-radius:99px;padding:10px 34px;font-size:42px;font-weight:700;box-shadow:6px 6px 0 #091125}
    .bubble{position:absolute;left:70px;width:900px;top:250px;background:#fff;border:8px solid #091125;border-radius:56px;padding:44px 52px;font-size:74px;line-height:1.14;font-weight:700;box-shadow:12px 12px 0 #091125;transform-origin:18% 100%;min-height:260px;display:flex;align-items:center}
    .bubble.big{top:330px;min-height:420px;font-size:88px}
    .bubble:after{content:"";position:absolute;left:150px;bottom:-39px;width:62px;height:62px;background:#fff;border-right:8px solid #091125;border-bottom:8px solid #091125;transform:rotate(45deg)}
    .w{display:inline}.phone{position:absolute;left:330px;top:690px;width:640px;height:860px;border:16px solid #091125;border-radius:64px;background:#fff8ec;overflow:hidden;box-shadow:16px 16px 0 rgba(9,17,37,.35)}
    .phone img{position:absolute;left:0;width:100%}
    .stormi{position:absolute;transform-origin:50% 100%}.stormi svg{width:100%;height:100%;display:block;overflow:visible}
    .url{color:#097d97;white-space:nowrap;font-size:82px}</style>`;
  const bolt = (x, y, r) => `<svg class="bolt" style="left:${x}px;top:${y}px;transform:rotate(${r}deg)" viewBox="0 0 30 50"><path d="M19 0 0 28h12L7 50 30 18H17z" fill="#ffd36b"/></svg>`;
  document.body.innerHTML = [[880, 90, 12], [40, 900, -14], [900, 1560, 18], [480, 1640, -8]].map((b) => bolt(...b)).join('') + '<div class="tag">Stormi erklärt</div><div id="stage"></div>';
  const svg = {};
  const buddy = (mood, acc) => (svg[mood + acc] ??= (() => { const e = buddySvg({ mood, acc, animate: false }); e.removeAttribute('width'); e.removeAttribute('height'); return e.outerHTML; })());
  const pop = (t) => (t >= 1 ? 1 : 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2);
  await Promise.all(Object.values(screens).map((src) => { const i = new Image(); i.src = src; return i.decode(); }));
  let current = -1, words = [];
  window.draw = (scene, idx, t) => {
    const st = document.getElementById('stage');
    if (idx !== current) {
      current = idx;
      const html = scene.text.split(' ').map((w) => `<span class="w${w.startsWith('blitzchecker.com') ? ' url' : ''}">${w}</span>`).join(' ');
      st.innerHTML = `${scene.screen ? `<div class="phone"><img src="${screens[scene.screen]}"></div>` : ''}<div class="bubble ${scene.screen ? '' : 'big'}"><div>${html}</div></div><div class="stormi"></div>`;
      words = [...st.querySelectorAll('.w')];
    }
    const talk = words.length * WORT;
    words.forEach((w, i) => { w.style.opacity = t >= 0.12 + i * WORT ? 1 : 0; });
    const speaking = t < talk + 0.1;
    const b = st.querySelector('.stormi'), size = scene.screen ? 470 : 800;
    b.innerHTML = buddy(scene.mood, scene.acc ?? 'none');
    const bob = speaking ? Math.abs(Math.sin(t * 11)) * 18 : Math.sin(t * 3) * 6;
    const jump = scene.mood === 'cheer' ? Math.abs(Math.sin(t * 5)) * 42 : 0;
    const sq = 1 + (speaking ? Math.sin(t * 22) * 0.012 : 0);
    Object.assign(b.style, { width: size + 'px', height: size + 'px', left: (scene.screen ? 10 : 150) + 'px', top: (scene.screen ? 1110 : 850) + 'px', transform: `translateY(${-bob - jump}px) scale(${2 - sq},${sq}) rotate(${Math.sin(t * 2.4) * 2}deg)` });
    st.querySelector('.bubble').style.transform = `scale(${pop(Math.min(1, t / 0.28))})`;
    const ph = st.querySelector('.phone');
    if (ph) {
      const k = 608 / 780, max = 1688 * k - 828, y = Math.min(max, scene.y * k);
      ph.querySelector('img').style.top = -Math.max(0, y - 26 + Math.min(1, t / scene.sec) * 26) + 'px';
      ph.style.transform = `translateY(${(1 - pop(Math.min(1, t / 0.35))) * 500}px) rotate(2deg)`;
    }
  };
  await document.fonts.load('700 70px F');
}, APP, data('website/src/fonts/fredoka.woff2', 'font/woff2'), screens, WORT);

for (const [name, scenes] of list) {
  if (still) {
    for (const [i, s] of scenes.entries()) {
      await page.evaluate((s, i, t) => window.draw(s, i, t), s, i + Math.random(), s.sec - 0.1);
      await page.screenshot({ path: `${OUT}${name}-${i + 1}.jpg`, type: 'jpeg', quality: 80 });
    }
    console.log('Standbilder', name); continue;
  }
  const total = scenes.reduce((n, s) => n + Math.round(s.sec * FPS), 0) / FPS;
  const audio = TAKT ? ['-i', root(`social/musik/${MUSIK[name]}.wav`)] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', ...audio,
    '-t', String(total), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', `${OUT}${name}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
  let frames = 0;
  for (const [i, s] of scenes.entries()) {
    for (let f = 0; f < Math.round(s.sec * FPS); f++, frames++) {
      await page.evaluate((s, i, t) => window.draw(s, i, t), s, i, f / FPS);
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    }
  }
  ff.stdin.end(); await done;
  await page.evaluate(() => window.draw({ text: '', mood: 'happy', sec: 1 }, -2, 0));
  console.log(`${name}.mp4`, (frames / FPS).toFixed(1) + ' s', MUSIK[name] ?? 'ohne Musik', scenes.map((s) => s.sec.toFixed(1)).join(' | '));
}
await browser.close();
