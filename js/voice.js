// Mikrofon + Offline-Spracherkennung (Vosk, WebAssembly) + Sprachausgabe.
//
// Warum nicht die eingebaute Browser-Erkennung? Auf dem iPhone ist sie in installierten Web-Apps nicht zuverlässig,
// auf Android piept sie bei jedem Neustart und schickt den Ton an Google. Vosk läuft auf beiden gleich:
// komplett auf dem Gerät, dauerhaft und mit einer festen Wortliste je Frage.
//
// Während die App selbst spricht oder einen Tor-Sound spielt, wird das Mikrofon ignoriert (hold/mute),
// damit sie sich nicht selbst zuhört.

import { setMicActive } from './sounds.js';

const LIB = 'vendor/vosk/vosk.js';
const MODEL = 'vendor/vosk/vosk-model-small-de-0.15.tar.gz';
export const VOICE_CACHE = 'kicker-voice-download';

let speaking = 0, mutedUntil = 0;
const keep = new Set(); // Chrome räumt laufende Ansagen sonst weg und meldet kein Ende
const muted = () => speaking > 0 || performance.now() < mutedUntil;
export function mute(ms) { mutedUntil = Math.max(mutedUntil, performance.now() + ms); }

/** Text vorlesen. Das Promise endet, wenn die Ansage fertig ist (oder nicht möglich war). */
export function speak(text, { interrupt = false } = {}) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    if (interrupt) speechSynthesis.cancel();
    let over = false, timer = null;
    const end = () => {
      if (over) return;
      over = true; clearTimeout(timer); keep.delete(u);
      speaking--; mute(300); resolve();
    };
    // Manche Geräte melden das Ende nie: nach großzügig geschätzter Sprechzeit trotzdem weitermachen
    const limit = () => { clearTimeout(timer); timer = setTimeout(end, 2500 + text.length * 110); };
    u.onstart = limit; u.onend = end; u.onerror = end;
    speaking++; keep.add(u);
    timer = setTimeout(end, 15000 + text.length * 110); // kann noch in der Warteschlange stehen
    if (!speechSynthesis.speaking) limit();
    try { speechSynthesis.speak(u); } catch { end(); }
  });
}

/** iPhone: Die erste Ansage muss direkt aus einem Tippen kommen, sonst bleiben alle späteren stumm. */
export function primeSpeech() {
  if (primeSpeech.done || !('speechSynthesis' in window)) return;
  primeSpeech.done = true;
  const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'de-DE';
  speechSynthesis.speak(u);
}

function loadLib() {
  if (window.Vosk) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = LIB; s.onload = resolve;
    s.onerror = () => { s.remove(); reject(new Error('Spracherkennung konnte nicht geladen werden')); };
    document.head.appendChild(s);
  });
}

/** Sprachmodell mit Fortschritt laden. Der Service Worker gibt es danach an die Erkennung weiter. */
async function prefetchModel(onProgress) {
  const r = await fetch(MODEL);
  if (!r.ok) throw new Error(`Sprachmodell nicht erreichbar (${r.status})`);
  const total = Number(r.headers.get('Content-Length')) || 46476437;
  const reader = r.body.getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
    onProgress(Math.min(1, n / total));
  }
  const cache = await caches.open(VOICE_CACHE);
  await cache.put(MODEL, new Response(new Blob(chunks), { headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(n) } }));
}

export class Listener {
  constructor({ onText = () => {}, onPartial = () => {}, onLost = () => {} } = {}) {
    Object.assign(this, { onText, onPartial, onLost });
    this.model = null; this.stream = null; this.ctx = null; this.rec = null; this.words = null;
  }
  get active() { return !!this.stream; }

  /** Muss beim ersten Mal aus einem Tippen heraus aufgerufen werden (Mikrofon-Freigabe, iOS-Tonregeln). */
  async start({ firstTime = false, onProgress = () => {} } = {}) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices?.getUserMedia || !AC || !window.WebAssembly) throw new Error('Dieser Browser unterstützt keine Sprachsteuerung');
    const ctx = new AC();
    ctx.resume().catch(() => {});
    setMicActive(true);
    let stream;
    try {
      // Ohne Echo-Unterdrückung: Android schaltet den Ton sonst auf "Telefonat" um und macht die Tor-Sounds leise.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
      if (!this.model) {
        if (firstTime && 'caches' in window) await prefetchModel(onProgress);
        onProgress(1);
        await loadLib();
        this.model = await window.Vosk.createModel(MODEL, -2);
        if ('caches' in window) caches.delete(VOICE_CACHE).catch(() => {});
      }
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {}); setMicActive(false);
      throw err?.name === 'NotAllowedError' ? new Error('Mikrofon ist nicht freigegeben') : err;
    }
    this.ctx = ctx; this.stream = stream;
    stream.getAudioTracks()[0].onended = () => { this.stop(); this.onLost(); };
    this.src = ctx.createMediaStreamSource(stream);
    this.node = ctx.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => {
      if (!this.rec || muted()) return;
      this.rec.acceptWaveformFloat(new Float32Array(e.inputBuffer.getChannelData(0)), ctx.sampleRate);
    };
    this.src.connect(this.node); this.node.connect(ctx.destination);
    if (this.words) this.listen(this.words);
  }

  /** Ab jetzt auf diese Wörter/Sätze hören. */
  listen(words) {
    this.words = words;
    if (!this.model || !this.ctx) return;
    this.pause(); this.words = words;
    const rec = new this.model.KaldiRecognizer(this.ctx.sampleRate, JSON.stringify(words));
    rec.on('result', (m) => { const t = m.result?.text; if (t && this.rec === rec) this.onText(t); });
    rec.on('partialresult', (m) => { const t = m.result?.partial; if (t && this.rec === rec) this.onPartial(t); });
    this.rec = rec;
  }
  /** Nicht mehr zuhören, bis listen() kommt. */
  pause() { const r = this.rec; this.rec = null; this.words = null; try { r?.remove(); } catch { /* schon weg */ } }

  /** Nach Anruf oder App-Wechsel hält das iPhone den Ton an. */
  wake() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  stop() {
    this.pause();
    if (this.node) this.node.onaudioprocess = null;
    this.src?.disconnect(); this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.ctx?.close().catch(() => {});
    this.ctx = this.stream = this.src = this.node = null;
    setMicActive(false);
  }
}
