// Blitzchecker-Website: Menü, sanftes Einblenden, Kontaktformular (öffnet das E-Mail-Programm – kein Server, keine Speicherung).
document.documentElement.classList.add('js');

const head = document.getElementById('kopf');
const btn = head?.querySelector('.menu-btn');
btn?.addEventListener('click', () => {
  const open = head.classList.toggle('open');
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', open ? 'Menü schließen' : 'Menü öffnen');
});
head?.querySelectorAll('.nav a').forEach((a) => a.addEventListener('click', () => {
  head.classList.remove('open'); btn?.setAttribute('aria-expanded', 'false');
}));

if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
} else document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in'));

const form = document.getElementById('kontaktformular');
form?.addEventListener('submit', (e) => {
  e.preventDefault();
  const d = new FormData(form);
  const subject = `[Blitzchecker] ${d.get('thema')}`;
  const body = `${d.get('nachricht')}\n\n– ${d.get('name') || 'ohne Namen'}`;
  location.href = `mailto:contact@grinity.eu?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
});

// Seite /app/: Gerät erkennen und die passende Anleitung zeigen. Alles bleibt im Browser, nichts wird gesendet.
const start = document.getElementById('app-start');
if (start) {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPad meldet sich als Mac
  const android = /Android/i.test(ua);
  const os = ios ? 'ios' : android ? 'android' : 'pc';
  // Browser innerhalb anderer Apps (Instagram, TikTok, Facebook …) können keine Web-App installieren
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|BytedanceWebview|Snapchat|Pinterest|LinkedInApp|GSA\//i.test(ua) || (android && /; wv\)/.test(ua));
  const cards = [...start.querySelectorAll('[data-os]')];
  const all = document.getElementById('alle-geraete');
  for (const c of cards) c.hidden = c.dataset.os !== os;
  all.hidden = false;
  all.addEventListener('click', () => { for (const c of cards) c.hidden = false; all.hidden = true; });
  document.getElementById('geraet-text').textContent = { ios: 'So kommt Blitzchecker auf dein iPhone oder iPad. Kostenlos, ohne App Store.',
    android: 'So kommt Blitzchecker auf dein Android-Gerät. Kostenlos, ohne Play Store.', pc: 'Kostenlos am Computer, am Handy oder am Tablet. Ohne App Store.' }[os];
  if (inApp && os !== 'pc') {
    document.getElementById('inapp').hidden = false;
    document.getElementById('inapp-browser').textContent = ios ? 'Safari' : 'Chrome';
  }
  const copy = document.getElementById('link-kopieren');
  copy.addEventListener('click', async () => {
    const link = location.origin + '/app/';
    try { await navigator.clipboard.writeText(link); copy.textContent = 'Link kopiert ✓'; } catch { copy.textContent = link.replace('https://', ''); }
  });
}
