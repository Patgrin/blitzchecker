// Der Lern-Buddy: ein kleines Sturmwesen mit Zackenschopf, Ringelschwanz und Blitz auf dem Bauch
// (bewusst weder Junge noch Mädchen). Gezeichnet als SVG, damit Farbe, Ausrüstung und Stimmung frei kombinierbar sind.
import { h, modal } from './ui.js';
import { BRAND } from './brand.js';

const NS = 'http://www.w3.org/2000/svg';
export const BUDDY_COLORS = {
  teal: '#097d97', violet: '#7c5cff', orange: '#fb923c', pink: '#f472b6', lime: '#65a30d', sky: '#38bdf8', gold: '#e0a100',
};
export const DEFAULT_COLOR = 'teal';
const INK = '#091125', CREAM = '#fff0d8', YELLOW = '#ffb51b', BELLY = '#90a9ba', MOUTH = '#c54e2c';

function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}
/** Dicke Linie mit Kontur (Arme, Schwanz) */
function limb(d, color, w = 6, cls = null) {
  return s('g', { class: cls, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    s('path', { d, stroke: INK, 'stroke-width': w + 5 }), s('path', { d, stroke: color, 'stroke-width': w }));
}

// Augen: links kleiner (Dreiviertelansicht), rechts größer
const EYES = [{ cx: 57, cy: 40, rx: 9, ry: 11 }, { cx: 80, cy: 38, rx: 11, ry: 13 }];

function eyes(mood) {
  return s('g', null, EYES.map(({ cx, cy, rx, ry }) => {
    const arc = (d) => s('path', { d, fill: 'none', stroke: INK, 'stroke-width': 3.5, 'stroke-linecap': 'round' });
    if (mood === 'proud' || mood === 'cheer' || mood === 'wave') return arc(`M${cx - rx + 1} ${cy + 2} q${rx - 1} -9 ${2 * rx - 2} 0`);
    if (mood === 'sleepy') return s('g', null,
      s('path', { d: `M${cx - rx} ${cy} a${rx} ${ry * 0.8} 0 0 0 ${2 * rx} 0 z`, fill: CREAM, stroke: INK, 'stroke-width': 2.5 }),
      s('circle', { cx: cx + 1, cy: cy + 3.5, r: 3.5, fill: INK }),
      s('path', { d: `M${cx - rx - 1} ${cy} h${2 * rx + 2}`, stroke: INK, 'stroke-width': 3, 'stroke-linecap': 'round' }));
    const dx = mood === 'think' ? -2 : 1.5, dy = mood === 'think' ? -3.5 : mood === 'sad' ? 3 : 0.5;
    return s('g', { class: 'bd-eye' },
      s('ellipse', { cx, cy, rx, ry, fill: CREAM, stroke: INK, 'stroke-width': 2.5 }),
      s('circle', { cx: cx + dx, cy: cy + dy, r: rx * 0.62, fill: INK }),
      s('circle', { cx: cx + dx + 2, cy: cy + dy - 2.5, r: rx * 0.22, fill: '#fff' }));
  }),
  mood === 'think' ? s('path', { d: 'M71 25 q7 -5 15 -1', fill: 'none', stroke: INK, 'stroke-width': 3, 'stroke-linecap': 'round' }) : null,
  mood === 'sad' ? s('g', { fill: 'none', stroke: INK, 'stroke-width': 3, 'stroke-linecap': 'round' }, s('path', { d: 'M51 31 l11 -3' }), s('path', { d: 'M73 26 l11 2' })) : null);
}

function mouth(mood) {
  const line = (d) => s('path', { d, fill: 'none', stroke: INK, 'stroke-width': 3, 'stroke-linecap': 'round' });
  if (mood === 'cheer' || mood === 'wave') return s('path', { d: 'M59 55 Q70 74 82 54 Z', fill: MOUTH, stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
  if (mood === 'sleepy') return s('ellipse', { cx: 70, cy: 58, rx: 3, ry: 2.2, fill: INK });
  if (mood === 'think') return line('M64 59 q6 -3 12 0');
  if (mood === 'sad') return line('M63 61 q7 -6 14 0');
  if (mood === 'proud') return line('M61 57 q9 8 18 -1');
  return s('path', { d: 'M61 56 Q70 68 80 55 Z', fill: MOUTH, stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
}

function arms(mood, base) {
  if (mood === 'cheer') return s('g', null, limb('M42 72 Q32 64 30 52', base), limb('M92 66 Q102 58 103 46', base));
  // Winken mit eigener Pfote: Arm, drei Finger, Handballen und Bewegungsstriche
  if (mood === 'wave') return s('g', null, limb('M42 74 Q34 80 33 88', base),
    s('g', { class: 'bd-wave-arm' }, limb('M92 69 Q104 64 107 49', base),
      limb('M103 40 L98 33 M108 38 L108 28 M113 41 L119 34', base, 5),
      s('circle', { cx: 108, cy: 44, r: 8, fill: INK }), s('circle', { cx: 108, cy: 44, r: 5.6, fill: base }),
      s('path', { d: 'M103 40 L98 33 M108 41 L108 28 M113 41 L119 34', fill: 'none', stroke: base, 'stroke-width': 5, 'stroke-linecap': 'round' })),
    s('path', { d: 'M120 22 q6 5 7 12 M124 50 q0 5 -3 9', fill: 'none', stroke: YELLOW, 'stroke-width': 3.5, 'stroke-linecap': 'round' }));
  if (mood === 'think') return s('g', null, limb('M42 76 Q34 82 33 90', base), limb('M93 70 Q86 70 80 64', base));
  if (mood === 'proud') return s('g', null, limb('M42 74 Q36 82 44 86', base), limb('M93 68 Q99 78 91 82', base));
  return s('g', { class: 'bd-arms' }, limb('M42 74 Q34 80 33 88', base), limb('M93 68 Q101 74 102 82', base));
}

const ACC_BACK = {
  cape: () => s('path', { d: 'M46 44 Q8 88 20 112 L110 112 Q116 80 92 44 Z', fill: YELLOW, stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
};
const ACC_FRONT = {
  glasses: () => s('g', { fill: 'none', stroke: INK, 'stroke-width': 2.5 },
    s('circle', { cx: 57, cy: 40, r: 12 }), s('circle', { cx: 81, cy: 38, r: 14 }), s('path', { d: 'M69 38 q0 -3 -2 0' }), s('path', { d: 'M45 39 l-6 -2' })),
  headband: () => s('g', { stroke: INK, 'stroke-width': 2, 'stroke-linejoin': 'round' },
    s('path', { d: 'M44 30 Q70 16 95 32 L95 39 Q70 24 45 37 Z', fill: '#ef4444' }),
    s('path', { d: 'M45 32 l-11 -5 l3 9 z M45 35 l-10 4 l8 4 z', fill: '#ef4444' })),
  cap: () => s('g', { stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' },
    s('path', { d: 'M48 25 Q66 0 92 24 Z', fill: '#2563eb' }), s('path', { d: 'M86 21 q16 -1 22 7 q-13 3 -26 -1 z', fill: '#1d4ed8' }),
    s('circle', { cx: 69, cy: 11, r: 2.5, fill: '#1d4ed8' })),
  scarf: () => s('g', { stroke: INK, 'stroke-width': 2, 'stroke-linejoin': 'round' },
    s('path', { d: 'M40 63 Q68 76 96 61 L96 69 Q68 84 40 71 Z', fill: '#f97316' }),
    s('path', { d: 'M82 73 l5 17 l8 -3 l-4 -16 z', fill: '#ea580c' })),
  headphones: () => s('g', { stroke: INK, 'stroke-width': 2.5 },
    s('path', { d: 'M47 40 Q50 6 74 8 Q98 10 97 40', fill: 'none', stroke: '#1e3a8a', 'stroke-width': 5 }),
    s('rect', { x: 40, y: 33, width: 12, height: 20, rx: 6, fill: YELLOW }), s('rect', { x: 92, y: 31, width: 12, height: 20, rx: 6, fill: YELLOW })),
  crown: () => s('path', { d: 'M55 20 L57 4 L64 12 L71 1 L78 12 L85 4 L87 20 Z', fill: YELLOW, stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
};

/** Buddy als SVG. mood: happy | cheer | wave | proud | think | sleepy | sad */
export function buddySvg({ color = DEFAULT_COLOR, acc = 'none', mood = 'happy', size = 96, animate = true } = {}) {
  const base = BUDDY_COLORS[color] ?? BUDDY_COLORS[DEFAULT_COLOR];
  return s('svg', { viewBox: '0 0 120 120', width: size, height: size, class: `buddy ${animate ? `bd-${mood}` : ''}`, role: 'img', 'aria-label': 'Lern-Buddy' },
    ACC_BACK[acc]?.(),
    s('g', { class: 'bd-body' },
      // Ringelschwanz mit gelber Spitze
      s('g', { class: 'bd-tail' },
        limb('M46 99 C32 106 13 103 10 89 C7 76 23 71 28 80 C31 86 25 91 20 87', base, 8),
        s('path', { d: 'M29 104 C19 103 12 97 10.5 90', fill: 'none', stroke: YELLOW, 'stroke-width': 5, 'stroke-linecap': 'round' })),
      // Körper mit Zackenschopf
      s('path', { d: 'M66 14 C86 14 97 38 97 62 C97 90 85 106 65 106 C47 106 35 96 34 80 Q20 80 5 70 Q22 66 34 58 Q16 54 6 37 Q26 42 39 37 Q26 28 21 12 Q38 21 48 22 Q45 9 54 0 Q60 11 66 14 Z',
        fill: base, stroke: INK, 'stroke-width': 3, 'stroke-linejoin': 'round' }),
      // Bauch mit Blitz
      s('ellipse', { cx: 67, cy: 82, rx: 21, ry: 20, fill: BELLY }),
      s('path', { d: 'M71 66 L60 83 L67 83 L63 97 L76 78 L69 78 L73 66 Z', fill: YELLOW, stroke: '#d98e00', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }),
      arms(mood, base),
      // Füße
      s('ellipse', { cx: 54, cy: 106, rx: 8, ry: 4.5, fill: YELLOW, stroke: INK, 'stroke-width': 2.5 }),
      s('ellipse', { cx: 78, cy: 106, rx: 8, ry: 4.5, fill: YELLOW, stroke: INK, 'stroke-width': 2.5 }),
      eyes(mood), mouth(mood),
      mood === 'sleepy' ? s('text', { x: 96, y: 26, 'font-size': 16, 'font-weight': 700, fill: '#52758a' }, 'z') : null,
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
  const colors = ['#ffb51b', '#097d97', '#c54e2c', '#90a9ba', '#38bdf8', '#f472b6'];
  for (let i = 0; i < 40; i++) {
    confetti.append(h('i', { style: { left: `${Math.random() * 100}%`, background: colors[i % colors.length], animationDelay: `${Math.random() * 0.6}s`, animationDuration: `${1.6 + Math.random() * 1.2}s`, transform: `rotate(${Math.random() * 360}deg)` } }));
  }
  return modal((close) => h('div', { class: 'celebrate' }, confetti,
    buddySvg({ color: b.color, acc: b.acc, mood, size: 150 }),
    h('h2', null, title), text ? h('p', null, text) : null,
    h('button', { class: 'btn primary big', onclick: () => close(true) }, button)));
}
