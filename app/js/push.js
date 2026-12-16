// Push-Benachrichtigungen (Web Push). Auf dem iPhone/iPad nur in der installierten App (ab iOS 16.4).
import cfg from './config.js';
import { call } from './api.js';
import { h, action, toast, field, select, showError } from './ui.js';
import { state } from './views/common.js';

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

/** 'ok' | 'no-config' | 'ios-install' | 'unsupported' */
export function pushAvailability() {
  if (!cfg.vapidPublicKey) return 'no-config';
  if (isIOS() && !isStandalone()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return 'ok';
}

// „ready“ löst sich nie auf, wenn kein Service Worker aktiv wird (blockiert, privater Modus, Fehler beim Laden).
// Ohne Zeitgrenze hinge dann z. B. das Abmelden.
async function registration() {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Mitteilungen sind auf diesem Gerät gerade nicht verfügbar.')), 3000)),
  ]);
}

export async function currentSubscription() {
  if (pushAvailability() !== 'ok') return null;
  try {
    // Ohne registrierten Service Worker gibt es kein Abo – nicht erst auf „ready“ warten
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? await (await registration()).pushManager.getSubscription() : null;
  } catch { return null; }
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || isIOS() ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Gerät';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return `${os}${br ? ' · ' + br : ''}${isStandalone() ? ' (App)' : ''}`;
}

function keyBytes(b64u) {
  const s = b64u.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

async function sendToServer(sub) {
  const j = sub.toJSON();
  await call('push_subscribe', { p_kind: 'web', p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: deviceLabel() });
}

/** Muss direkt aus einem Tippen/Klicken heraus aufgerufen werden (sonst verweigert iOS die Abfrage). */
export async function enablePush() {
  const av = pushAvailability();
  if (av === 'ios-install') throw new Error('Auf dem iPhone/iPad funktionieren Mitteilungen nur in der installierten App: Safari → Teilen → „Zum Home-Bildschirm“, dann Blitzchecker über das neue Symbol öffnen.');
  if (av !== 'ok') throw new Error('Dieser Browser unterstützt keine Mitteilungen.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt. Sie lassen sich in den Geräte-Einstellungen für Blitzchecker wieder erlauben.');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // Abo mit anderem Server-Schlüssel (z. B. nach Schlüsselwechsel) ersetzen
  if (sub && sub.options?.applicationServerKey) {
    const cur = new Uint8Array(sub.options.applicationServerKey);
    const want = keyBytes(cfg.vapidPublicKey);
    if (cur.length !== want.length || cur.some((b, i) => b !== want[i])) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.vapidPublicKey) });
  await sendToServer(sub);
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  try { await call('push_unsubscribe', { p_endpoint: sub.endpoint }); } catch (e) { if (!e.network) throw e; }
  await sub.unsubscribe();
}

/** Beim Start: bestehendes Abo dem angemeldeten Konto zuordnen (z. B. nach Konto-Wechsel). */
export async function syncPush() {
  if (pushAvailability() !== 'ok' || Notification.permission !== 'granted') return;
  const sub = await currentSubscription();
  if (sub) await sendToServer(sub).catch(() => {});
}

/** Beim Abmelden: Gerät vom Konto lösen, damit der nächste Benutzer keine fremden Mitteilungen bekommt. */
export async function detachPush() {
  try { await disablePush(); } catch { /* offline: Server räumt ungültige Abos später auf */ }
}

// ---------------------------------------------------------------------------
// Einstellungs-Karte (Kind: Konto-Seite, Eltern: Mehr)
// ---------------------------------------------------------------------------
export function pushCard() {
  const box = h('section', { class: 'card', id: 'push' });
  const isChild = state.me.role === 'child';
  const render = async () => {
    const av = pushAvailability();
    if (av === 'no-config') { box.replaceChildren(); box.classList.add('hidden'); return; }
    const sub = await currentSubscription();
    const on = !!sub && Notification.permission === 'granted';
    const me = state.me;
    const events = h('input', { type: 'checkbox', checked: me.notify_events !== false });
    const rem = h('input', { type: 'checkbox', checked: me.notify_reminders !== false });
    const hour = select(Array.from({ length: 16 }, (_, i) => [String(i + 6), `${i + 6}:00 Uhr`]), String(me.remind_hour ?? 16));
    const savePrefs = async () => {
      try {
        const r = await call('set_notify_prefs', { p_events: events.checked, p_reminders: rem.checked, p_hour: +hour.value });
        Object.assign(state.me, r); toast('Gespeichert', 'ok');
      } catch (e) { showError(e); }
    };
    for (const el of [events, rem, hour]) el.addEventListener('change', savePrefs);
    box.replaceChildren(
      h('h2', null, '🔔 Mitteilungen'),
      av === 'ios-install' ? h('p', { class: 'info' }, 'Auf dem iPhone/iPad funktionieren Mitteilungen nur in der installierten App: in Safari auf Teilen → „Zum Home-Bildschirm“ tippen und Blitzchecker dann über das neue Symbol öffnen.')
        : av === 'unsupported' ? h('p', { class: 'muted' }, 'Dieser Browser unterstützt keine Mitteilungen.')
          : Notification.permission === 'denied' ? h('p', { class: 'warn' }, 'Mitteilungen sind für Blitzchecker blockiert. Bitte in den Einstellungen des Geräts (bzw. des Browsers) erlauben und dann auf „Einschalten“ tippen.')
            : h('p', { class: 'muted small' }, on ? 'Dieses Gerät bekommt Mitteilungen.' : (isChild ? 'Erfahre sofort, wenn deine Lernzeit freigegeben wurde, und lass dich ans Lernen erinnern.' : 'Erfahre sofort, wenn etwas zur Freigabe wartet oder eine Auszahlung gewünscht wird.')),
      av === 'ok' ? h('div', { class: 'row wrap' },
        on ? action('Auf diesem Gerät ausschalten', async () => { await disablePush(); toast('Mitteilungen ausgeschaltet'); render(); }, 'btn ghost')
          : action('🔔 Einschalten', async () => { await enablePush(); toast('Mitteilungen eingeschaltet', 'ok'); render(); }, 'btn primary'),
        on ? action('Test senden', async () => { await call('push_test'); toast('Testnachricht ist unterwegs …'); }, 'btn secondary') : null) : null,
      h('label', { class: 'check' }, events, isChild ? ' Freigaben, Rückfragen, Bonus und Auszahlungen' : ' Neue Lerneinheiten, Leistungen und Auszahlungswünsche'),
      h('label', { class: 'check' }, rem, isChild ? ' Erinnerungen (Aufgaben des Tages, Prüfung morgen, fehlende Note)' : ' Erinnerung, wenn nach einer Prüfung die Note fehlt'),
      field('Erinnern um', hour, 'Nur an Tagen, an denen etwas ansteht.'),
    );
  };
  render();
  return box;
}
