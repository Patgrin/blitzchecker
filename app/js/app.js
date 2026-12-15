// Blitzchecker – Einstieg: Anmeldung, Rollen, Navigation.
import { sb, call, childEmail, clearUrlCache, syncServerTime, authMessage, passwordProblem, withTimeout, patience } from './api.js';
import { h, route, fallback, clearRoutes, dispatch, go, toast, showError, field, action, confirmDialog, currentPath } from './ui.js';
import { kvGet, kvSet, clearAll } from './store.js';
import { initSession, flush } from './session.js';
import { state, loadBase, installHelp } from './views/common.js';
import * as child from './views/child.js';
import * as parent from './views/parent.js';
import { syncPush, detachPush } from './push.js';
import { maybeStartTour } from './tour.js';
import cfg from './config.js';
import { BRAND } from './brand.js';
import { buddySvg } from './buddy.js';
import { applyPlus, recheckExpiredPlus, plusDialog, pausedView } from './plus.js';

export const APP_VERSION = '1.9.17';   // gleiche Nummer wie VERSION in sw.js
/** Textstand der Nutzungsbedingungen, dem bei der Registrierung zugestimmt wird (= „Stand“ auf der Website). Bei inhaltlichen Änderungen anpassen. */
export const TERMS_VERSION = '2026-12-13';
const SITE = 'https://blitzchecker.com';
const AUTH_KEY = 'lernheld-auth';
const EXPIRED = 'Die Anmeldung ist abgelaufen. Bitte neu anmelden.';
const LINK_EXPIRED = 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte unter „Passwort vergessen?“ einen neuen anfordern.';
// Fehler in der Adresse kommen vom Bestätigungslink der Registrierung; Mail-Scanner rufen ihn oft schon vor dem Menschen auf.
const LINK_USED = 'Der Link ist abgelaufen oder wurde schon benutzt. Vielleicht ist deine E-Mail-Adresse bereits bestätigt: Melde dich einfach an. Klappt das nicht, hilft „Passwort vergessen?“.';
const CONFIRMED = 'Deine E-Mail-Adresse ist bestätigt. Melde dich jetzt an und richte deine Familie ein.';
const root = document.getElementById('app');
let cleanup = null;
let navToken = 0;   // zählt Navigationen: eine überholte Ansicht darf weder anzeigen noch ihr Aufräumen verlieren

// ---------------------------------------------------------------------------
window.addEventListener('plus-needed', (e) => plusDialog(e.detail));

/** Rückkehr aus einem E-Mail-Link (Passwort zurücksetzen, E-Mail-Adresse bestätigen) erkennen und die Adresse wieder aufräumen. */
function authReturn() {
  const hp = new URLSearchParams(location.hash.startsWith('#/') ? '' : location.hash.slice(1));
  const qp = new URLSearchParams(location.search);
  const get = (k) => hp.get(k) ?? qp.get(k);
  let ret = null;
  if (get('error') || get('error_code')) ret = { error: true };
  else if (hp.get('type') === 'recovery' && hp.get('access_token') && hp.get('refresh_token')) ret = { recovery: { access_token: hp.get('access_token'), refresh_token: hp.get('refresh_token') } };
  else if (qp.get('type') === 'recovery' && qp.get('token_hash')) ret = { recovery: { token_hash: qp.get('token_hash') } };
  else if (hp.get('type') === 'signup' && hp.get('access_token')) ret = { confirmed: true };
  if (ret) history.replaceState(null, '', location.pathname + '#/');
  return ret;
}

/**
 * Angemeldete Sitzung lesen. Ohne Verbindung (oder bei sehr langsamer) gilt die gespeicherte Anmeldung weiter:
 * ein Verbindungsproblem meldet niemanden ab. Nur eine vom Server abgelehnte Anmeldung gilt als abgelaufen.
 */
async function currentSession() {
  const stored = () => { try { return JSON.parse(localStorage.getItem(AUTH_KEY)); } catch { return null; } };
  const had = !!stored()?.user?.id;
  let session = null;
  // Ist das Zugangs-Token abgelaufen, versucht die Anmelde-Bibliothek ohne Netz bis zu 30 s lang, es zu erneuern → nicht darauf warten
  try { session = (await withTimeout(sb.auth.getSession(), navigator.onLine === false ? 1500 : 6000)).data?.session ?? null; } catch { /* Verbindung */ }
  if (session) return { session };
  const s = stored();
  if (s?.user?.id && s.refresh_token) return { session: s };   // noch gespeichert → nur die Verbindung fehlt
  return { session: null, expired: had };
}

async function boot() {
  registerSW();
  const ret = authReturn();
  if (ret?.error) return showLogin({ mode: 'parent', notice: LINK_USED });
  if (ret?.recovery) {
    const r = ret.recovery;
    let res;
    try { res = r.token_hash ? await sb.auth.verifyOtp({ token_hash: r.token_hash, type: 'recovery' }) : await sb.auth.setSession(r); }
    catch (e) { res = { error: e }; }
    if (res.error || !res.data?.session) return showLogin({ mode: 'parent', notice: authMessage(res.error, LINK_EXPIRED) });
    return showNewPassword();
  }
  const { session, expired } = await currentSession();
  if (!session && ret?.confirmed) return showLogin({ mode: 'parent', notice: CONFIRMED });
  if (!session) return showLogin(expired ? { notice: EXPIRED } : {});
  const uid = session.user.id;
  // Antwortet der Server nicht binnen 4 s (offline, schwaches Netz), startet die App mit dem gespeicherten Stand.
  // Konto und Stammdaten werden gleichzeitig geholt, damit sich die Wartezeiten nicht addieren.
  let who = null;
  const liveWho = call('whoami').then(async (w) => { if (w) await kvSet(`who:${uid}`, w); return w; });
  liveWho.catch(() => {});
  const liveBase = loadBase().then(() => kvSet(`base:${uid}`, { s: state.subjects, m: state.members, r: state.rule }));
  liveBase.catch(() => {});
  const asked = Date.now();
  try { who = await withTimeout(liveWho, patience()); }
  catch (e) {
    if (e.hint === 'AUTH') return logout(EXPIRED);
    if (!e.network) throw e;
    who = await kvGet(`who:${uid}`);
    if (who === undefined) {
      try { who = await liveWho; } catch (e2) { if (e2.hint === 'AUTH') return logout(EXPIRED); throw e2; }
    }
  }
  if (!who) {
    if (session.user.email?.endsWith('.invalid')) { toast('Dieses Kinderkonto ist keiner Familie zugeordnet.', 'error'); return logout(); }
    return showFamilySetup(session.user);
  }
  state.me = who.member; state.family = who.family; applyPlus(who);
  if (await recheckExpiredPlus(who)) await kvSet(`who:${uid}`, { ...who, family: state.family, plus: state.plus });
  const paused = state.plus.member_active === false;
  if (paused && state.me.role !== 'child') { root.replaceChildren(pausedView(logout)); return; }
  try {
    try { await withTimeout(liveBase, Math.max(300, patience() - (Date.now() - asked))); }   // die Anfrage läuft schon seit „asked“
    catch (e) {
      if (!e.network) throw e;
      const b = await kvGet(`base:${uid}`);
      if (b) { state.subjects = b.s; state.members = b.m; state.rule = b.r; } else await liveBase;
    }
  } catch (e) {
    if (!paused) throw e;
    root.replaceChildren(pausedView(logout)); return;
  }
  syncServerTime();
  initSession(uid);
  if (state.me.role === 'child') flush();
  // Pausiertes Kinderkonto: Begonnenes darf noch gestoppt und eingereicht werden, sonst nichts
  if (paused) return showApp({ paused: true });
  showApp();
  syncPush();
  maybeStartTour();
}

// ---------------------------------------------------------------------------
function termsCheck() {
  const box = h('input', { type: 'checkbox' });
  const link = (path, label) => h('a', { href: SITE + path, target: '_blank', rel: 'noopener' }, label);
  const el = h('label', { class: 'check terms' }, box,
    h('span', null, ' Ich akzeptiere die ', link('/nutzungsbedingungen/', 'Nutzungsbedingungen'), '. Die ', link('/datenschutz/', 'Datenschutzerklärung'), ' habe ich zur Kenntnis genommen.'));
  return { el, box, require: () => { if (!box.checked) { box.focus(); throw new Error('Bitte zuerst die Nutzungsbedingungen akzeptieren.'); } } };
}

function showLogin({ mode: startMode = 'child', notice = null } = {}) {
  let mode = startMode;
  let forgotMail = '';
  if (!notice) { try { notice = sessionStorage.getItem('bc-notice'); sessionStorage.removeItem('bc-notice'); } catch { /* Speicher gesperrt */ } }
  const box = h('div', { class: 'login card' });
  const render = () => {
    const tabs = h('div', { class: 'tabs' },
      [['child', 'Ich bin das Kind'], ['parent', 'Eltern'], ['new', 'Neu einrichten']].map(([k, l]) =>
        k === 'new' && !cfg.registrationOpen // gesperrt, bis die Variable REGISTRATION_OPEN gesetzt ist (siehe README)
          ? h('button', { class: 'soon', disabled: true }, l, h('small', null, 'bald'))
          : h('button', { class: mode === k || (k === 'parent' && mode === 'forgot') ? 'on' : '', onclick: () => { mode = k; render(); } }, l)));
    let form;
    if (mode === 'child') {
      const user = h('input', { autocapitalize: 'none', autocomplete: 'username', placeholder: 'Benutzername' });
      const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Passwort' });
      form = h('form', { onsubmit: (e) => e.preventDefault() }, field('Benutzername', user), field('Passwort', pw),
        action('Los geht’s!', async () => {
          if (!user.value.trim() || !pw.value) throw new Error('Bitte Benutzername und Passwort eingeben.');
          const { error } = await sb.auth.signInWithPassword({ email: childEmail(user.value), password: pw.value });
          if (error) throw new Error(/invalid/i.test(error.message) ? 'Benutzername oder Passwort stimmt nicht.' : authMessage(error));
          location.reload();
        }, 'btn primary big', { type: 'submit' }),
        h('p', { class: 'muted small' }, 'Kein Konto oder Passwort vergessen? Frag deine Eltern: Sie legen dein Konto im Elternbereich an und können dir dort (⚙️ Mehr) ein neues Passwort geben.'));
    } else if (mode === 'parent') {
      const email = h('input', { type: 'email', autocomplete: 'email', placeholder: 'E-Mail' });
      const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Passwort' });
      form = h('form', { onsubmit: (e) => e.preventDefault() }, field('E-Mail', email), field('Passwort', pw),
        action('Anmelden', async () => {
          if (!email.value.trim() || !pw.value) throw new Error('Bitte E-Mail und Passwort eingeben.');
          const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
          if (error) throw new Error(authMessage(error));
          location.reload();
        }, 'btn primary big', { type: 'submit' }),
        h('button', { class: 'linklike', type: 'button', onclick: () => { forgotMail = email.value.trim(); mode = 'forgot'; render(); } }, 'Passwort vergessen?'));
    } else if (mode === 'forgot') {
      const email = h('input', { type: 'email', autocomplete: 'email', placeholder: 'E-Mail', value: forgotMail });
      const done = h('p', { class: 'info hidden', role: 'status' });
      form = h('form', { onsubmit: (e) => e.preventDefault() },
        h('p', { class: 'muted' }, 'Für Eltern: Wir schicken einen Link, über den sich ein neues Passwort festlegen lässt.'),
        field('E-Mail (Elternteil)', email),
        action('Link senden', async () => {
          const mail = email.value.trim();
          if (!mail.includes('@')) throw new Error('Bitte die E-Mail-Adresse des Elternkontos eingeben. Kinderkonten haben keine E-Mail: Ihr Passwort setzen die Eltern im Elternbereich unter ⚙️ Mehr.');
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error('Bitte eine gültige E-Mail-Adresse eingeben.');
          if (!navigator.onLine) throw new Error('Keine Verbindung zum Server. Bitte später erneut versuchen.');
          // Immer dieselbe Antwort, egal ob es das Konto gibt – sonst ließe sich hier ausprobieren, wer registriert ist.
          try {
            const { error } = await sb.auth.resetPasswordForEmail(mail, { redirectTo: location.origin + location.pathname });
            if (error) console.warn('Passwort-Link', error.message);
          } catch (e) { console.warn('Passwort-Link', e); }
          done.textContent = 'Wenn es zu dieser Adresse ein Elternkonto gibt, ist jetzt eine E-Mail mit einem Link unterwegs. Der Link gilt nur kurze Zeit und nur einmal. Keine E-Mail bekommen? Bitte im Spam-Ordner nachsehen und es nach ein paar Minuten noch einmal versuchen.';
          done.classList.remove('hidden');
        }, 'btn primary big', { type: 'submit' }),
        done,
        h('button', { class: 'linklike', type: 'button', onclick: () => { mode = 'parent'; render(); } }, 'Zurück zur Anmeldung'),
        h('p', { class: 'muted small' }, 'Passwort eines Kindes vergessen? Das setzen die Eltern im Elternbereich unter ⚙️ Mehr neu.'));
    } else {
      const email = h('input', { type: 'email', autocomplete: 'email' });
      const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
      const pw2 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
      const terms = termsCheck();
      form = h('form', { onsubmit: (e) => e.preventDefault() },
        h('p', { class: 'muted' }, 'Für Eltern: Familie anlegen. Das Kinderkonto legt ihr danach im Elternbereich an (ohne E-Mail).'),
        field('E-Mail (Elternteil)', email), field('Passwort (mind. 8 Zeichen)', pw), field('Passwort wiederholen', pw2), terms.el,
        action('Konto erstellen', async () => {
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) { email.focus(); throw new Error('Bitte eine gültige E-Mail-Adresse eingeben.'); }
          const problem = passwordProblem(pw.value);
          if (problem) { pw.focus(); throw new Error(problem); }
          if (pw.value !== pw2.value) { pw2.focus(); throw new Error('Die beiden Passwörter stimmen nicht überein.'); }
          terms.require();
          const { data, error } = await sb.auth.signUp({ email: email.value.trim(), password: pw.value,
            options: { data: { terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() } } });
          if (error) throw new Error(authMessage(error));
          if (!data.session) { toast('Bitte die E-Mail-Adresse bestätigen (Link in der E-Mail) und danach anmelden.', 'info', 8000); mode = 'parent'; render(); return; }
          location.reload();
        }, 'btn primary big', { type: 'submit' }));
    }
    const title = { child: 'Hallo! Melde dich an.', parent: 'Anmelden als Elternteil', forgot: 'Passwort vergessen?', new: 'Familie neu einrichten' }[mode];
    box.replaceChildren(h('h2', null, title), tabs, notice ? h('p', { class: 'info', role: 'status' }, notice) : null, form);
  };
  render();
  const site = SITE;
  root.replaceChildren(h('main', { class: 'login-page' },
    h('section', { class: 'login-intro' },
      h('div', { class: 'login-brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 44, height: 44 }), h('span', null, 'Blitz', h('b', null, 'checker'))),
      h('div', { class: 'login-hero' },
        buddySvg({ mood: 'cheer', size: 170 }),
        h('div', null,
          h('p', { class: 'login-slogan' }, 'Lernen lohnt sich.'),
          h('p', { class: 'login-lead' }, `Lernzeit sammeln, Punkte holen, Belohnungen einlösen – mit ${BRAND.buddy}, deinem Lern-Buddy.`))),
      h('ul', { class: 'login-points' },
        h('li', null, '⏱️ Lernzeit mit dem Timer erfassen'),
        h('li', null, '🏆 Extra-Punkte für gute Noten'),
        h('li', null, '🎁 Punkte gegen Belohnungen tauschen'))),
    h('section', { class: 'login-side' }, box, installHelp(),
      h('nav', { class: 'login-links' },
        h('a', { href: site + '/', target: '_blank', rel: 'noopener' }, 'Was ist Blitzchecker?'),
        h('a', { href: site + '/faq/', target: '_blank', rel: 'noopener' }, 'Hilfe'),
        h('a', { href: site + '/impressum/', target: '_blank', rel: 'noopener' }, 'Impressum'),
        h('a', { href: site + '/datenschutz/', target: '_blank', rel: 'noopener' }, 'Datenschutz'),
        h('a', { href: site + '/nutzungsbedingungen/', target: '_blank', rel: 'noopener' }, 'Nutzungsbedingungen'),
        h('a', { href: site + '/erstattung/', target: '_blank', rel: 'noopener' }, 'Erstattung & Widerruf')))));
}

/** Nach dem Link aus der E-Mail: neues Passwort festlegen (die Sitzung aus dem Link ist schon aktiv). */
function showNewPassword() {
  const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  root.replaceChildren(h('main', { class: 'center-page' }, h('form', { class: 'card login', onsubmit: (e) => e.preventDefault() },
    h('h1', null, 'Neues Passwort festlegen'),
    field('Neues Passwort (mind. 8 Zeichen)', pw), field('Neues Passwort wiederholen', pw2),
    action('Passwort speichern', async () => {
      const problem = passwordProblem(pw.value);
      if (problem) { pw.focus(); throw new Error(problem); }
      if (pw.value !== pw2.value) { pw2.focus(); throw new Error('Die beiden Passwörter stimmen nicht überein.'); }
      const { error } = await sb.auth.updateUser({ password: pw.value });
      // „same_password“: das gewünschte Passwort gilt bereits – kein Grund für eine Fehlermeldung
      if (error && error.code !== 'same_password') throw new Error(authMessage(error, 'Das Passwort konnte nicht gespeichert werden. Bitte einen neuen Link anfordern.'));
      try { sessionStorage.setItem('bc-toast', 'Neues Passwort gespeichert.'); } catch { /* Speicher gesperrt */ }
      location.reload();
    }, 'btn primary big', { type: 'submit' }),
    h('button', { class: 'btn ghost', type: 'button', onclick: logout }, 'Abbrechen'))));
  pw.focus();
}

function showFamilySetup(user) {
  const fname = h('input', { value: 'Familie', maxlength: 80 });
  const name = h('input', { placeholder: 'z. B. Mama, Papa, Vorname', maxlength: 40 });
  // Zustimmung schon bei der Registrierung gegeben? Sonst (älteres Konto) hier einholen.
  const accepted = user?.user_metadata?.terms_version || null;
  const terms = accepted ? null : termsCheck();
  root.replaceChildren(h('main', { class: 'center-page' }, h('div', { class: 'card login' },
    h('h1', null, 'Familie einrichten'),
    field('Name der Familie', fname), field('Name des Elternteils (so sieht ihn das Kind)', name), terms?.el,
    action('Weiter', async () => {
      if (!fname.value.trim()) { fname.focus(); throw new Error('Bitte einen Namen für die Familie angeben.'); }
      if (!name.value.trim()) { name.focus(); throw new Error('Bitte den Namen des Elternteils angeben.'); }
      terms?.require();
      await call('create_family', { p_family_name: fname.value.trim(), p_display_name: name.value.trim() });
      // Zustimmung mit Serverzeit und Textstand festhalten (ein älterer Server kennt das noch nicht → dann bleibt es beim Vermerk am Konto)
      await call('accept_terms', { p_version: accepted ?? TERMS_VERSION }).catch((e) => console.warn('accept_terms', e.message));
      location.hash = '#/verwaltung'; location.reload();
    }, 'btn primary big'),
    h('button', { class: 'btn ghost', onclick: logout }, 'Abmelden'))));
}

// ---------------------------------------------------------------------------
function showApp({ paused = false } = {}) {
  const isChild = state.me.role === 'child';
  let view = h('main', { id: 'view', class: 'view' });
  const nav = h('nav', { class: 'tabbar' });
  if (paused) nav.classList.add('hidden');
  const items = paused ? [] : isChild
    ? [['#/', '🏠', 'Start'], ['#/termine', '📅', 'Termine'], ['#/verlauf', '📚', 'Verlauf'], ['#/leistungen', '🏆', 'Leistungen'], ['#/shop', '🎁', 'Shop'], ['#/konto', '💰', 'Konto']]
    : [['#/', '✅', 'Prüfen'], ['#/auszahlungen', '🎁', 'Wünsche'], ['#/termine', '📅', 'Termine'], ['#/buchungen', '📒', 'Buchungen'], ['#/uebersicht', '📊', 'Übersicht'], ['#/verwaltung', '⚙️', 'Mehr']];
  nav.replaceChildren(...items.map(([href, ico, label]) => h('a', { href, 'data-path': href.slice(1) }, h('span', { class: 'ico' }, ico), h('span', null, label))));
  const net = h('span', { class: 'net' });
  const updNet = () => { net.textContent = navigator.onLine ? '' : 'offline'; net.classList.toggle('off', !navigator.onLine); };
  window.addEventListener('online', updNet); window.addEventListener('offline', updNet); updNet();
  const header = h('header', { class: 'topbar' },
    h('a', { class: 'brand', href: '#/' }, h('img', { src: 'icons/icon-192.png', alt: '' }), BRAND.app),
    net,
    h('span', { class: 'who' }, state.me.display_name),
    h('button', { class: 'mini', title: 'Abmelden', 'aria-label': 'Abmelden', onclick: async () => { if (await confirmDialog('Abmelden? Lokale Daten dieses Kontos werden vom Gerät entfernt.', { ok: 'Abmelden' })) logout(); } }, '⎋'));
  root.replaceChildren(header, view, nav);
  document.body.classList.toggle('parent-mode', !isChild);

  const mount = (fn) => async (params) => {
    const token = ++navToken;
    if (cleanup) { try { cleanup(); } catch { /* */ } cleanup = null; }
    const path = currentPath();
    for (const a of nav.querySelectorAll('a')) a.classList.toggle('on', a.dataset.path === path || (a.dataset.path !== '/' && path.startsWith(a.dataset.path.slice(0, -2))));
    // Jede Navigation bekommt ihre eigene Fläche. Lädt eine frühere Ansicht noch, zeichnet sie nur noch in ihre
    // abgehängte Fläche und kann die aktuelle Seite nicht mehr überschreiben.
    const stage = h('main', { id: 'view', class: 'view' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    view.replaceWith(stage); view = stage;
    window.scrollTo(0, 0);
    try {
      const c = await fn(stage, params);
      if (token !== navToken) { if (typeof c === 'function') { try { c(); } catch { /* */ } } return; }   // überholt: sofort aufräumen
      if (typeof c === 'function') cleanup = c;
    } catch (e) {
      if (token !== navToken) return;
      console.error(e);
      stage.replaceChildren(h('section', { class: 'card warn' }, h('b', null, e.network ? 'Keine Verbindung.' : 'Fehler: '), e.network ? ' Diese Ansicht braucht eine Internetverbindung. Eine laufende Lerneinheit bleibt auf dem Gerät gespeichert.' : e.message,
        h('div', null, h('button', { class: 'btn primary', onclick: () => dispatch() }, 'Erneut versuchen'))));
      if (e.hint === 'AUTH') logout(EXPIRED);
    }
  };

  clearRoutes();
  if (paused) {
    route('/', mount((v) => child.childPausedHome(v, { onEmpty: () => { clearRoutes(); root.replaceChildren(pausedView(logout)); } })));
    route('/einheit/:id', mount(child.childSession));
  } else if (isChild) {
    route('/', mount(child.childHome));
    route('/einheit/:id', mount(child.childSession));
    route('/verlauf', mount(child.childHistory));
    route('/termine', mount((v) => child.calendarView(v)));
    route('/termin/:id', mount((v, p) => child.examPage(v, p)));
    route('/leistungen', mount(child.childAchievements));
    route('/leistung/:id', mount(child.achievementForm));
    route('/konto', mount(child.childWallet));
    route('/shop', mount(child.childShop));
  } else {
    route('/', mount(parent.parentReview));
    route('/auszahlungen', mount(parent.parentPayouts));
    route('/buchungen', mount(parent.parentLedger));
    route('/termine', mount(parent.parentCalendar));
    route('/termin/:id', mount(parent.parentExam));
    route('/uebersicht', mount(parent.parentOverview));
    route('/verwaltung', mount((v) => parent.parentAdmin(v, { onLogout: logout })));
  }
  fallback(() => go('#/'));
  dispatch();
  try { const t = sessionStorage.getItem('bc-toast'); if (t) { sessionStorage.removeItem('bc-toast'); toast(t, 'ok'); } } catch { /* Speicher gesperrt */ }
}

// ---------------------------------------------------------------------------
/** Abmelden. Mit Hinweistext (z. B. „Anmeldung abgelaufen“) erscheint dieser danach auf der Anmeldeseite. */
async function logout(notice) {
  const limit = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);   // nichts darf das Abmelden aufhalten
  clearRoutes();   // keine Ansicht mehr laden, während die Anmeldung endet
  try { await limit(detachPush(), 4000); } catch { /* */ }
  try { await limit(sb.auth.signOut(), 5000); } catch { /* offline */ }
  // sensible lokale Daten des bisherigen Kontos entfernen
  try { await limit(clearAll(), 4000); } catch { /* */ }
  for (const k of Object.keys(localStorage)) if (k.startsWith('lh-') || k.startsWith('lernheld') || k.startsWith('sb-')) localStorage.removeItem(k);
  sessionStorage.clear();
  if (typeof notice === 'string') { try { sessionStorage.setItem('bc-notice', notice); } catch { /* Speicher gesperrt */ } }
  clearUrlCache();
  location.hash = '#/';
  location.reload();
}

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'navigate' && e.data.hash) go(e.data.hash); });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'activated' && hadController) toast('Neue Version geladen. Laufende Lerneinheiten bleiben erhalten.');
      });
    });
  }).catch((e) => console.warn('SW', e));
}

sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && state.me) location.reload(); });
boot().catch((e) => { showError(e); root.replaceChildren(h('main', { class: 'center-page' }, h('div', { class: 'card warn' }, 'Start fehlgeschlagen: ', e.message, h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Neu laden')))); });
