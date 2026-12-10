// Exportiert Stormi (app/js/buddy.js) als eigenständige SVG-Dateien für die Website.
// Voraussetzung: npm run serve (Port 5173).   node tools/website-stormi.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const OUT = new URL('../website/src/img/stormi/', import.meta.url);
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const VARIANTS = {
  happy: { mood: 'happy' }, cheer: { mood: 'cheer' }, proud: { mood: 'proud' }, think: { mood: 'think' }, sleepy: { mood: 'sleepy' },
  'cheer-cape': { mood: 'cheer', acc: 'cape' }, crown: { mood: 'proud', acc: 'crown' }, glasses: { mood: 'think', acc: 'glasses' },
  headphones: { mood: 'happy', acc: 'headphones' }, cap: { mood: 'happy', acc: 'cap' },
};

mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
await page.goto(APP + 'icons/icon-192.png');
const svgs = await page.evaluate(async (app, variants) => {
  const { buddySvg } = await import(app + 'js/buddy.js');
  return Object.fromEntries(Object.entries(variants).map(([k, v]) => {
    const el = buddySvg({ ...v, size: 240, animate: false });
    el.removeAttribute('class'); el.removeAttribute('width'); el.removeAttribute('height');
    el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    el.setAttribute('aria-label', 'Stormi, das Blitzchecker-Maskottchen');
    return [k, el.outerHTML];
  }));
}, APP, VARIANTS);
for (const [k, svg] of Object.entries(svgs)) writeFileSync(new URL(`stormi-${k}.svg`, OUT), svg.replace(/ class="[^"]*"/g, ''));
await browser.close();
console.log('Stormi-SVGs:', Object.keys(svgs).join(', '));
