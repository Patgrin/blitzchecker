// Baut QR-Bilder und Pressekit aus Stormi, App-Symbol und Screenshots:
//   website/src/presse/dateien/*, website/src/presse/blitzchecker-presskit.zip
// Voraussetzung: npm run serve (Port 5173).   npm run website:presse
// Das QR-Muster liegt fertig in website/src/img/qr-app.svg (blitzchecker.com/app/, Fehlerkorrektur H) und ändert sich nie.
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const path = (p) => fileURLToPath(new URL('../website/src/' + p, import.meta.url));
const OUT = path('presse/dateien/');
rmSync(path('presse/'), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const data = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const font = data(path('fonts/fredoka.woff2'), 'font/woff2');
const icon = data(path('img/logo-512.png'), 'image/png');
const screen = (n) => data(path(`img/screens/${n}.webp`), 'image/webp');
const qr = readFileSync(path('img/qr-app.svg'), 'utf8');

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
await page.goto(APP + 'icons/icon-192.png');
const stormi = await page.evaluate(async (app) => {
  const { buddySvg } = await import(app + 'js/buddy.js');
  const mk = (o) => { const e = buddySvg({ ...o, animate: false }); e.removeAttribute('width'); e.removeAttribute('height'); return e.outerHTML; };
  return { winkt: mk({ mood: 'wave' }), jubelt: mk({ mood: 'cheer', acc: 'cape' }), froh: mk({ mood: 'happy' }), stolz: mk({ mood: 'proud', acc: 'crown' }) };
}, APP);
await page.goto('about:blank');   // weg vom App-Server: setContent wartet dort sonst vergeblich auf das Laden

async function render(name, w, h, html, transparent = false) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.setContent(`<!DOCTYPE html><style>@font-face{font-family:F;src:url(${font});font-weight:300 700}
    *{box-sizing:border-box}html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;font-family:F;color:#091125;background:${transparent ? 'transparent' : '#fff'}}svg{display:block;width:100%;height:100%;overflow:visible}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: OUT + name, type: 'png', omitBackground: transparent });
}

await render('stormi-winkt.png', 2000, 2000, `<div style="width:1700px;height:1700px;margin:180px 110px">${stormi.winkt}</div>`, true);
await render('stormi-jubelt.png', 2000, 2000, `<div style="width:1700px;height:1700px;margin:150px">${stormi.jubelt}</div>`, true);
await render('blitzchecker-logo.png', 1700, 400, `<div style="display:flex;align-items:center;gap:56px;height:100%;padding:0 40px">
  <img src="${icon}" style="width:300px;height:300px;border-radius:68px;border:10px solid #091125"><div style="font-size:215px;font-weight:700;letter-spacing:-.01em;white-space:nowrap">Blitz<span style="color:#097d97">checker</span></div></div>`, true);
await render('blitzchecker-keyart.png', 1920, 1080, `<div style="position:relative;width:1920px;height:1080px;background:#097d97;color:#fff;overflow:hidden">
  <div style="position:absolute;left:120px;top:150px;font-weight:700"><div style="font-size:60px;display:inline-block;background:#ffb51b;color:#091125;border:6px solid #091125;border-radius:99px;padding:14px 40px;box-shadow:8px 8px 0 #091125">Blitzchecker</div>
  <div style="font-size:170px;line-height:1.02;margin-top:60px;text-shadow:8px 8px 0 #091125">Lernen<br><span style="color:#ffb51b">lohnt sich.</span></div>
  <div style="font-size:50px;font-weight:500;line-height:1.3;margin-top:50px;width:800px">Die Lern- und Belohnungs-App für Familien</div></div>
  <div style="position:absolute;right:150px;top:70px;width:500px;height:1060px;border:18px solid #091125;border-radius:76px;background:#091125;overflow:hidden;transform:rotate(5deg);box-shadow:22px 22px 0 rgba(9,17,37,.35)"><img src="${screen('kind-start')}" style="width:100%;border-radius:56px"></div>
  <div style="position:absolute;left:925px;bottom:-10px;width:440px;height:440px">${stormi.jubelt}</div></div>`);

// QR mit Stormi: weißes Feld in der Mitte (gut 4 % der Fläche, Fehlerkorrektur H verkraftet das)
const qrBox = (size) => `<div style="position:relative;width:${size}px;height:${size}px">${qr}
  <div style="position:absolute;inset:0;margin:auto;width:${size * 0.22}px;height:${size * 0.22}px;background:#fff;border-radius:${size * 0.04}px;padding:${size * 0.012}px">${stormi.froh}</div></div>`;
await render('blitzchecker-qr.png', 1400, 1400, `<div style="padding:100px">${qrBox(1200)}</div>`);
await render('blitzchecker-qr-aufkleber.png', 1400, 1900, `<div style="width:1400px;height:1900px;background:#ffb51b;padding:80px;text-align:center">
  <div style="font-size:150px;font-weight:700;line-height:1">Blitzchecker</div><div style="font-size:66px;font-weight:500;margin:18px 0 44px">Lernen lohnt sich.</div>
  <div style="background:#fff;border:12px solid #091125;border-radius:60px;width:1240px;height:1240px;padding:108px;box-shadow:16px 16px 0 #091125">${qrBox(1000)}</div>
  <div style="font-size:66px;font-weight:700;margin-top:56px">blitzchecker.com/app</div><div style="font-size:46px;font-weight:500">iPhone · Android · Computer</div></div>`);

copyFileSync(path('img/logo-512.png'), OUT + 'blitzchecker-app-icon.png');
for (const f of readdirSync(path('img/screens'))) {
  const n = f.replace('.webp', '');
  await render(`screenshot-${n}.png`, 780, 1688, `<img src="${screen(n)}" style="display:block;width:780px">`);
}
await browser.close();

// Factsheet als Textdatei direkt aus der Presseseite, damit es nur eine Quelle gibt
const html = readFileSync(path('pages/presse.html'), 'utf8');
const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const rows = [...html.matchAll(/<tr><th[^>]*>(.*?)<\/th><td>(.*?)<\/td><\/tr>/g)].map((m) => `${strip(m[1])}: ${strip(m[2])}`);
const texts = html.slice(html.indexOf('<h3>Kurzfassung'), html.indexOf('<h3>Mögliche'));
const body = [...texts.matchAll(/<(h3|p)[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => (m[1] === 'h3' ? `\n${strip(m[2]).toUpperCase()}\n` : strip(m[2]) + '\n')).join('\n');
writeFileSync(OUT + 'factsheet.txt', '﻿' + `PRESSEKIT BLITZCHECKER\n\n${rows.join('\n')}\n${body}\nVerwendung für die redaktionelle Berichterstattung kostenlos. Bildnachweis: Grinity e.U.\n`.replace(/\n/g, '\r\n'));

execFileSync('C:/Windows/System32/tar.exe', ['-a', '-c', '-f', path('presse/blitzchecker-presskit.zip'), '-C', OUT, ...readdirSync(OUT)]);
console.log('Pressekit:', readdirSync(OUT).join(', '));
