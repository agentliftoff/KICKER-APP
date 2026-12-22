// 50 witzige Tor-Sounds + Meilenstein-Fanfaren, jeder höchstens 3 Sekunden. Alles wird live im Browser synthetisiert (Web Audio),
// es gibt keine Audiodateien. Dadurch: keine Lizenzfragen, keine Downloads, funktioniert offline.
//
// Ein Sound ist reine Daten: { id, name, parts: [...] }. Jeder Part ist ein Ton (Oszillator) oder Rauschen,
// mit Startzeit `at` und Länge `dur` in Sekunden. Abgespielt wird das von js/sounds.js.
//
// Ton:     { kind:'tone', wave, at, dur, gain, a, r, f, ramp?, vib?, am?, filter?, decay? }
// Rauschen:{ kind:'noise', at, dur, gain, a, r, filter?, am?, decay? }
//   f / filter.f: Zahl (Hz) oder Verlauf [[t, Hz], ...] (t relativ zum Part-Start)
//   vib: { rate, depth } Vibrato in Hz · am: { rate, depth 0..1 } Tremolo
//   decay: true = Ausklingen wie ein angeschlagenes Instrument

export const MAX_SOUND_SEC = 3;

const midi = (m) => 440 * 2 ** ((m - 69) / 12);
const T = (o) => ({ kind: 'tone', wave: 'sine', at: 0, dur: 0.3, gain: 0.35, a: 0.01, r: 0.05, ...o });
const N = (o) => ({ kind: 'noise', at: 0, dur: 0.3, gain: 0.35, a: 0.005, r: 0.05, ...o });
const shift = (parts, dt) => parts.map((p) => ({ ...p, at: p.at + dt }));
const repeat = (parts, times) => times.flatMap((dt) => shift(parts, dt));

/** Melodie: Liste von MIDI-Noten (null = Pause), gleiche Schrittweite. */
function seq(notes, { step = 0.12, len = step * 0.9, at = 0, ...o } = {}) {
  return notes.flatMap((n, i) => (n == null ? [] : [T({ at: at + i * step, dur: len, f: midi(n), ...o })]));
}
/** Blechbläser-Ton: Sägezahn mit sich öffnendem Filter. */
function brass(at, dur, m, gain = 0.22) {
  return T({
    wave: 'sawtooth', at, dur, gain, a: 0.03, r: 0.08, f: midi(m), vib: dur > 0.4 ? { rate: 5.5, depth: midi(m) * 0.012 } : undefined,
    filter: { type: 'lowpass', q: 1, f: [[0, 500], [0.06, 2600], [dur, 1400]] },
  });
}
const chord = (at, dur, notes, gain = 0.14) => notes.map((m) => brass(at, dur, m, gain));
/** Glocke/Xylophon: angeschlagener Ton mit Obertönen. */
function bell(at, m, { dur = 1.2, gain = 0.3, partials = [[1, 1], [2.76, 0.35], [5.4, 0.15]] } = {}) {
  return partials.map(([ratio, g]) => T({ at, dur: dur / Math.sqrt(ratio), f: midi(m) * ratio, gain: gain * g, a: 0.003, decay: true }));
}
const mallet = (at, m, gain = 0.3) => bell(at, m, { dur: 0.5, gain, partials: [[1, 1], [4, 0.25]] });
function boing(at = 0, base = 180, dur = 0.8, gain = 0.35) {
  return T({ at, dur, gain, f: [[0, base], [0.05, base * 2.3], [dur, base * 0.9]], vib: { rate: 14, depth: base / 3 }, decay: true });
}
function laser(at = 0) {
  return T({ wave: 'square', at, dur: 0.25, gain: 0.16, f: [[0, 1700], [0.24, 180]], filter: { type: 'lowpass', f: 3500, q: 1 } });
}
function bloop(at, from = 200, to = 1200, gain = 0.35) {
  return T({ at, dur: 0.13, gain, f: [[0, from], [0.12, to]], a: 0.005, r: 0.03 });
}
function quack(at) {
  return T({ wave: 'sawtooth', at, dur: 0.16, gain: 0.6, f: [[0, 520], [0.15, 360]], filter: { type: 'bandpass', f: 1100, q: 3 } });
}
function bark(at) {
  return [
    T({ wave: 'sawtooth', at, dur: 0.16, gain: 0.4, f: [[0, 320], [0.04, 360], [0.15, 160]], filter: { type: 'lowpass', f: 1100, q: 2 } }),
    N({ at, dur: 0.1, gain: 0.15, filter: { type: 'bandpass', f: 900, q: 1 } }),
  ];
}
const drum = (at, from = 160, to = 60, gain = 0.6, dur = 0.3) => T({ at, dur, gain, f: [[0, from], [dur, to]], a: 0.002, decay: true });
const cymbal = (at, dur = 1.2, gain = 0.25) => N({ at, dur, gain, a: 0.002, decay: true, filter: { type: 'highpass', f: 6000, q: 0.7 } });
const whistle = (at, dur, gain = 0.22) => T({ at, dur, gain, f: 2900, am: { rate: 38, depth: 0.7 }, a: 0.02 });

/** Deterministischer Zufall, damit jeder Sound immer gleich klingt. */
function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function applause(at, dur, { seed = 7, n = 70, gain = 0.22 } = {}) {
  const r = rng(seed);
  const claps = Array.from({ length: n }, () => {
    const t = r() * dur, env = Math.sin((t / dur) * Math.PI) ** 0.5;
    return N({ at: at + t, dur: 0.05, gain: gain * (0.4 + 0.6 * r()) * env, a: 0.001, decay: true, filter: { type: 'bandpass', f: 1200 + r() * 2500, q: 1.5 } });
  });
  return [...claps, N({ at, dur, gain: gain * 0.35, a: dur * 0.3, r: dur * 0.4, filter: { type: 'bandpass', f: 1800, q: 0.7 } })];
}

/** Längere Sounds auf die Höchstlänge stauchen (nur das Tempo ändert sich, nicht die Tonhöhe). */
function fit(sound) {
  const k = (MAX_SOUND_SEC - 0.02) / Math.max(...sound.parts.map((p) => p.at + p.dur));
  if (k >= 1) return sound;
  const times = (f) => (Array.isArray(f) ? f.map(([t, v]) => [t * k, v]) : f);
  return {
    ...sound,
    parts: sound.parts.map((p) => ({
      ...p, at: p.at * k, dur: p.dur * k, a: p.a * k, r: p.r * k, ...(p.f && { f: times(p.f) }),
      ...(p.filter && { filter: { ...p.filter, f: times(p.filter.f) } }),
    })),
  };
}

export const GOAL_SOUNDS = [
  { id: 'flute-up', name: 'Flöte hoch', parts: [T({ dur: 0.9, f: [[0, 500], [0.8, 1800]], vib: { rate: 6, depth: 25 } })] },
  {
    id: 'vuvuzela', name: 'Vuvuzela',
    parts: [0, 1.2].flatMap((at) => [233, 235.5].map((f) => T({ wave: 'sawtooth', at, dur: 1.05, gain: 0.28, a: 0.06, r: 0.12, f: [[0, f * 0.94], [0.1, f], [1.05, f * 0.98]], filter: { type: 'bandpass', f: 900, q: 1.2 } }))),
  },
  { id: 'boing', name: 'Boing', parts: [boing()] },
  {
    id: 'fan-clap', name: 'Fankurve klatscht',
    parts: [0, 0.4, 0.8, 1.0, 1.2, 1.6, 1.8, 2.0, 2.2, 2.55].flatMap((at) => [0, 0.012, 0.027].map((d) => N({ at: at + d, dur: 0.12, gain: 0.55, a: 0.001, decay: true, filter: { type: 'bandpass', f: 1100 + d * 30000, q: 0.9 } }))),
  },
  {
    id: 'sad-trombone', name: 'Traurige Posaune',
    parts: [...[58, 57, 56].map((m, i) => brass(i * 0.5, 0.45, m, 0.3)), { ...brass(1.5, 1.5, 55, 0.3), vib: { rate: 6, depth: 7 } }],
  },
  { id: 'tusch', name: 'Karnevals-Tusch', parts: repeat([...chord(0, 0.16, [60, 64, 67, 72]), ...chord(0.2, 0.42, [60, 64, 67, 72])], [0, 0.75, 1.5]) },
  {
    id: 'fanfare', name: 'Fanfare',
    parts: [[0, 0.13, 67], [0.15, 0.13, 67], [0.3, 0.13, 67], [0.45, 0.4, 72], [0.9, 0.18, 67], [1.1, 1.5, 76]].flatMap(([at, d, m]) => [brass(at, d, m, 0.26), brass(at, d, m - 5, 0.13)]),
  },
  { id: 'laser-salvo', name: 'Laser-Salve', parts: [0, 0.17, 0.34, 0.51, 0.68].map(laser) },
  {
    id: 'fart', name: 'Pupser',
    parts: [
      T({ wave: 'sawtooth', dur: 0.7, gain: 0.45, f: [[0, 95], [0.45, 70], [0.68, 115]], am: { rate: 26, depth: 0.8 }, filter: { type: 'lowpass', f: 450, q: 3 } }),
      N({ dur: 0.6, gain: 0.08, filter: { type: 'lowpass', f: 300, q: 1 } }),
    ],
  },
  {
    id: 'fart-long', name: 'Langer Pupser',
    parts: [
      T({ wave: 'sawtooth', dur: 1.8, gain: 0.45, f: [[0, 110], [0.5, 80], [1.0, 98], [1.7, 60]], am: { rate: 32, depth: 0.85 }, filter: { type: 'lowpass', f: 500, q: 4 } }),
      T({ wave: 'square', at: 1.85, dur: 0.12, gain: 0.12, f: [[0, 380], [0.11, 640]], filter: { type: 'lowpass', f: 1500, q: 2 } }),
    ],
  },
  {
    id: 'cuckoo', name: 'Kuckuck',
    parts: repeat([T({ dur: 0.3, f: midi(76), gain: 0.35, a: 0.02 }), T({ at: 0.4, dur: 0.45, f: midi(72), gain: 0.35, a: 0.02 })], [0, 1.0]),
  },
  {
    id: 'clown-horn', name: 'Clownhupe',
    parts: repeat([0, 6].map((d) => T({ wave: 'square', dur: 0.32, gain: 0.16, f: [[0, 310 + d], [0.3, 290 + d]], filter: { type: 'lowpass', f: 1600, q: 2 } })), [0, 0.42]),
  },
  {
    id: 'bomb', name: 'Bombe',
    parts: [
      T({ dur: 1.6, gain: 0.25, f: [[0, 2200], [1.6, 300]] }),
      N({ at: 1.6, dur: 1.6, gain: 0.6, a: 0.003, decay: true, filter: { type: 'lowpass', f: [[0, 1600], [1.5, 80]], q: 0.7 } }),
      drum(1.6, 90, 30, 0.8, 0.8),
    ],
  },
  {
    id: 'airhorn', name: 'Drucklufthupe',
    parts: [[0, 0.16], [0.22, 0.16], [0.44, 0.16], [0.68, 1.1]].flatMap(([at, dur]) => [466, 470, 587].map((f) => T({ wave: 'sawtooth', at, dur, gain: 0.17, a: 0.01, r: 0.05, f: [[0, f * 1.06], [0.05, f], [dur, f * 0.98]], filter: { type: 'lowpass', f: 3200, q: 1 } }))),
  },
  { id: 'applause', name: 'Applaus', parts: applause(0, 2.8, { gain: 0.6 }) },
  {
    id: 'crowd-ooh', name: 'Stadion-Oooh',
    parts: [
      ...[196, 203, 247, 255, 294].map((f, i) => T({ wave: 'sawtooth', dur: 2.6, gain: 0.12, a: 0.8, r: 0.9, f: [[0, f], [1.2, f * 1.06], [2.6, f * 0.88]], vib: { rate: 4 + i * 0.4, depth: 3 }, filter: { type: 'lowpass', f: 750, q: 1 } })),
      N({ dur: 2.6, gain: 0.12, a: 0.8, r: 1, filter: { type: 'bandpass', f: 600, q: 1.5 } }),
    ],
  },
  { id: 'coin', name: 'Kling-Klang', parts: [...seq([84, 88, 91], { step: 0.08, wave: 'square', gain: 0.22 }), T({ wave: 'square', at: 0.24, dur: 0.5, f: midi(96), gain: 0.22, decay: true })] },
  { id: 'power-up', name: 'Power-Up', parts: seq([60, 64, 67, 72, 76, 79, 84, 88], { step: 0.07, wave: 'square', gain: 0.2 }) },
  {
    id: 'game-over', name: 'Game Over',
    parts: [...seq([72, 67, 64], { step: 0.3, len: 0.28, wave: 'triangle', gain: 0.35 }), T({ wave: 'triangle', at: 0.9, dur: 1.1, f: midi(59), gain: 0.35, vib: { rate: 5, depth: 4 } })],
  },
  { id: 'siren', name: 'Sirene', parts: [T({ wave: 'triangle', dur: 2.4, gain: 0.3, ramp: 'lin', f: [[0, 600], [0.6, 1200], [1.2, 600], [1.8, 1200], [2.4, 600]] })] },
  {
    id: 'tatutata', name: 'Tatütata',
    parts: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => T({ wave: 'square', at: i * 0.4, dur: 0.4, gain: 0.12, a: 0.02, r: 0.02, f: i % 2 ? 587 : 440, filter: { type: 'lowpass', f: 1800, q: 1 } })),
  },
  { id: 'ufo', name: 'UFO', parts: [T({ dur: 2.2, gain: 0.3, a: 0.2, r: 0.3, f: [[0, 300], [2.2, 900]], vib: { rate: 8, depth: 120 } })] },
  { id: 'robot', name: 'Roboter', parts: (() => { const r = rng(42); return seq(Array.from({ length: 16 }, () => 72 + Math.floor(r() * 24)), { step: 0.08, wave: 'square', gain: 0.18 }); })() },
  {
    id: 'bike-bell', name: 'Fahrradklingel',
    parts: repeat([2400, 3150, 4300].map((f, i) => T({ dur: 0.4, f, gain: 0.5 / (i + 1), am: { rate: 28, depth: 0.6 }, decay: true, a: 0.002 })), [0, 0.45]),
  },
  {
    id: 'cow', name: 'Kuh',
    parts: [T({ wave: 'sawtooth', dur: 1.5, gain: 0.45, a: 0.08, r: 0.3, f: [[0, 105], [0.3, 128], [1.4, 96]], filter: { type: 'lowpass', f: [[0, 300], [0.4, 950], [1.4, 260]], q: 5 } })],
  },
  { id: 'duck', name: 'Ente', parts: [0, 0.22, 0.44].map(quack) },
  {
    id: 'rooster', name: 'Kikeriki',
    parts: [[0, 0.14, 700, 900], [0.17, 0.12, 900, 950], [0.32, 0.12, 1000, 1050], [0.47, 0.7, 1150, 780]].map(([at, dur, a, b]) =>
      T({ wave: 'sawtooth', at, dur, gain: 0.55, f: [[0, a], [dur, b]], vib: dur > 0.3 ? { rate: 9, depth: 25 } : undefined, filter: { type: 'bandpass', f: 1800, q: 2 } })),
  },
  {
    id: 'cat', name: 'Miau',
    parts: [T({ wave: 'sawtooth', dur: 0.85, gain: 0.6, a: 0.05, r: 0.2, f: [[0, 480], [0.25, 880], [0.8, 560]], filter: { type: 'bandpass', f: [[0, 800], [0.3, 2100], [0.8, 900]], q: 3 } })],
  },
  { id: 'dog', name: 'Wuff wuff', parts: [...bark(0), ...bark(0.3)] },
  {
    id: 'frog', name: 'Frosch',
    parts: [0, 0.55].map((at) => T({ wave: 'square', at, dur: 0.38, gain: 0.25, f: [[0, 130], [0.37, 110]], am: { rate: 42, depth: 1 }, filter: { type: 'lowpass', f: 900, q: 3 } })),
  },
  { id: 'bloop', name: 'Blubb', parts: [0, 0.16, 0.28, 0.45, 0.55].map((at, i) => bloop(at, 180 + i * 60, 900 + i * 200)) },
  {
    id: 'whip', name: 'Peitsche',
    parts: [0, 0.55].map((at) => N({ at, dur: 0.18, gain: 0.7, a: 0.003, decay: true, filter: { type: 'highpass', f: [[0, 900], [0.05, 5500]], q: 1 } })),
  },
  {
    id: 'firework', name: 'Feuerwerk',
    parts: [
      N({ dur: 1.4, gain: 0.25, a: 0.3, filter: { type: 'bandpass', f: [[0, 300], [1.4, 3200]], q: 2 } }),
      T({ dur: 1.4, gain: 0.1, f: [[0, 400], [1.4, 2600]] }),
      N({ at: 1.45, dur: 1.2, gain: 0.8, a: 0.002, decay: true, filter: { type: 'lowpass', f: [[0, 3000], [1.1, 150]], q: 0.7 } }),
      ...(() => { const r = rng(3); return Array.from({ length: 18 }, () => N({ at: 1.7 + r() * 1.3, dur: 0.04, gain: 0.25, decay: true, filter: { type: 'highpass', f: 3000, q: 1 } })); })(),
    ],
  },
  { id: 'gong', name: 'Gong', parts: [[1, 1], [1.48, 0.6], [2.1, 0.4], [2.7, 0.3], [3.4, 0.15]].map(([r, g]) => T({ dur: 4, f: 110 * r, gain: 0.35 * g, a: 0.005, decay: true, vib: { rate: 3, depth: 1 } })) },
  { id: 'badumtss', name: 'Ba-dum-tss', parts: [drum(0, 190, 110, 0.5, 0.2), drum(0.18, 130, 70, 0.6, 0.25), drum(0.42, 70, 45, 0.6, 0.3), cymbal(0.42, 1.4)] },
  {
    id: 'drumroll', name: 'Trommelwirbel',
    parts: [
      N({ dur: 1.6, gain: 0.35, a: 1.4, r: 0.02, am: { rate: 28, depth: 0.9 }, filter: { type: 'bandpass', f: 2200, q: 0.8 } }),
      drum(1.6, 120, 40, 0.6, 0.6), cymbal(1.6, 1.8, 0.35),
    ],
  },
  { id: 'organ', name: 'Stadion-Orgel', parts: [67, 72, 76, 79, null, 76, 79].flatMap((m, i) => (m == null ? [] : [i === 6 ? 0.6 : 0.15].flatMap((len) => [T({ wave: 'square', at: i * 0.17, dur: len, f: midi(m), gain: 0.08 }), T({ at: i * 0.17, dur: len, f: midi(m) * 2, gain: 0.12 })]))) },
  { id: 'ref-whistle', name: 'Trillerpfeife', parts: [whistle(0, 0.18), whistle(0.26, 0.9)] },
  { id: 'end-whistle', name: 'Abpfiff', parts: [whistle(0, 0.22), whistle(0.32, 0.22), whistle(0.64, 1.0)] },
  { id: 'ding-dong', name: 'Ding-Dong', parts: [...bell(0, 76, { dur: 1.3 }), ...bell(0.55, 72, { dur: 1.8 })] },
  { id: 'xylo-up', name: 'Xylophon hoch', parts: [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96].flatMap((m, i) => mallet(i * 0.07, m, 0.25)) },
  {
    id: 'crowd-roar', name: 'Zuschauerjubel',
    parts: [
      N({ dur: 2.9, gain: 0.5, a: 0.18, r: 1.4, filter: { type: 'bandpass', f: [[0, 500], [0.4, 1300], [2.9, 800]], q: 0.6 } }),
      ...[262, 311, 370, 415, 494].map((f, i) => T({ wave: 'sawtooth', at: i * 0.04, dur: 2.6, gain: 0.07, a: 0.2, r: 1.2, f: [[0, f * 0.8], [0.35, f * 1.12], [2.6, f * 0.95]], vib: { rate: 5 + i * 0.7, depth: 9 }, filter: { type: 'bandpass', f: 1000, q: 0.8 } })),
      ...applause(0.3, 2.5, { seed: 21, n: 50, gain: 0.4 }),
    ],
  },
  {
    id: 'mosquito', name: 'Mücke',
    parts: [T({ wave: 'sawtooth', dur: 2.2, gain: 0.35, a: 0.6, r: 0.6, f: [[0, 560], [0.7, 640], [1.3, 520], [2.2, 700]], vib: { rate: 7, depth: 30 }, filter: { type: 'bandpass', f: 1300, q: 2 } })],
  },
  {
    id: 'splash', name: 'Platsch',
    parts: [N({ dur: 0.7, gain: 0.6, a: 0.003, decay: true, filter: { type: 'lowpass', f: [[0, 3500], [0.6, 400]], q: 1 } }), T({ dur: 0.12, f: [[0, 300], [0.11, 80]], gain: 0.4 }), bloop(0.5, 600, 1500, 0.2), bloop(0.65, 700, 1800, 0.15)],
  },
  { id: 'pop', name: 'Plopp', parts: [0, 0.35].map((at) => T({ at, dur: 0.07, f: [[0, 650], [0.06, 140]], gain: 0.55, a: 0.001, r: 0.02 })) },
  { id: 'bird', name: 'Vogel', parts: (() => { const r = rng(11); return Array.from({ length: 12 }, (_, i) => T({ at: i * 0.13 + r() * 0.05, dur: 0.07, f: [[0, 2800 + r() * 600], [0.06, 4200 + r() * 900]], gain: 0.3 })); })() },
  {
    id: 'squeaky', name: 'Quietscheente',
    parts: [0, 0.3].map((at) => T({ wave: 'square', at, dur: 0.22, gain: 0.25, f: [[0, 1100], [0.08, 1650], [0.21, 1150]], filter: { type: 'bandpass', f: 1600, q: 2 } })),
  },
  {
    id: 'oompah', name: 'Humpa-Humpa',
    parts: [
      ...[[0, 41], [0.6, 36], [1.2, 41]].map(([at, m]) => brass(at, 0.28, m, 0.35)),
      ...[0.3, 0.9].flatMap((at) => chord(at, 0.18, [65, 69, 72], 0.08)),
      brass(1.5, 0.15, 36, 0.3), brass(1.7, 0.6, 41, 0.35),
    ],
  },
  { id: 'twang', name: 'Lineal-Doing', parts: [T({ wave: 'sawtooth', dur: 1.1, gain: 0.8, f: [[0, 95], [1.1, 80]], am: { rate: 14, depth: 0.7 }, decay: true, a: 0.002, filter: { type: 'lowpass', f: 650, q: 4 } })] },
  { id: 'chicken', name: 'Gack-gack', parts: [[0, 0.1], [0.16, 0.1], [0.32, 0.45]].map(([at, dur]) => T({ wave: 'sawtooth', at, dur, gain: 0.55, f: [[0, 620], [dur, 820]], filter: { type: 'bandpass', f: 1500, q: 2.5 } })) },
].map(fit);

/** Besondere Fanfaren für 100, 200, 300 … Tore. */
export const MILESTONE_SOUNDS = [
  {
    id: 'anthem', name: 'Siegeshymne',
    parts: [
      N({ dur: 1.0, gain: 0.3, a: 0.9, r: 0.02, am: { rate: 26, depth: 0.9 }, filter: { type: 'bandpass', f: 1800, q: 0.8 } }),
      drum(1.0, 110, 45, 0.6, 0.6), cymbal(1.0, 1.6, 0.3),
      ...[[1.0, 0.18, 67], [1.2, 0.18, 72], [1.4, 0.18, 76], [1.6, 0.5, 79], [2.15, 0.18, 76], [2.35, 1.6, 79]].map(([at, d, m]) => brass(at, d, m, 0.28)),
      ...chord(2.35, 1.6, [60, 64, 67], 0.1),
      ...applause(2.4, 2.5, { seed: 5, n: 50, gain: 0.18 }),
    ],
  },
  {
    id: 'confetti', name: 'Konfetti-Regen',
    parts: [
      ...seq([60, 64, 67, 72, 76, 79, 84, 88, 91, 96], { step: 0.06, wave: 'square', gain: 0.09 }),
      ...[84, 88, 91, 96].flatMap((m, i) => bell(0.7 + i * 0.12, m, { dur: 1.6, gain: 0.18 })),
      ...chord(1.3, 1.8, [60, 64, 67, 72], 0.11),
      ...applause(1.3, 3.4, { seed: 9, n: 70, gain: 0.2 }),
    ],
  },
  {
    id: 'trophy', name: 'Pokal-Gong',
    parts: [
      ...[[1, 1], [1.48, 0.6], [2.1, 0.4], [2.7, 0.3]].map(([r, g]) => T({ dur: 3.5, f: 98 * r, gain: 0.3 * g, a: 0.005, decay: true })),
      ...[55, 59, 62, 67].map((m, i) => T({ wave: 'sawtooth', at: 0.5, dur: 3.5, gain: 0.06, a: 1, r: 1, f: midi(m + 12), vib: { rate: 4.5 + i * 0.3, depth: 3 }, filter: { type: 'lowpass', f: 1400, q: 1 } })),
      ...[[1.5, 0.15, 67], [1.68, 0.15, 67], [1.86, 0.15, 67], [2.05, 1.3, 74]].map(([at, d, m]) => brass(at, d, m, 0.28)),
      ...chord(2.05, 1.3, [62, 67, 71], 0.1),
    ],
  },
].map(fit);

/** Länge eines Sounds in Sekunden. */
export const soundDuration = (s) => Math.max(...s.parts.map((p) => p.at + p.dur));

/** Welche Meilenstein-Fanfare: jeder 1000er bekommt die Pokal-Fanfare, sonst reihum. */
export function milestoneSoundFor(milestone, step = 100) {
  const k = Math.round(milestone / step);
  if (k % 10 === 0) return MILESTONE_SOUNDS[2];
  return MILESTONE_SOUNDS[(k - 1) % 2];
}

/** Zufällige Auswahl ohne schnelle Wiederholung ("Beutel": erst alle 50, dann neu mischen). */
export function createShuffleBag(n, random = Math.random) {
  let bag = [], last = -1;
  return () => {
    if (!bag.length) {
      bag = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
      if (n > 1 && bag[bag.length - 1] === last) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
    }
    last = bag.pop();
    return last;
  };
}
