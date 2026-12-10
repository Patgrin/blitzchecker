// Erzeugt Vorschaubild (og.png, 1200×630), Logo und Favicons für die Website aus Stormi und den Screenshots.
//   node tools/website-assets.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SRC = new URL('../website/src/', import.meta.url);
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const svg = (k) => readFileSync(new URL(`img/stormi/stormi-${k}.svg`, SRC), 'utf8');
const font = pathToFileURL(new URL('fonts/fredoka.woff2', SRC).pathname.replace(/^\/(\w:)/, '$1')).href;
const shot = pathToFileURL(new URL('img/screens/kind-start.webp', SRC).pathname.replace(/^\/(\w:)/, '$1')).href;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--allow-file-access-from-files'] });
const page = await browser.newPage();

async function render(html, w, h, file, { transparent = false } = {}) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  const tmp = join(tmpdir(), 'blitzchecker-asset.html');
  writeFileSync(tmp, `<!DOCTYPE html><style>@font-face{font-family:F;src:url(${font})}html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;${transparent ? 'background:transparent' : ''}}</style>${html}`);
  await page.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  writeFileSync(new URL(file, SRC), await page.screenshot({ type: 'png', omitBackground: transparent }));
  console.log('🖼️', file);
}

await render(`<div style="position:relative;width:1200px;height:630px;background:#097d97;font-family:F;color:#fff;overflow:hidden">
  <div style="position:absolute;left:70px;top:70px;width:640px">
    <div style="display:inline-block;background:#ffb51b;color:#091125;border:4px solid #091125;border-radius:99px;padding:10px 22px;font-size:28px;font-weight:600;box-shadow:5px 5px 0 #091125">⚡ Blitzchecker</div>
    <div style="font-size:92px;font-weight:700;line-height:1.02;margin-top:34px;text-shadow:5px 5px 0 #091125">Lernen<br><span style="color:#ffb51b">lohnt sich.</span></div>
    <div style="font-size:34px;font-weight:500;line-height:1.3;margin-top:26px;color:#e6f6f9">Die Lern-App mit Belohnungs­system für Kinder &amp; Eltern</div>
  </div>
  <div style="position:absolute;right:90px;top:46px;width:300px;height:650px;border:12px solid #091125;border-radius:48px;background:#091125;overflow:hidden;transform:rotate(5deg);box-shadow:14px 14px 0 rgba(9,17,37,.35)">
    <img src="${shot}" style="width:100%;border-radius:36px"></div>
  <div style="position:absolute;left:640px;bottom:-14px;width:250px;filter:drop-shadow(8px 10px 0 rgba(9,17,37,.35))">${svg('cheer')}</div>
</div>`, 1200, 630, 'img/og.png');

// Logo/App-Symbol: Stormi auf Gelb (wie das App-Icon)
copyFileSync(new URL('../../app/icons/icon-192.png', SRC), new URL('img/logo.png', SRC));
copyFileSync(new URL('../../app/icons/icon-512.png', SRC), new URL('img/logo-512.png', SRC));
copyFileSync(new URL('../../app/icons/apple-touch-icon.png', SRC), new URL('img/apple-touch-icon.png', SRC));
const tile = (size) => `<div style="width:${size}px;height:${size}px;background:#ffb51b;border-radius:${size * 0.22}px;display:grid;place-items:center;overflow:hidden">
  <div style="width:${size * 0.98}px;margin-top:${size * 0.06}px">${svg('happy')}</div></div>`;
await render(tile(32), 32, 32, 'img/favicon-32.png', { transparent: true });
// SVG-Favicon: Stormi auf gelbem Quadrat
const inner = svg('happy').replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
writeFileSync(new URL('favicon.svg', SRC), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="26" fill="#ffb51b"/><g transform="translate(2 6)">${inner}</g></svg>`);
await browser.close();
