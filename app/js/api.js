// Verbindung zu Supabase: Anmeldung, RPC-Aufrufe, Fehlerübersetzung, Serverzeit.
import cfg from './config.js';

export const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'lernheld-auth' },
});

export const childEmail = (username) => `${username.trim().toLowerCase()}@${cfg.childEmailDomain}`;

export class ApiError extends Error {
  constructor(message, { hint = '', network = false, details = '' } = {}) {
    super(message); this.hint = hint; this.network = network; this.details = details;
  }
}

export function isNetworkError(error) {
  if (!error) return false;
  if (error.network) return true;
  const msg = String(error.message ?? error);
  return (!error.code && /fetch|network|load failed|timeout|abort/i.test(msg)) || (typeof navigator !== 'undefined' && !navigator.onLine);
}

// Technische Datenbankfehler (Wertebereich, Pflichtfeld, Format) verständlich melden. Eigene Meldungen des
// Servers (P0001) sind schon deutsch und bleiben unverändert.
const PG_MESSAGES = {
  23514: 'Bitte die Eingaben prüfen: Ein Wert fehlt oder liegt außerhalb des erlaubten Bereichs.',
  23505: 'Diesen Eintrag gibt es schon.',
  23502: 'Bitte alle Pflichtfelder ausfüllen.',
  23503: 'Der Eintrag verweist auf etwas, das es nicht mehr gibt. Bitte neu laden.',
  '22P02': 'Ungültige Eingabe. Bitte die Werte prüfen.',
  22007: 'Bitte ein gültiges Datum eingeben.',
  22008: 'Bitte ein gültiges Datum eingeben.',
  22003: 'Die Zahl ist zu groß oder zu klein.',
  22001: 'Der Text ist zu lang.',
};

function toApiError(error) {
  if (isNetworkError(error)) return new ApiError('Keine Verbindung zum Server. Bitte später erneut versuchen.', { network: true });
  if (error.code === 'PGRST301' || /JWT/i.test(error.message)) return new ApiError('Sitzung abgelaufen. Bitte neu anmelden.', { hint: 'AUTH' });
  if (PG_MESSAGES[error.code]) return new ApiError(PG_MESSAGES[error.code], { hint: error.hint || '', details: error.message || '' });
  return new ApiError(error.message || 'Unbekannter Fehler', { hint: error.hint || '', details: error.details || '' });
}

/** Meldungen der Anmeldung (Supabase Auth, englisch) verständlich auf Deutsch. */
export function authMessage(error, fallback = 'Das hat nicht geklappt. Bitte später erneut versuchen.') {
  if (!error) return fallback;
  if (isNetworkError(error)) return 'Keine Verbindung zum Server. Bitte später erneut versuchen.';
  const code = String(error.code ?? ''), msg = String(error.message ?? '');
  if (code === 'invalid_credentials' || /invalid login|invalid credentials/i.test(msg)) return 'E-Mail oder Passwort stimmt nicht.';
  if (/missing email|missing password|password is required|email.*required/i.test(msg)) return 'Bitte E-Mail und Passwort eingeben.';
  if (code === 'email_address_invalid' || /validate email|invalid format|email address.*invalid/i.test(msg)) return 'Bitte eine gültige E-Mail-Adresse eingeben.';
  if (code === 'user_already_exists' || code === 'email_exists' || /already (been )?registered|already exists/i.test(msg)) return 'Diese E-Mail-Adresse ist schon registriert.';
  if (code === 'weak_password' || /password should|weak password/i.test(msg)) return 'Das Passwort ist zu schwach. Bitte mindestens 8 Zeichen verwenden.';
  if (code === 'same_password' || /different from the old/i.test(msg)) return 'Das neue Passwort muss sich vom bisherigen unterscheiden.';
  if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) return 'Bitte zuerst die E-Mail-Adresse bestätigen (Link in der E-Mail).';
  if (code === 'signup_disabled' || /signups? not allowed|signup is disabled/i.test(msg)) return 'Die Registrierung ist derzeit geschlossen.';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || /rate limit|security purposes/i.test(msg)) return 'Zu viele Versuche. Bitte kurz warten und dann noch einmal versuchen.';
  if (code === 'otp_expired' || /expired|invalid.*(link|token)/i.test(msg)) return 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte einen neuen anfordern.';
  if (code === 'session_not_found' || /session.*(missing|not found)/i.test(msg)) return 'Sitzung abgelaufen. Bitte neu anmelden.';
  return fallback;
}

/** Ein Passwort aus lauter Leerzeichen ist keines; mindestens 8 Zeichen. Liefert eine Fehlermeldung oder null. */
export function passwordProblem(pw) {
  const p = String(pw ?? '');
  if (p.length < 8) return 'Passwort: mindestens 8 Zeichen.';
  if (!p.trim()) return 'Das Passwort darf nicht nur aus Leerzeichen bestehen.';
  if (p.trim().length < 8) return 'Passwort: mindestens 8 Zeichen – Leerzeichen am Anfang und Ende zählen nicht.';
  return null;
}

// Merkt sich, ob der Server zuletzt erreichbar war. Solange nicht, wird nicht mehrfach neu versucht und nur kurz
// gewartet, bevor der gespeicherte Stand erscheint; die erste erfolgreiche Antwort stellt alles wieder um.
let reachable = true;
export const serverReachable = () => reachable && (typeof navigator === 'undefined' || navigator.onLine !== false);
/** So lange wartet die App auf eine Antwort, bevor sie den gespeicherten Stand zeigt. */
export const patience = () => (serverReachable() ? 4000 : 1500);

/** Wartet höchstens ms auf ein Ergebnis; danach gilt es als Verbindungsproblem (die Anfrage selbst läuft weiter). */
export function withTimeout(promise, ms) {
  let t;
  const late = new Promise((_, rej) => { t = setTimeout(() => { reachable = false; rej(new ApiError('Keine Verbindung zum Server. Bitte später erneut versuchen.', { network: true })); }, ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(t));
}

let serverOffset = 0;
export const serverNow = () => Date.now() + serverOffset;
function noteServerTime(data) {
  const t = data && typeof data === 'object' && data.server_now ? Date.parse(data.server_now) : null;
  if (t) serverOffset = t - Date.now();
}

export async function call(fn, args = {}) {
  let res;
  try { res = await sb.rpc(fn, args); } catch (e) { reachable = false; throw new ApiError('Keine Verbindung zum Server.', { network: true }); }
  if (res.error) { const err = toApiError(res.error); reachable = !err.network; throw err; }
  reachable = true;
  noteServerTime(res.data);
  return res.data;
}

/** Tabellenabfrage (nur Lesen; Zugriff wird serverseitig durch RLS begrenzt) */
export async function rows(query) {
  let res;
  // Ohne Netz nicht mehrfach neu versuchen (sonst dreht der Ladekreis sekundenlang, bevor der gespeicherte Stand erscheint)
  if (!serverReachable() && typeof query?.retry === 'function') query = query.retry(false);
  try { res = await query; } catch (e) { reachable = false; throw new ApiError('Keine Verbindung zum Server.', { network: true }); }
  if (res.error) { const err = toApiError(res.error); reachable = !err.network; throw err; }
  reachable = true;
  return res.data ?? [];
}

export async function adminAction(body) {
  const res = await sb.functions.invoke('family-admin', { body });
  if (res.error) {
    let msg = res.error.message, hint = '';
    try { const j = await res.error.context.json(); if (j?.error) msg = j.error; hint = j?.hint ?? ''; } catch { /* ignore */ }
    if (isNetworkError(res.error) || /failed to send|fetch/i.test(msg)) throw new ApiError('Keine Verbindung zum Server. Bitte später erneut versuchen.', { network: true });
    if (/already (been )?registered|already exists/i.test(msg)) msg = 'Diese E-Mail-Adresse ist schon registriert.'; // ältere Function meldet englisch
    throw new ApiError(msg, { hint });
  }
  return res.data;
}

export async function syncServerTime() {
  try { noteServerTime({ server_now: await call('server_now') }); } catch { /* offline */ }
}

const urlCache = new Map();
/** Kurzlebige, signierte Bild-URLs (1 h). Es gibt keine dauerhaft öffentlichen Links. */
export async function signedUrls(paths) {
  const now = Date.now();
  const need = paths.filter((p) => !(urlCache.get(p)?.exp > now + 60e3));
  if (need.length) {
    const { data, error } = await sb.storage.from('proofs').createSignedUrls(need, 3600);
    if (error) throw toApiError(error);
    for (const d of data ?? []) if (d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, exp: now + 3600e3 });
  }
  return Object.fromEntries(paths.map((p) => [p, urlCache.get(p)?.url]));
}
export function clearUrlCache() { urlCache.clear(); }
