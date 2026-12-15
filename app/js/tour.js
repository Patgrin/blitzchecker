// Kurze Bild-Anleitung beim ersten Start (Kind bzw. Eltern). Jederzeit über Konto/Mehr wieder aufrufbar.
import { h, modal } from './ui.js';
import { sb } from './api.js';
import { state } from './views/common.js';
import { buddySvg, buddyName } from './buddy.js';
import { BRAND } from './brand.js';

// „Schon gezeigt“ steht am Konto (Supabase user_metadata) und gilt damit auf jedem Gerät und nach jedem Abmelden.
// Der Vermerk auf dem Gerät spart nur die Abfrage; bewusst ohne „lh-“-Präfix: übersteht das Abmelden.
const key = (role) => `tour-${role}-${state.me?.user_id}`;
const metaKey = (role) => `tour_${role}_seen`;
const seenHere = (role) => { try { return !!localStorage.getItem(key(role)); } catch { return false; } };
const rememberHere = (role) => { try { localStorage.setItem(key(role), '1'); } catch { /* Speicher gesperrt */ } };
async function rememberAccount(role) {
  const { error } = await sb.auth.updateUser({ data: { [metaKey(role)]: true } });
  if (error) console.warn('Einführung: Vermerk am Konto fehlgeschlagen', error.message);
}

// Kleine Nachbauten der echten Knöpfe, damit man sie in der App wiedererkennt.
const mock = (cls, label) => h('span', { class: `btn ${cls} tour-mock`, 'aria-hidden': 'true' }, label);

const CHILD = [
  { mood: 'wave', title: () => `Hi! Ich bin ${buddyName(state.me)}!`,
    text: () => `Ich bin dein Lern-Buddy bei ${BRAND.app}. Fürs Lernen und für gute Noten sammelst du Punkte – die tauschst du gegen Handyzeit, Süßes und andere Belohnungen. Ich zeig dir in ein paar Schritten, wie es geht!` },
  { icon: '▶️', mood: 'happy', title: '1. Lernzeit starten',
    text: 'Tippe auf der Startseite auf den großen Knopf. Wähle dein Fach, schreib kurz dein Lernziel dazu (z. B. „Vokabeln Unit 3“) und tippe auf „Starte Lernzeit“.',
    demo: () => mock('primary huge', '▶ Starte Lernzeit') },
  { icon: '⏱️', mood: 'think', title: '2. Lernen – die Uhr läuft',
    text: 'Die Uhr zählt auch, wenn der Bildschirm aus ist. Machst du Pause, tippe auf „Pause“ – Pausen zählen nicht. Bist du fertig, tippe auf „Stoppe Lernzeit“.',
    demo: () => h('div', { class: 'row center wrap' }, mock('secondary', '⏸ Pause'), mock('danger', '⏹ Stoppe Lernzeit')) },
  { icon: '📷', mood: 'happy', title: '3. Foto als Nachweis',
    text: 'Nach dem Stoppen kommt „Geschafft! 🎉“. Lege dein Heft oder deinen Zettel hin und tippe auf „Foto aufnehmen“. Ist das Foto schon in deinen Bildern, nimm „Bild auswählen“. Bis zu 5 Fotos gehen.',
    demo: () => h('div', { class: 'row center wrap' }, mock('secondary', '📷 Foto aufnehmen'), mock('secondary', '🖼️ Bild auswählen')),
    tip: 'Kein Foto möglich (z. B. mündlich geübt)? Setz den Haken bei „Ohne Foto“ und schreib in einem Satz, was du gemacht hast.' },
  { icon: '📤', mood: 'proud', title: '4. Zur Freigabe senden',
    text: 'Ganz unten auf „Zur Freigabe senden“ tippen – fertig! Deine Eltern sehen sich das an. Bis dahin sind die Punkte „vorgemerkt“.',
    demo: () => mock('primary big', '📤 Zur Freigabe senden'),
    tip: 'Keine Zeit? „Entwurf speichern“ – du findest ihn später unter 📚 Verlauf.' },
  { icon: '🔥', mood: 'cheer', title: '5. Deine Lernserie',
    text: 'Lernst du an einem Tag mindestens 5 Minuten, wächst deine Lernserie. Einen freien Tag pro Woche verzeiht dir ein Joker 🃏. Mit Serien und Levels schaltest du neue Sachen für mich frei – Brille, Umhang, Krone …' },
  { icon: '🏆', mood: 'proud', title: '6. Noten eintragen',
    text: 'Hast du eine Schularbeit oder einen Test zurückbekommen? Unter 🏆 Leistungen trägst du die Note mit Foto ein. Für Noten gibt es Extra-Punkte – wie viele, legen deine Eltern fest.' },
  { icon: '🎁', mood: 'cheer', title: '7. Punkte einlösen',
    text: 'Im 🎁 Shop tauschst du Punkte gegen Belohnungen, die deine Eltern festlegen – z. B. Handyzeit oder etwas Süßes. Unter 💰 Konto kannst du mir Farbe und Ausrüstung aussuchen, ein Sparziel festlegen und Mitteilungen 🔔 einschalten.' },
];

const PARENT = [
  { mood: 'wave', title: 'Willkommen im Elternbereich',
    text: 'Euer Kind erfasst Lernzeit mit Timer und Fotos und trägt Noten ein. Ihr prüft und gebt frei – erst dann werden Punkte gutgeschrieben.' },
  { icon: '✅', title: 'Prüfen',
    text: 'Unter ✅ Prüfen erscheint alles, was eingereicht wurde. Freigeben, bei Unklarheiten „Rückfrage“ stellen oder ablehnen. Die Lernzeit kann vor der Freigabe korrigiert werden (mit Begründung).' },
  { icon: '🎁', title: 'Belohnungen & Wünsche',
    text: 'Unter 🎁 Wünsche legt ihr den Belohnungs-Shop fest: z. B. „Für 20 min Lernen gibt es 15 min Handyzeit“, etwas Süßes oder einen Filmabend – Punkte und Gegenwert bestimmt ihr. Wünscht sich euer Kind etwas (oder eine Auszahlung), sind die Punkte reserviert; bestätigt, sobald es das bekommen hat.' },
  { icon: '📒', title: 'Buchungen',
    text: 'Unter 📒 Buchungen: Bonus vergeben, vergessene Lernzeit nachtragen, versehentliche Buchungen gegenbuchen, einzelne Nachweisfotos löschen. Mit Plus: Export als CSV.' },
  { icon: '🔔', title: 'Mitteilungen',
    text: 'Unter ⚙️ Mehr → 🔔 Mitteilungen einschalten: Ihr werdet benachrichtigt, sobald etwas zur Prüfung wartet. Auf iPhone/iPad muss Blitzchecker dafür als App auf dem Home-Bildschirm installiert sein.' },
];

export function startTour(role, { force = false } = {}) {
  const steps = role === 'child' ? CHILD : PARENT;
  let i = 0;
  return modal((close) => {
    const body = h('div', { class: 'tour' });
    const done = () => close(true);
    const render = () => {
      const s = steps[i];
      body.replaceChildren(
        h('div', { class: 'tour-dots' }, steps.map((_, k) => h('i', { class: k === i ? 'on' : k < i ? 'seen' : '' }))),
        role === 'child' || !s.icon ? h('div', { class: 'tour-buddy' }, buddySvg({ color: state.me?.buddy?.color, acc: state.me?.buddy?.acc, mood: s.mood ?? 'happy', size: 110 }), s.icon ? h('span', { class: 'tour-badge' }, s.icon) : null)
          : h('div', { class: 'tour-icon' }, s.icon),
        h('h3', null, typeof s.title === 'function' ? s.title() : s.title),
        h('p', null, typeof s.text === 'function' ? s.text() : s.text),
        s.demo ? h('div', { class: 'tour-demo' }, s.demo()) : null,
        s.tip ? h('p', { class: 'info small' }, '💡 ', s.tip) : null,
        h('div', { class: 'row between' },
          i === 0 ? h('button', { class: 'btn ghost', onclick: done }, force ? 'Schließen' : 'Überspringen')
            : h('button', { class: 'btn ghost', onclick: () => { i--; render(); } }, '← Zurück'),
          i < steps.length - 1 ? h('button', { class: 'btn primary', onclick: () => { i++; render(); } }, 'Weiter →')
            : h('button', { class: 'btn primary', onclick: done }, role === 'child' ? 'Los geht’s! 🚀' : 'Fertig')));
    };
    render();
    return body;
  });
}

/** Beim ersten Start automatisch zeigen – pro Konto genau einmal, egal auf welchem Gerät. */
export async function maybeStartTour() {
  const role = state.me?.role, user = state.me?.user_id;
  if (!role) return;
  try {
    const local = (await sb.auth.getSession()).data.session?.user;
    if (local?.user_metadata?.[metaKey(role)]) return rememberHere(role);
    if (seenHere(role)) return await rememberAccount(role);   // auf diesem Gerät schon gesehen: am Konto nachtragen
    // Die gespeicherte Anmeldung kann älter sein als der Vermerk eines anderen Geräts → frisch nachfragen
    const { data, error } = await sb.auth.getUser();
    if (error || !data.user) return;   // offline: nicht raten, beim nächsten Start erneut prüfen
    if (data.user.user_metadata?.[metaKey(role)]) return rememberHere(role);
    await new Promise((r) => setTimeout(r, 600));
    if (state.me?.user_id !== user) return;
    startTour(role);
    rememberHere(role);   // schon beim Anzeigen, damit sie auch nach Neuladen mittendrin nicht wiederkommt
    await rememberAccount(role);
  } catch (e) { console.warn('Einführung', e); }
}
