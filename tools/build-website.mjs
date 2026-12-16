// Baut die Blitzchecker-Website (statisch, ohne Abhängigkeiten): website/src → website/dist
//   node tools/build-website.mjs            (SITE_URL / APP_LINK optional überschreiben)
//   node tools/build-website.mjs --serve    (zusätzlich Vorschau auf http://localhost:5180)
// Seiten liegen in website/src/pages/**.html und beginnen mit <!--meta { …JSON… }-->.
// Platzhalter in Seiten und Textdateien: {{SITE}} (ohne Schrägstrich am Ende), {{APP}} (Adresse der App).
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'website');
const SRC = join(ROOT, 'src'), OUT = join(ROOT, 'dist');
const SITE = (process.env.SITE_URL ?? 'https://blitzchecker.com').replace(/\/$/, '');
const APP = process.env.APP_LINK ?? 'https://blitzchecker.grinity.eu/';
// Solange false: Startknöpfe ausgegraut („Bald verfügbar“), Hinweise bei <!--SOON--> sichtbar. „App öffnen“ bleibt für bestehende Konten.
const REGISTRATION_OPEN = true;
const SOON = '<p class="soon-note"><strong>Neue Familien können sich bald registrieren.</strong> Schon ein Konto? <a href="{{APP}}" data-app>App öffnen</a></p>';
const gate = (s) => REGISTRATION_OPEN ? s.replaceAll('<!--SOON-->', '') : s.replaceAll('<!--SOON-->', SOON)
  .replace(/<a class="btn big[^"]*" href="\{\{APP\}\}" data-app>[\s\S]*?<\/a>/g, '<span class="btn big soon">Bald verfügbar</span>');
const FOUNDER = 'Patrick Limper';
const ORG = {
  name: 'Grinity e.U.', email: 'contact@grinity.eu', street: 'Brucknerstraße 7', zip: '4690', city: 'Schwanenstadt', country: 'AT',
};

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const fill = (s) => s.replaceAll('{{SITE}}', SITE).replaceAll('{{APP}}', APP).replaceAll('{{YEAR}}', String(new Date().getFullYear()));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// Statische Dateien kopieren (Textdateien mit Platzhaltern)
const hashes = {};
for (const file of walk(SRC)) {
  const rel = relative(SRC, file).replaceAll('\\', '/');
  if (rel.startsWith('pages/')) continue;
  const dest = join(OUT, rel);
  mkdirSync(dirname(dest), { recursive: true });
  if (!rel.startsWith('presse/') && ['.txt', '.xml', '.css', '.js', '.json', '.webmanifest'].includes(extname(file))) {
    const text = fill(readFileSync(file, 'utf8').replaceAll('{{REG}}', REGISTRATION_OPEN ? 'offen, kostenlos' : 'öffnet bald; bestehende Konten können sich anmelden'));
    writeFileSync(dest, text);
    hashes[rel] = createHash('sha1').update(text).digest('hex').slice(0, 8);
  } else copyFileSync(file, dest);
}
const v = (rel) => `/${rel}?v=${hashes[rel]}`;

// Gemeinsame Bausteine
const NAV = [
  ['/#funktionen', 'Funktionen'], ['/#so-gehts', 'So geht’s'], ['/#warum-blitzchecker', 'Vergleich'], ['/ratgeber/', 'Ratgeber'], ['/#preise', 'Preise'], ['/faq/', 'FAQ'], ['/kontakt/', 'Kontakt'],
];
const ICON_MENU = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" stroke="#091125" stroke-width="2.6" stroke-linecap="round"/></svg>';
const header = (path) => `
<a class="skip" href="#inhalt">Zum Inhalt springen</a>
<header class="site-head" id="kopf"><div class="wrap">
  <a class="logo" href="/" aria-label="Blitzchecker – zur Startseite"><img src="/img/logo.png" alt="" width="44" height="44"><span>Blitz<b>checker</b></span></a>
  <button class="menu-btn" type="button" aria-expanded="false" aria-controls="hauptmenue" aria-label="Menü öffnen">${ICON_MENU}</button>
  <nav class="nav" id="hauptmenue" aria-label="Hauptmenü">
    ${NAV.map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`).join('\n    ')}
    <a class="btn" href="{{APP}}" data-app>App öffnen</a>
  </nav>
</div></header>`;
const footer = () => `
<footer class="site-foot"><div class="wrap">
  <div class="foot-grid">
    <div class="foot-brand"><img src="/img/stormi/stormi-happy.svg" alt="" width="84" height="84" loading="lazy">
      <div><strong>Blitzchecker</strong><p>Lernen lohnt sich. Die Lern- und Belohnungs-App für Familien – mit Stormi, dem Lern-Buddy.</p></div></div>
    <div><h2>App</h2><ul>
      <li><a href="/#funktionen">Funktionen</a></li><li><a href="/#so-gehts">So funktioniert’s</a></li>
      <li><a href="/#installieren">Installieren</a></li><li><a href="{{APP}}" data-app>App öffnen</a></li></ul></div>
    <div><h2>Wissen</h2><ul>
      <li><a href="/ratgeber/">Ratgeber</a></li><li><a href="/ratgeber/belohnungssystem-lernen/">Belohnungssystem fürs Lernen</a></li>
      <li><a href="/ratgeber/handyzeit-als-belohnung/">Handyzeit als Belohnung</a></li><li><a href="/faq/">Häufige Fragen</a></li></ul></div>
    <div><h2>Über uns</h2><ul>
      <li><a href="/ueber-uns/">Unsere Geschichte</a></li><li><a href="/kontakt/">Kontakt</a></li><li><a href="/presse/">Presse</a></li><li><a href="/impressum/">Impressum</a></li><li><a href="/datenschutz/">Datenschutz</a></li><li><a href="/nutzungsbedingungen/">Nutzungsbedingungen</a></li><li><a href="/erstattung/">Erstattung &amp; Widerruf</a></li></ul></div>
  </div>
  <div class="foot-bottom"><span>© {{YEAR}} Grinity e.U. · Schwanenstadt, Österreich</span><span>Ohne Werbung · Ohne Tracking · Server in der EU</span></div>
</div></footer>`;

function jsonLd(meta, path) {
  const url = SITE + path;
  const graph = [];
  if (meta.crumbs) {
    graph.push({ '@type': 'BreadcrumbList', itemListElement: [['Startseite', '/'], ...meta.crumbs].map(([name, p], i) => ({
      '@type': 'ListItem', position: i + 1, name, item: SITE + p })) });
  }
  for (const s of meta.schema ?? []) {
    if (s === 'org') graph.push({ '@type': 'Organization', '@id': `${SITE}/#org`, name: ORG.name, url: SITE + '/', email: ORG.email, logo: `${SITE}/img/logo-512.png`,
      founder: { '@type': 'Person', '@id': `${SITE}/#founder`, name: FOUNDER },
      address: { '@type': 'PostalAddress', streetAddress: ORG.street, postalCode: ORG.zip, addressLocality: ORG.city, addressCountry: ORG.country } });
    else if (s === 'website') graph.push({ '@type': 'WebSite', '@id': `${SITE}/#website`, url: SITE + '/', name: 'Blitzchecker', inLanguage: 'de', publisher: { '@id': `${SITE}/#org` } });
    else if (s === 'app') graph.push({ '@type': 'SoftwareApplication', '@id': `${SITE}/#app`, name: 'Blitzchecker', alternateName: 'Blitzchecker – Lernen lohnt sich',
      applicationCategory: 'EducationalApplication', applicationSubCategory: 'Lernmotivation & Belohnungssystem',
      operatingSystem: 'iOS, iPadOS, Android, Windows, macOS (Web-App/PWA im Browser)', url: APP, inLanguage: 'de',
      description: meta.appDescription, image: `${SITE}/img/og.png`,
      screenshot: ['kind-start', 'kind-shop', 'eltern-pruefen'].map((n) => `${SITE}/img/screens/${n}.webp`),
      featureList: meta.features,
      offers: [{ '@type': 'Offer', name: 'Gratis', price: '0', priceCurrency: 'EUR' },
        { '@type': 'Offer', name: 'Plus (monatlich)', price: '4.99', priceCurrency: 'EUR' },
        { '@type': 'Offer', name: 'Plus (jährlich)', price: '39.99', priceCurrency: 'EUR' }], // PRÜFEN: mit Paddle-Preisen abgleichen
      publisher: { '@id': `${SITE}/#org` } });
    else if (s === 'faq') graph.push({ '@type': 'FAQPage', mainEntity: meta.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
    else if (s === 'article') graph.push({ '@type': 'Article', headline: meta.h1 ?? meta.title, description: meta.description, inLanguage: 'de',
      datePublished: meta.published, dateModified: meta.modified ?? meta.published, mainEntityOfPage: url, image: `${SITE}/img/og.png`,
      author: { '@type': 'Person', '@id': `${SITE}/#founder`, name: FOUNDER, url: `${SITE}/ueber-uns/` }, publisher: { '@id': `${SITE}/#org` } });
    else if (s === 'about') graph.push({ '@type': 'AboutPage', url, name: meta.title, about: { '@id': `${SITE}/#org` }, mainEntity: { '@id': `${SITE}/#founder` } },
      { '@type': 'Person', '@id': `${SITE}/#founder`, name: FOUNDER, jobTitle: 'Gründer', worksFor: { '@id': `${SITE}/#org` }, url: `${SITE}/ueber-uns/` });
    else if (s === 'contact') graph.push({ '@type': 'ContactPage', url, name: meta.title, about: { '@id': `${SITE}/#org` } });
  }
  if (meta.schema?.length && !meta.schema.includes('org')) graph.push({ '@type': 'Organization', '@id': `${SITE}/#org`, name: ORG.name, url: SITE + '/' });
  return graph.length ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}</script>` : '';
}

// FAQ-Abschnitte aus meta.faq erzeugen: <!--FAQ--> bzw. <!--FAQ:start:ende-->
const faqHtml = (items) => `<div class="faq">${items.map(([q, a]) => `
  <details><summary>${q}</summary><div class="a">${a.split('\n\n').map((p) => `<p>${p}</p>`).join('')}</div></details>`).join('')}
</div>`;

function layout(meta, body, path) {
  const url = SITE + path;
  const title = meta.title, desc = meta.description;
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${meta.noindex ? '<meta name="robots" content="noindex">' : '<meta name="robots" content="index, follow, max-image-preview:large">'}
${meta.noindex ? '' : `<link rel="canonical" href="${url}">`}
<meta name="theme-color" content="#097d97">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/img/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
<link rel="preload" href="/fonts/fredoka.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${v('css/site.css')}">
<meta property="og:type" content="${meta.schema?.includes('article') ? 'article' : 'website'}">
<meta property="og:site_name" content="Blitzchecker">
<meta property="og:locale" content="de_AT">
<meta property="og:title" content="${esc(meta.ogTitle ?? title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/img/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Blitzchecker – Lernen lohnt sich. Stormi, der Lern-Buddy, neben der App auf dem Handy.">
<meta name="twitter:card" content="summary_large_image">
${jsonLd(meta, path)}
</head>
<body>
${header(path)}
<main id="inhalt">
${body}
</main>
${footer()}
<script src="${v('js/site.js')}" defer></script>
</body>
</html>
`;
}

const pages = [];
for (const file of walk(join(SRC, 'pages'))) {
  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^<!--meta\s*([\s\S]*?)-->\s*/);
  if (!m) throw new Error(`Meta-Kopf fehlt: ${file}`);
  const meta = JSON.parse(m[1]);
  const rel = relative(join(SRC, 'pages'), file).replaceAll('\\', '/');
  const path = rel === 'index.html' ? '/' : rel === '404.html' ? '/404.html' : '/' + rel.replace(/(index)?\.html$/, '').replace(/\/?$/, '/');
  let body = raw.slice(m[0].length);
  body = body.replace(/<!--FAQ(?::(\d+):(\d+))?-->/g, (_, a, b) => faqHtml(a ? meta.faq.slice(+a, +b) : meta.faq));
  // Interne Notizen (<!-- PRÜFEN … -->) bleiben in der Quelle und kommen nicht auf die Website
  const html = fill(gate(layout(meta, body, path))).replace(/[ \t]*<!--[\s\S]*?-->[ \t]*(?:\r?\n)?/g, '');
  const dest = path === '/404.html' ? join(OUT, '404.html') : join(OUT, path, 'index.html');
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, html);
  pages.push({ path, meta });
}

// Sitemap
const today = new Date().toISOString().slice(0, 10);
const sm = pages.filter((p) => !p.meta.noindex).sort((a, b) => a.path.localeCompare(b.path)).map((p) =>
  `  <url><loc>${SITE}${p.path}</loc><lastmod>${p.meta.modified ?? p.meta.published ?? today}</lastmod></url>`).join('\n');
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sm}\n</urlset>\n`);
if (process.env.CNAME) writeFileSync(join(OUT, 'CNAME'), process.env.CNAME + '\n');
writeFileSync(join(OUT, '.nojekyll'), '');
console.log(`Website gebaut: ${pages.length} Seiten → ${OUT} (SITE=${SITE})`);

if (process.argv.includes('--serve')) {
  const { createServer } = await import('node:http');
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.webp': 'image/webp', '.zip': 'application/zip', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
  createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.includes('..')) return res.writeHead(400).end();
    let f = join(OUT, p);
    try { if (statSync(f).isDirectory()) f = join(f, 'index.html'); res.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f)); }
    catch { res.writeHead(404, { 'Content-Type': types['.html'] }).end(readFileSync(join(OUT, '404.html'))); }
  }).listen(5180, () => console.log('Vorschau: http://localhost:5180'));
}
