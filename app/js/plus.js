// Blitzchecker Plus: Status, Hinweise und Kauf (RevenueCat Web SDK mit Paddle als Zahlungsabwicklung).
// Kaufen können nur Eltern. Das Abo gehört der Familie (RevenueCat-App-User-ID = families.id).
// Das Kind sieht nie Preise oder Kaufknöpfe.
import cfg from './config.js';
import { sb, call } from './api.js';
import { h, modal, toast, showError } from './ui.js';
import { state } from './views/common.js';
import { fmtDate } from './lib/dates.js';
import { needsPlusCheck } from './lib/plus-check.js';

export const PLUS_FEATURES = [
  ['👫', 'Mehrere Kinder', 'Für Geschwister – jedes Kind mit eigenem Konto, eigenen Punkten und eigenem Stormi.'],
  ['👨‍👩‍👧', 'Zweiter Elternteil', 'Beide Eltern prüfen, geben frei und vergeben Bonuspunkte.'],
  ['📅', 'Lernplan für Prüfungen', 'Schularbeiten und Tests eintragen – Blitzchecker plant die Vorbereitung und erinnert rechtzeitig.'],
  ['💶', 'Taschengeld', 'Punkte auf Wunsch auch als Taschengeld auszahlen – mit eigener Umrechnung.'],
  ['📊', 'Monatsübersicht & Export', 'Lernzeit je Tag und je Prüfung, Buchungen und Lernverlauf als CSV.'],
  ['🔍', 'Foto-Vergleich', 'Nachweise mit früheren Einheiten im selben Fach vergleichen.'],
];

export const isPlus = () => !!state.plus?.active;
export const plusReady = () => !!cfg.revenuecatKey;

/** Plus-Status aus whoami übernehmen. Ohne Plus gilt Taschengeld als ausgeschaltet. */
export function applyPlus(who) {
  // Server ohne Plus-Migration kennt keine Grenzen → alles freigeschaltet lassen (sicher bei App-vor-DB-Deploy)
  state.plus = who?.plus ?? { active: true, forever: true, member_active: true };
  if (state.family && !state.plus.active) state.family.payout_enabled = false;
}

export async function refreshPlus() {
  const who = await call('whoami');
  state.family = who.family; applyPlus(who);
  return state.plus;
}

/**
 * Sicherheitsnetz beim Start: Plus abgelaufen → einmal bei RevenueCat nachfragen, falls die Verlängerung nicht gemeldet wurde.
 * Höchstens 5 s, Fehler bleiben still. Liefert true, wenn Plus dadurch wieder aktiv ist.
 */
export async function recheckExpiredPlus(who) {
  const key = `plus-check:${state.family.id}`;
  let last = 0;
  try { last = Number(localStorage.getItem(key)) || 0; } catch { /* Speicher gesperrt */ }
  const now = Date.now();
  if (!needsPlusCheck(who?.plus, last, now)) return false;
  try { localStorage.setItem(key, String(now)); } catch { /* egal */ }
  const ask = async () => {
    const res = await sb.functions.invoke('billing', { body: { action: 'sync' } });
    if (!res.error) await refreshPlus();
  };
  try { await Promise.race([ask(), new Promise((r) => setTimeout(r, 5000))]); } catch (e) { console.warn('Plus-Abgleich', e); }
  return isPlus();
}

/** Kleines Abzeichen neben Plus-Funktionen */
export const plusBadge = () => h('span', { class: 'plus-badge', title: 'Blitzchecker Plus' }, 'Plus');

/** Prüft Plus; ohne Plus öffnet sich der Plus-Dialog. */
export function requirePlus(reason) {
  if (isPlus()) return true;
  plusDialog(reason);
  return false;
}

/** Dialog mit Vorteilen und Kaufmöglichkeit (nur Eltern). */
export async function plusDialog(reason) {
  if (state.me?.role !== 'parent') { toast(reason || 'Das gibt es mit Blitzchecker Plus. Frag deine Eltern!', 'info', 5000); return; }
  const go = await modal((close) => h('div', { class: 'plus-dialog' },
    h('div', { class: 'plus-head' }, h('span', { class: 'plus-badge big' }, 'Plus'), h('h3', null, 'Blitzchecker Plus')),
    reason ? h('p', { class: 'plus-reason' }, reason) : null,
    h('p', { class: 'muted small' }, 'Die Gratis-Version bleibt komplett: ein Kind, Timer, Punkte, Noten, Shop und Stormi. Plus ist für Familien, die mehr organisieren wollen:'),
    h('ul', { class: 'plus-list' }, PLUS_FEATURES.map(([i, t, d]) => h('li', null, h('span', { class: 'ico' }, i), h('div', null, h('b', null, t), h('small', null, d))))),
    h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Später'),
      h('button', { class: 'btn primary', onclick: () => close(true) }, plusReady() ? 'Preise ansehen' : 'Benachrichtigen, sobald verfügbar'))));
  if (!go) return;
  if (!plusReady()) { location.href = 'mailto:contact@grinity.eu?subject=' + encodeURIComponent('Blitzchecker Plus – bitte Bescheid geben'); return; }
  await buyPlus();
}

let rcPromise = null;
async function revenuecat() {
  if (!rcPromise) {
    rcPromise = import('./vendor/purchases.es.js').then(({ Purchases }) => {
      try { return Purchases.getSharedInstance(); } catch { /* noch nicht konfiguriert */ }
      return Purchases.configure({ apiKey: cfg.revenuecatKey, appUserId: state.family.id });
    }).catch((e) => { rcPromise = null; throw e; });
  }
  return rcPromise;
}

const PERIOD = { P1M: 'Monat', P1Y: 'Jahr', P12M: 'Jahr', P3M: '3 Monate', P6M: '6 Monate', P1W: 'Woche' };

/** Pakete laden, auswählen lassen und Kauf starten. */
export async function buyPlus() {
  let rc, offering;
  try {
    rc = await revenuecat();
    const offerings = await rc.getOfferings({ currency: 'EUR' });
    offering = offerings.current;
  } catch (e) { showError(new Error('Die Preise konnten nicht geladen werden. Bitte später erneut versuchen.')); console.error(e); return; }
  const pkgs = offering?.availablePackages ?? [];
  if (!pkgs.length) { showError(new Error('Plus ist gerade nicht verfügbar.')); return; }
  const pkg = await modal((close) => h('div', { class: 'plus-dialog' },
    h('h3', null, 'Blitzchecker Plus wählen'),
    h('div', { class: 'plus-packages' }, pkgs.map((p) => {
      const prod = p.webBillingProduct;
      const per = PERIOD[prod.normalPeriodDuration] ?? '';
      const tp = prod.freeTrialPhase?.period;
      const trial = tp ? `${tp.number} ${{ day: tp.number === 1 ? 'Tag' : 'Tage', week: tp.number === 1 ? 'Woche' : 'Wochen', month: tp.number === 1 ? 'Monat' : 'Monate' }[tp.unit] ?? ''}` : null;
      return h('button', { class: `plus-pkg ${p.packageType === '$rc_annual' ? 'best' : ''}`, onclick: () => close(p) },
        p.packageType === '$rc_annual' ? h('span', { class: 'plus-tag' }, 'Am günstigsten') : null,
        h('b', null, per ? `Pro ${per}` : prod.title),
        h('span', { class: 'plus-price' }, prod.currentPrice.formattedPrice),
        trial ? h('small', null, `${trial} kostenlos testen`) : null);
    })),
    h('p', { class: 'muted small' }, 'Bezahlt wird sicher über unseren Partner Paddle (Kreditkarte, PayPal, Apple Pay, Google Pay u. a.). Auch Rechnung und E-Mails zum Abo kommen von Paddle, auf dem Kontoauszug steht „PADDLE.NET* BLITZCHECK“. Jederzeit kündbar. Preise inkl. USt.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close(null) }, 'Abbrechen'))));
  if (!pkg) return;
  try {
    const email = (await sb.auth.getUser()).data.user?.email;
    await rc.purchase({ rcPackage: pkg, customerEmail: email || undefined, selectedLocale: 'de', defaultLocale: 'de' });
  } catch (e) {
    if (e?.errorCode === 1) return; // abgebrochen
    console.error(e); showError(new Error(e?.message || 'Der Kauf konnte nicht abgeschlossen werden.')); return;
  }
  await syncPlus();
  if (isPlus()) { toast('Willkommen bei Blitzchecker Plus! ⚡', 'ok', 6000); setTimeout(() => location.reload(), 1200); }
  else toast('Danke! Plus wird gerade freigeschaltet – das kann einen Moment dauern.', 'info', 8000);
}

/** Server gleicht den Status mit RevenueCat ab (nach Kauf oder auf Knopfdruck). */
export async function syncPlus(tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await sb.functions.invoke('billing', { body: { action: 'sync' } });
    if (!res.error) { await refreshPlus(); if (isPlus()) return true; }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  return false;
}

/** Nach der Rückkehr aus dem Paddle-Kundenportal den Status neu holen, damit z. B. eine Kündigung sofort sichtbar ist. */
let stopRefresh = null;
function refreshOnReturn(card) {
  stopRefresh?.();
  const onShow = async () => {
    if (document.visibilityState !== 'visible') return;
    stopRefresh?.();
    try { await syncPlus(1); } catch (e) { console.error(e); return; }
    if (card.isConnected) card.replaceWith(plusCard());
  };
  document.addEventListener('visibilitychange', onShow);
  stopRefresh = () => { document.removeEventListener('visibilitychange', onShow); stopRefresh = null; };
}

/** Karte in „Mehr“: Status, Vorteile, Kaufen bzw. Verwalten. */
export function plusCard() {
  const p = state.plus ?? {};
  if (p.active) {
    const until = p.expires_at ? fmtDate(p.expires_at.slice(0, 10)) : null;
    const card = h('section', { class: 'card plus-card on' },
      h('div', { class: 'plus-head' }, h('span', { class: 'plus-badge big' }, 'Plus'), h('h2', null, 'Blitzchecker Plus ist aktiv')),
      !p.forever && p.billing_issue_at ? h('div', { class: 'plus-reason warn' },
        h('p', null, `Die letzte Zahlung hat nicht geklappt. Bitte aktualisiert eure Zahlungsart, sonst endet Plus am ${until}.`),
        p.management_url ? h('a', { class: 'btn primary small', href: p.management_url, target: '_blank', rel: 'noopener', onclick: () => refreshOnReturn(card) }, 'Zahlungsart aktualisieren') : null)
      : h('p', null, p.forever ? 'Dauerhaft freigeschaltet – danke, dass ihr von Anfang an dabei seid!'
        : !until ? 'Unbefristet freigeschaltet.'
          : p.cancelled_at ? `Gekündigt. Plus läuft noch bis ${until}, danach wird nichts mehr abgebucht.` : `Verlängert sich automatisch am ${until}.`),
      p.management_url ? h('a', { class: 'btn ghost', href: p.management_url, target: '_blank', rel: 'noopener', onclick: () => refreshOnReturn(card) }, p.cancelled_at ? 'Abo verwalten' : 'Abo verwalten oder kündigen') : null,
      p.management_url ? h('p', { class: 'muted small' }, 'Zahlung und Rechnung laufen über unseren Partner Paddle.') : null,
      p.environment === 'SANDBOX' ? h('p', { class: 'muted small' }, 'Testmodus (Sandbox)') : null);
    return card;
  }
  // Plus aus, aber das Abo läuft bei Paddle weiter (z. B. Zahlung erstattet, nicht gekündigt) → sonst käme später wieder eine Abbuchung
  const open = p.management_url && !p.cancelled_at && p.expires_at && Date.parse(p.expires_at) > Date.now();
  const unpaid = p.management_url && p.billing_issue_at;
  const card = h('section', { class: 'card plus-card' },
    h('div', { class: 'plus-head' }, h('span', { class: 'plus-badge big' }, 'Plus'), h('h2', null, 'Mehr für eure Familie')),
    unpaid ? h('div', { class: 'plus-reason warn' },
      h('p', null, 'Plus ist pausiert, weil die letzte Zahlung nicht geklappt hat. Mit einer neuen Zahlungsart geht es weiter.'),
      h('a', { class: 'btn primary small', href: p.management_url, target: '_blank', rel: 'noopener', onclick: () => refreshOnReturn(card) }, 'Zahlungsart aktualisieren')) : null,
    open && !unpaid ? h('div', { class: 'plus-reason' },
      h('p', null, `Plus ist beendet, euer Abo bei Paddle ist aber noch nicht gekündigt. Ohne Kündigung wird am ${fmtDate(p.expires_at.slice(0, 10))} wieder abgebucht.`),
      h('a', { class: 'btn ghost small', href: p.management_url, target: '_blank', rel: 'noopener', onclick: () => refreshOnReturn(card) }, 'Abo jetzt kündigen')) : null,
    h('ul', { class: 'plus-list' }, PLUS_FEATURES.map(([i, t, d]) => h('li', null, h('span', { class: 'ico' }, i), h('div', null, h('b', null, t), h('small', null, d))))),
    h('div', { class: 'row wrap' },
      unpaid ? null : h('button', { class: 'btn primary', onclick: () => (plusReady() ? buyPlus() : plusDialog()) }, plusReady() ? 'Plus holen' : 'Plus – bald verfügbar'), // sonst zweites Abo
      plusReady() ? h('button', { class: 'btn ghost small', onclick: async () => {
        try { toast(await syncPlus() ? 'Plus ist aktiv.' : 'Kein aktives Plus-Abo gefunden.', 'info'); } catch (e) { showError(e); }
      } }, 'Kauf wiederherstellen') : null));
  return card;
}

/** Ansicht für pausierte Zusatzkonten (Plus abgelaufen). */
export function pausedView(onLogout) {
  const parent = state.me.role === 'parent';
  return h('main', { class: 'center-page' }, h('section', { class: 'card login' },
    h('h1', null, parent ? 'Plus ist abgelaufen' : 'Kurze Pause'),
    h('p', null, parent
      ? 'Ein zweiter Elternteil kann Blitzchecker nur mit Plus nutzen. Alle Daten bleiben erhalten. Sobald Plus wieder aktiv ist, geht es hier sofort weiter.'
      : 'Dein Konto ist gerade pausiert. Deine Punkte, Lernzeiten und dein Stormi bleiben gespeichert. Frag deine Eltern – dann geht es sofort weiter!'),
    parent ? h('button', { class: 'btn primary', onclick: () => (plusReady() ? buyPlus() : plusDialog()) }, 'Plus aktivieren') : null,
    h('button', { class: 'btn ghost', onclick: () => location.reload() }, 'Erneut prüfen'),
    h('button', { class: 'btn ghost', onclick: onLogout }, 'Abmelden')));
}
