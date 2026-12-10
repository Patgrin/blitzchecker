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
