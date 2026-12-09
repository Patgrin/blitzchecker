// Der Lern-Buddy: ein kleines, rundes Wesen mit Funken-Schopf (bewusst weder Junge noch Mädchen).
// Gezeichnet als SVG, damit Farbe, Ausrüstung und Stimmung frei kombinierbar sind.
import { h, modal } from './ui.js';
import { BRAND } from './brand.js';

const NS = 'http://www.w3.org/2000/svg';
export const BUDDY_COLORS = {
  violet: '#7c5cff', teal: '#14b8a6', orange: '#fb923c', pink: '#f472b6', lime: '#84cc16', sky: '#38bdf8', gold: '#f5b301',
};

function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (x) => Math.max(0, Math.min(255, Math.round(f < 0 ? x * (1 + f) : x + (255 - x) * f)));
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((x) => ch(x).toString(16).padStart(2, '0')).join('')}`;
}

function eyes(mood) {
  const eye = (cx) => {
    if (mood === 'proud' || mood === 'cheer') return s('path', { d: `M${cx - 7} 62 q7 -8 14 0`, fill: 'none', stroke: '#1e1b4b', 'stroke-width': 3.5, 'stroke-linecap': 'round' });
    if (mood === 'sleepy') return s('path', { d: `M${cx - 7} 61 q7 6 14 0`, fill: 'none', stroke: '#1e1b4b', 'stroke-width': 3.5, 'stroke-linecap': 'round' });
    const dx = mood === 'think' ? 3 : 0, dy = mood === 'think' ? -3 : 0;
    return s('g', { class: 'bd-eye' },
      s('ellipse', { cx, cy: 60, rx: 9, ry: 10.5, fill: '#fff' }),
      s('circle', { cx: cx + 1 + dx, cy: 61 + dy, r: 5.5, fill: '#1e1b4b' }),
      s('circle', { cx: cx + 3 + dx, cy: 58.5 + dy, r: 2, fill: '#fff' }));
  };
  return s('g', null, eye(46), eye(74));
}

function mouth(mood) {
  if (mood === 'cheer') return s('path', { d: 'M50 76 q10 14 20 0 z', fill: '#7f1d1d', stroke: '#1e1b4b', 'stroke-width': 2, 'stroke-linejoin': 'round' });
  if (mood === 'sleepy') return s('ellipse', { cx: 60, cy: 79, rx: 3.5, ry: 2.5, fill: '#1e1b4b' });
  if (mood === 'think') return s('path', { d: 'M54 79 q6 -3 12 1', fill: 'none', stroke: '#1e1b4b', 'stroke-width': 3, 'stroke-linecap': 'round' });
  if (mood === 'sad') return s('path', { d: 'M52 81 q8 -7 16 0', fill: 'none', stroke: '#1e1b4b', 'stroke-width': 3, 'stroke-linecap': 'round' });
  return s('path', { d: 'M51 75 q9 9 18 0', fill: 'none', stroke: '#1e1b4b', 'stroke-width': 3.5, 'stroke-linecap': 'round' });
}

function arms(mood, dark) {
  const st = { fill: 'none', stroke: dark, 'stroke-width': 7, 'stroke-linecap': 'round' };
  if (mood === 'cheer') return s('g', { class: 'bd-arms-up' }, s('path', { d: 'M27 72 q-10 -12 -8 -24', ...st }), s('path', { d: 'M93 72 q10 -12 8 -24', ...st }));
  if (mood === 'think') return s('g', null, s('path', { d: 'M27 80 q-6 8 2 12', ...st }), s('path', { d: 'M93 80 q2 -8 -12 -4', ...st }));
  return s('g', { class: 'bd-arms' }, s('path', { d: 'M26 78 q-9 6 -8 14', ...st }), s('path', { d: 'M94 78 q9 6 8 14', ...st }));
}

const ACC_BACK = {
  cape: () => s('path', { d: 'M32 54 Q6 100 16 114 L104 114 Q114 100 88 54 Z', fill: '#dc2626', stroke: '#991b1b', 'stroke-width': 2 }),
};
const ACC_FRONT = {
  glasses: () => s('g', { fill: 'none', stroke: '#1e1b4b', 'stroke-width': 2.5 },
    s('circle', { cx: 46, cy: 60, r: 12 }), s('circle', { cx: 74, cy: 60, r: 12 }), s('path', { d: 'M58 59 q2 -2 4 0' })),
  headband: () => s('g', null, s('path', { d: 'M24 46 Q60 30 96 46 L95 53 Q60 38 25 53 Z', fill: '#ef4444' }),
    s('path', { d: 'M94 48 l10 -4 l-3 9 z', fill: '#ef4444' })),
  cap: () => s('g', null, s('path', { d: 'M30 40 Q60 6 90 40 Z', fill: '#2563eb' }), s('path', { d: 'M84 38 q20 -2 26 6 q-14 2 -28 0 z', fill: '#1d4ed8' }),
    s('circle', { cx: 60, cy: 20, r: 3, fill: '#1d4ed8' })),
  scarf: () => s('g', null, s('path', { d: 'M28 88 Q60 100 92 88 L92 96 Q60 108 28 96 Z', fill: '#f59e0b' }),
    s('path', { d: 'M78 96 l6 16 l8 -3 l-5 -15 z', fill: '#d97706' })),
  headphones: () => s('g', null, s('path', { d: 'M22 60 Q22 18 60 18 Q98 18 98 60', fill: 'none', stroke: '#334155', 'stroke-width': 5 }),
    s('rect', { x: 14, y: 52, width: 13, height: 22, rx: 6, fill: '#0ea5e9' }), s('rect', { x: 93, y: 52, width: 13, height: 22, rx: 6, fill: '#0ea5e9' })),
  crown: () => s('path', { d: 'M40 30 L44 12 L52 24 L60 8 L68 24 L76 12 L80 30 Z', fill: '#fbbf24', stroke: '#b45309', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
};

/** Buddy als SVG. mood: happy | cheer | proud | think | sleepy | sad */
export function buddySvg({ color = 'violet', acc = 'none', mood = 'happy', size = 96, animate = true } = {}) {
  const base = BUDDY_COLORS[color] ?? BUDDY_COLORS.violet;
  const dark = shade(base, -0.25), light = shade(base, 0.55);
  const hideTuft = acc === 'cap' || acc === 'crown';
  return s('svg', { viewBox: '0 0 120 120', width: size, height: size, class: `buddy ${animate ? `bd-${mood}` : ''}`, role: 'img', 'aria-label': 'Lern-Buddy' },
    ACC_BACK[acc]?.(),
    s('g', { class: 'bd-body' },
      // Füße
      s('ellipse', { cx: 46, cy: 110, rx: 9, ry: 5, fill: dark }), s('ellipse', { cx: 74, cy: 110, rx: 9, ry: 5, fill: dark }),
      arms(mood, dark),
      // Funken-Schopf
      hideTuft ? null : s('path', { class: 'bd-tuft', d: 'M60 30 C52 22 54 12 62 6 C60 14 70 16 66 26 C72 22 74 16 73 12 C80 20 74 30 64 32 Z', fill: '#fbbf24', stroke: '#f59e0b', 'stroke-width': 1.5 }),
      // Körper
      s('path', { d: 'M60 28 C88 28 100 52 100 74 C100 98 82 110 60 110 C38 110 20 98 20 74 C20 52 32 28 60 28 Z', fill: base, stroke: dark, 'stroke-width': 2.5 }),
      s('ellipse', { cx: 60, cy: 90, rx: 22, ry: 15, fill: light, opacity: 0.8 }),
      // Wangen
      s('ellipse', { cx: 36, cy: 72, rx: 6, ry: 4, fill: '#fb7185', opacity: 0.55 }), s('ellipse', { cx: 84, cy: 72, rx: 6, ry: 4, fill: '#fb7185', opacity: 0.55 }),
      eyes(mood), mouth(mood),
      mood === 'sleepy' ? s('text', { x: 92, y: 34, 'font-size': 16, 'font-weight': 700, fill: '#6366f1' }, 'z') : null,
      ACC_FRONT[acc]?.()));
}

export function buddyName(member) { return member?.buddy?.name || BRAND.buddy; }

/** Buddy mit Sprechblase */
export function buddySays(member, text, { mood = 'happy', size = 84, extra = null } = {}) {
  const b = member?.buddy ?? {};
  return h('div', { class: 'buddy-says' },
    buddySvg({ color: b.color, acc: b.acc, mood, size }),
    h('div', { class: 'bubble' }, h('b', { class: 'bubble-name' }, buddyName(member)), h('div', null, text), extra));
}

/** Feier-Dialog mit Konfetti */
export function celebrate(member, { title, text, mood = 'cheer', button = 'Juhu!' }) {
  const b = member?.buddy ?? {};
  const confetti = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  const colors = ['#f59e0b', '#7c5cff', '#14b8a6', '#f472b6', '#38bdf8', '#84cc16'];
  for (let i = 0; i < 40; i++) {
    confetti.append(h('i', { style: { left: `${Math.random() * 100}%`, background: colors[i % colors.length], animationDelay: `${Math.random() * 0.6}s`, animationDuration: `${1.6 + Math.random() * 1.2}s`, transform: `rotate(${Math.random() * 360}deg)` } }));
  }
  return modal((close) => h('div', { class: 'celebrate' }, confetti,
    buddySvg({ color: b.color, acc: b.acc, mood, size: 150 }),
    h('h2', null, title), text ? h('p', null, text) : null,
    h('button', { class: 'btn primary big', onclick: () => close(true) }, button)));
}
