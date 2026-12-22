// Spielt die Sounds aus sound-library.js mit Web Audio ab.
// iPhone/iPad (Safari) und Android (Chrome) erlauben Ton erst nach einer Berührung des Bildschirms:
// Deshalb wird der Audio-Kontext beim ersten Tippen irgendwo in der App "entsperrt".

import { GOAL_SOUNDS, MILESTONE_SOUNDS, createShuffleBag, soundDuration, milestoneSoundFor } from './sound-library.js';

let ctx = null, master = null, noiseBuf = null;
let enabled = true, volume = 0.8, micActive = false;
const nextGoalSound = createShuffleBag(GOAL_SOUNDS.length);

function ensureContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    master = ctx.createGain(); master.gain.value = volume;
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return ctx;
}

/** Hört die Sprachsteuerung gerade zu? Auf dem iPhone schaltet 'playback' das Mikrofon stumm. */
export function setMicActive(on) {
  micActive = on;
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'play-and-record' : 'playback'; } catch { /* älteres iOS */ }
}

/** Muss aus einem Tipp/Klick heraus aufgerufen werden (iOS-Regel). */
export function unlockAudio() {
  // iOS 17+: Ton auch spielen, wenn der Stummschalter an ist (wie bei Video-Apps)
  try { if (navigator.audioSession) navigator.audioSession.type = micActive ? 'play-and-record' : 'playback'; } catch { /* älteres iOS */ }
  const c = ensureContext();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  // Ein stiller Mini-Ton schaltet auf älteren iPhones die Ausgabe endgültig frei
  const src = c.createBufferSource(); src.buffer = c.createBuffer(1, 1, c.sampleRate); src.connect(c.destination); src.start(0);
}

export function installAudioUnlock(target = document) {
  const h = () => unlockAudio();
  for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) target.addEventListener(ev, h, { passive: true });
  // Nach dem Zurückkehren in die App (iOS pausiert den Ton im Hintergrund)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });
}

export function setSoundOptions({ enabled: e, volume: v } = {}) {
  if (e != null) enabled = !!e;
  if (v != null) { volume = Math.max(0, Math.min(1, v)); if (master) master.gain.value = volume; }
}
export const soundOptions = () => ({ enabled, volume });
export const audioReady = () => !!ctx && ctx.state === 'running';

function automate(param, f, t0, ramp) {
  if (typeof f === 'number') { param.setValueAtTime(f, t0); return; }
  param.setValueAtTime(f[0][1], t0 + f[0][0]);
  for (const [t, v] of f.slice(1)) (ramp === 'lin' ? param.linearRampToValueAtTime(v, t0 + t) : param.exponentialRampToValueAtTime(Math.max(v, 1), t0 + t));
}

function lfo(c, rate, depth, target, t0, t1) {
  const o = c.createOscillator(), g = c.createGain();
  o.frequency.value = rate; g.gain.value = depth; o.connect(g); g.connect(target); o.start(t0); o.stop(t1);
}

function renderPart(c, out, p, t0) {
  const start = t0 + p.at, end = start + p.dur;
  let src;
  if (p.kind === 'noise') {
    src = c.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    src.start(start, Math.random() * 1.5); src.stop(end + 0.05);
  } else {
    src = c.createOscillator(); src.type = p.wave;
    automate(src.frequency, p.f, start, p.ramp);
    if (p.vib) lfo(c, p.vib.rate, p.vib.depth, src.frequency, start, end);
    src.start(start); src.stop(end + 0.05);
  }
  let node = src;
  if (p.filter) {
    const fl = c.createBiquadFilter(); fl.type = p.filter.type; fl.Q.value = p.filter.q ?? 1;
    automate(fl.frequency, p.filter.f, start, 'exp');
    node.connect(fl); node = fl;
  }
  if (p.am) {
    const trem = c.createGain(); trem.gain.value = 1 - p.am.depth / 2;
    lfo(c, p.am.rate, p.am.depth / 2, trem.gain, start, end);
    node.connect(trem); node = trem;
  }
  const env = c.createGain(), g = env.gain, peak = p.gain;
  g.setValueAtTime(0, start);
  g.linearRampToValueAtTime(peak, start + p.a);
  if (p.decay) g.exponentialRampToValueAtTime(0.0005, end);
  else { g.setValueAtTime(peak, Math.max(start + p.a, end - p.r)); g.linearRampToValueAtTime(0, end); }
  node.connect(env); env.connect(out);
}

/** Spielt einen Sound; gibt die Länge in Sekunden zurück (0, wenn kein Ton möglich ist). */
export function playSound(sound, { force = false } = {}) {
  if (!enabled && !force) return 0;
  const c = ensureContext();
  if (!c) return 0;
  if (c.state !== 'running') c.resume().catch(() => {});
  const t0 = c.currentTime + 0.03;
  for (const p of sound.parts) renderPart(c, master, p, t0);
  return soundDuration(sound);
}

export const playGoalSound = () => playSound(GOAL_SOUNDS[nextGoalSound()]);
export const playMilestoneSound = (milestone) => playSound(milestoneSoundFor(milestone));
export { GOAL_SOUNDS, MILESTONE_SOUNDS };

/** Für Tests im Browser: rendert einen Sound ohne Lautsprecher (OfflineAudioContext). */
export async function renderOffline(sound, sampleRate = 22050) {
  const len = Math.ceil((soundDuration(sound) + 0.1) * sampleRate);
  const off = new OfflineAudioContext(1, len, sampleRate);
  const saved = [ctx, master, noiseBuf];
  ctx = off; master = off.destination;
  noiseBuf = off.createBuffer(1, sampleRate * 2, sampleRate);
  const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  for (const p of sound.parts) renderPart(off, master, p, 0);
  [ctx, master, noiseBuf] = saved;
  return off.startRendering();
}
