// Kleine DOM-Helfer, Dialoge, Hinweise und Router (ohne Framework).

// replaceChildren/append/prepend sollen leere Werte (null/false) überspringen statt „null“ anzuzeigen.
for (const name of ['replaceChildren', 'append', 'prepend']) {
  const orig = Element.prototype[name];
  Element.prototype[name] = function (...nodes) {
    return orig.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false));
  };
}
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) if (sv != null) el.style.setProperty(sk.startsWith('--') ? sk : sk.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), sv); }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
// Eigene Icons im Blitzchecker-Stil: Diese Emojis werden in Texten durch das passende Bild ersetzt
// (am Anfang, allein oder mitten im Satz). Texte, die Emojis behalten sollen (z. B. Belohnungen), mit plain() übergeben.
// Längere Emojis (Familie) zuerst, sonst trifft nur deren erster Teil.
const EMOJI_ICONS = { '👨‍👩‍👧': 'family', '🏠': 'home', '📅': 'calendar', '🏆': 'trophy', '🎁': 'gift', '💰': 'pouch', '⏱': 'stopwatch', '🔥': 'flame', '🔔': 'bell', '📷': 'camera',
  '📚': 'books', '✅': 'check', '✔': 'check', '📒': 'ledger', '📊': 'chart', '⚙': 'gear', '📤': 'send', '⏳': 'hourglass', '🎉': 'party',
  '▶': 'play', '⏸': 'pause', '⏹': 'stop', '🖼': 'picture', '🎯': 'target', '💬': 'bubble', '✏': 'pencil', '✎': 'pencil', '🔒': 'lock', '💶': 'money', '🃏': 'joker',
  '🚀': 'rocket', '📝': 'note', '📌': 'pin', '❌': 'cross', '🧭': 'compass', '🗣': 'speak', '⎋': 'logout', '👫': 'kids', '🔍': 'search', '⚡': 'bolt', '💡': 'bulb',
  '📡': 'antenna', '☕': 'cup', '🗑': 'trash', '🏅': 'medal', '📜': 'scroll', '🐣': 'egg', '📲': 'install', '👍': 'thumb', '⚠': 'warn', '➕': 'plus', '⬇': 'download',
  '📄': 'file', '⟳': 'rotate', 'ℹ': 'info' };
// Die ersten 17 Symbole sind Bilder (WebP), alle weiteren Zeichnungen (SVG)
const WEBP = new Set(['home', 'calendar', 'trophy', 'gift', 'pouch', 'stopwatch', 'flame', 'bell', 'camera', 'books', 'check', 'ledger', 'chart', 'gear', 'send', 'hourglass', 'party']);
const EMOJI_RE = new RegExp(`(${Object.keys(EMOJI_ICONS).join('|')})\\uFE0F?`, 'gu');
export function iconImg(name, cls = 'ei') {
  const img = document.createElement('img');
  img.src = `icons/ui/ico-${name}.${WEBP.has(name) ? 'webp' : 'svg'}`; img.alt = ''; img.className = cls; img.decoding = 'async'; img.draggable = false;
  return img;
}
/** Text unverändert anzeigen (Emojis bleiben Emojis) */
export const plain = (s) => document.createTextNode(String(s ?? ''));
function appendText(el, str) {
  let last = 0;
  for (const m of str.matchAll(EMOJI_RE)) {
    if (m.index > last) el.append(document.createTextNode(str.slice(last, m.index)));
    const solo = str.trim() === m[0];
    el.append(iconImg(EMOJI_ICONS[m[1]], solo ? 'ei solo' : m.index === 0 ? 'ei' : 'ei mid'));
    last = m.index + m[0].length;
    if (!solo && str[last] === ' ' && m.index === 0) last++; // Abstand übernimmt der Rand des Bildes
  }
  if (last < str.length) el.append(document.createTextNode(str.slice(last)));
}
// Eingabefelder und Auswahllisten können keine Bilder enthalten – dort bleiben Emojis Text
const TEXT_ONLY = new Set(['TEXTAREA', 'OPTION']);
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    if (c instanceof Node) el.append(c);
    else if (TEXT_ONLY.has(el.tagName)) el.append(document.createTextNode(String(c)));
    else appendText(el, String(c));
  }
}
export const $ = (sel, root = document) => root.querySelector(sel);

export function toast(msg, type = 'info', ms = 3500) {
  let box = $('#toasts');
  if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${type}` }, msg);
  box.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

export function showError(e) {
  console.error(e);
  if (e?.hint === 'PLUS') { window.dispatchEvent(new CustomEvent('plus-needed', { detail: e.message })); return; }
  toast(e?.message || (e == null ? 'Das hat leider nicht geklappt. Bitte erneut versuchen.' : String(e)), 'error', 5000);
}

/** Modaler Dialog. build(close) liefert den Inhalt; Rückgabe ist ein Promise mit dem close-Wert. */
const openModals = [];
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
// Tastatur: Escape schließt den obersten Dialog, Tab bleibt im Dialog.
document.addEventListener('keydown', (e) => {
  const top = openModals.at(-1);
  if (!top) return;
  if (e.key === 'Escape') { e.preventDefault(); top.close(undefined); return; }
  if (e.key !== 'Tab') return;
  const items = [...top.box.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!items.length) { e.preventDefault(); top.box.focus(); return; }
  const first = items[0], last = items.at(-1), cur = document.activeElement;
  if (!top.box.contains(cur) || cur === top.box) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
});

export function modal(build, { wide = false, cls = '' } = {}) {
  return new Promise((resolve) => {
    const back = h('div', { class: 'modal-back' });
    const before = document.activeElement;
    const entry = { box: null, close: null };
    let closed = false;
    const close = (v) => {
      if (closed) return;
      closed = true;
      back.remove();
      const i = openModals.indexOf(entry);
      if (i >= 0) openModals.splice(i, 1);
      if (!openModals.length) document.body.classList.remove('modal-open');
      if (before?.isConnected) { try { before.focus({ preventScroll: true }); } catch { /* */ } }
      resolve(v);
    };
    const box = h('div', { class: `modal ${wide ? 'wide' : ''} ${cls}`, role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
    entry.box = box; entry.close = close;
    back.addEventListener('click', (e) => { if (e.target === back) close(undefined); });
    box.append(build(close));
    back.append(box);
    document.body.append(back);
    document.body.classList.add('modal-open');
    openModals.push(entry);
    // Fokus in den Dialog holen: erstes Eingabefeld, sonst der Dialog selbst (kein Knopf – Enter soll nichts auslösen)
    (box.querySelector('input:not([type=checkbox]):not([type=file]),textarea,select') ?? box).focus({ preventScroll: true });
  });
}

export function confirmDialog(text, { ok = 'OK', cancel = 'Abbrechen', danger = false } = {}) {
  return modal((close) => h('div', null,
    h('p', { class: 'modal-text' }, text),
    h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', onclick: () => close(false) }, cancel),
      h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => close(true) }, ok))));
}

/**
 * Eingabedialog für Begründungen u. Ä. Liefert den Text oder null (abgebrochen).
 * onSubmit(text) läuft vor dem Schließen: schlägt es fehl, bleibt der Dialog mit der Eingabe offen.
 */
export function promptDialog(title, { label = '', value = '', ok = 'Speichern', multiline = true, min = 3, check = null, onSubmit = null } = {}) {
  return modal((close) => {
    const input = multiline ? h('textarea', { rows: 3, maxlength: 500 }, value) : h('input', { value, maxlength: 200 });
    input.setAttribute('aria-label', label || title);
    const submit = async () => {
      const v = multiline || !check ? input.value.trim() : input.value;
      if (v.trim().length < min) { input.classList.add('invalid'); input.focus(); return; }
      const problem = check?.(v);
      if (problem) { input.classList.add('invalid'); input.focus(); throw new Error(problem); }
      if (onSubmit) await onSubmit(v);
      close(v);
    };
    return h('div', null,
      h('h3', null, title),
      label && h('label', { class: 'lbl' }, label), input,
      h('div', { class: 'row end' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, 'Abbrechen'),
        action(ok, submit, 'btn primary')));
  }).then((v) => v ?? null);
}

/** Sperrt einen Knopf während der Ausführung (Schutz gegen Doppelklicks) */
export function busy(btn, fn) {
  return async (...args) => {
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy');
    try { return await fn(...args); } catch (e) { showError(e); } finally { btn.disabled = false; btn.classList.remove('busy'); }
  };
}
export function action(label, fn, cls = 'btn primary', extra = {}) {
  const b = h('button', { class: cls, type: 'button', ...extra }, label);
  b.addEventListener('click', busy(b, fn));
  return b;
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), input, hint && h('small', { class: 'hint' }, hint));
}

export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
}

export function badge(text, cls = '') { return h('span', { class: `badge ${cls}` }, text); }

export function empty(text) { return h('div', { class: 'empty' }, text); }

export function loading() { return h('div', { class: 'loading' }, h('div', { class: 'spinner' }), 'Lädt …'); }

// --- Router -------------------------------------------------------------
const routes = [];
let notFound = null;
export function route(pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ re, keys, handler });
}
export function fallback(handler) { notFound = handler; }
export function clearRoutes() { routes.length = 0; notFound = null; }
export function go(hash) { if (location.hash === hash) dispatch(); else location.hash = hash; }
export function currentPath() { return (location.hash || '#/').slice(1).split('?')[0] || '/'; }
export function query() { return new URLSearchParams((location.hash.split('?')[1]) ?? ''); }
export async function dispatch() {
  const path = currentPath();
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return r.handler(params);
    }
  }
  return notFound?.();
}
window.addEventListener('hashchange', () => dispatch());
