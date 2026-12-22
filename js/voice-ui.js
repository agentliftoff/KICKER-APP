// Verbindet Mikrofon (voice.js) und Frage-Ablauf (voice-dialog.js) mit der Oberfläche:
// Mikrofon-Knopf, Einschalten, und die große Frage-Ansicht. Jede Frage lässt sich auch per Tipp beantworten.

import { Listener, speak, primeSpeech } from './voice.js';
import { SetupDialog, WAKE_WORDS, isWake } from './voice-dialog.js';

const ANSWER_MS = 10000, MAX_REPEATS = 2;

/**
 * app: { players(), running(), start({mode, lineup}), toast(text, ms), getSetting(key), setSetting(key, value) }
 * Rückgabe: { get busy, openDialog }
 */
export function setupVoice(app) {
  const root = document.createElement('div');
  root.innerHTML = `
    <button id="voice-fab" class="voice-fab" type="button" aria-label="Sprachsteuerung"><span>🎙️</span><small></small></button>
    <div id="voice-panel" class="voice-panel hidden" role="dialog" aria-modal="true" aria-live="polite">
      <div class="voice-box">
        <h2 id="voice-title"></h2>
        <p id="voice-info" class="muted"></p>
        <div id="voice-options" class="voice-options"></div>
        <p id="voice-heard" class="voice-heard"></p>
        <div class="row wrap" id="voice-foot"></div>
      </div>
    </div>`;
  document.body.append(...root.children);
  const $ = (s) => document.querySelector(s);
  const fab = $('#voice-fab'), panel = $('#voice-panel');
  let dialog = null, timer = null, turn = 0, repeats = 0, starting = false;

  const mic = new Listener({
    onText: (t) => {
      if (!dialog) { if (isWake(t)) openDialog(); return; }
      answer(t);
    },
    onPartial: (t) => { if (dialog) { $('#voice-heard').textContent = `„${t}“`; armTimer(); } },
    onLost: () => { render(); app.toast('Mikrofon wurde unterbrochen. Tippe auf 🎙️, um es wieder einzuschalten.', 5000); },
  });

  function render() {
    fab.classList.toggle('on', mic.active);
    fab.classList.toggle('loading', starting);
    fab.querySelector('small').textContent = starting ? 'lädt …' : mic.active ? '„Neues Spiel“' : 'Sprache aus';
    const b = $('#btn-voice');
    if (b) { b.textContent = mic.active ? '🎙️ Sprachsteuerung ausschalten' : '🎙️ Sprachsteuerung einschalten'; b.disabled = starting; }
  }
  function showPanel({ title, info = '', options = [], foot = [] }) {
    $('#voice-title').textContent = title; $('#voice-info').textContent = info; $('#voice-heard').textContent = '';
    const fill = (box, list) => {
      box.innerHTML = '';
      for (const o of list) { const b = document.createElement('button'); b.type = 'button'; b.textContent = o.label; if (o.primary) b.className = 'primary'; b.onclick = o.run; box.appendChild(b); }
    };
    fill($('#voice-options'), options); fill($('#voice-foot'), foot);
    panel.classList.remove('hidden');
  }
  const hidePanel = () => panel.classList.add('hidden');

  // ---------- Ein/Aus ----------
  async function enable() {
    if (starting || mic.active) return;
    primeSpeech();
    starting = true; render();
    const firstTime = !(await app.getSetting('voiceModelReady'));
    try {
      await mic.start({ firstTime, onProgress: (p) => { if (firstTime) $('#voice-info').textContent = p < 1 ? `Lade Sprachmodell … ${Math.round(p * 100)} %` : 'Richte Spracherkennung ein …'; } });
      await app.setSetting('voiceModelReady', true); await app.setSetting('voiceOn', true);
      if (!dialog) mic.listen(WAKE_WORDS);
      if (firstTime) { hidePanel(); speak('Sprachsteuerung ist an. Sag: Neues Spiel.'); }
      app.toast('🎙️ Sag „Neues Spiel“', 3500);
    } catch (err) {
      hidePanel(); app.toast(`Sprachsteuerung nicht möglich: ${err.message}`, 6000);
    } finally { starting = false; render(); }
  }
  async function askEnable() {
    primeSpeech();
    if (await app.getSetting('voiceModelReady')) return enable();
    showPanel({
      title: 'Sprachsteuerung einschalten',
      info: 'Einmalig werden etwa 50 MB geladen, am besten im WLAN. Danach läuft die Erkennung komplett auf dem Handy, es wird kein Ton gespeichert oder verschickt.',
      options: [{ label: 'Laden und einschalten', primary: true, run: () => { $('#voice-options').innerHTML = ''; $('#voice-foot').innerHTML = ''; $('#voice-info').textContent = 'Mikrofon freigeben …'; enable(); } }],
      foot: [{ label: 'Später', run: hidePanel }],
    });
  }
  function disable() { closeDialog(); mic.stop(); app.setSetting('voiceOn', false); render(); }

  fab.onclick = () => (mic.active ? openDialog() : askEnable());
  const btn = $('#btn-voice');
  if (btn) btn.onclick = () => (mic.active ? disable() : askEnable());
  // War die Sprachsteuerung zuletzt an, reicht nach dem Öffnen der App das erste Tippen irgendwo.
  // (Browser geben das Mikrofon und den Ton erst nach einer Berührung frei.)
  app.getSetting('voiceOn').then((on) => {
    if (!on) return;
    document.addEventListener('click', (e) => { if (!e.target.closest?.('#voice-fab, #btn-voice')) enable(); }, { once: true });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) mic.wake(); });

  // ---------- Frage-Ablauf ----------
  function openDialog() {
    if (dialog) return;
    const players = app.players();
    if (players.length < 3) { app.toast('Bitte zuerst mindestens 3 Spieler anlegen'); return; }
    dialog = new SetupDialog({ players, running: app.running() });
    repeats = 0;
    ask();
  }
  function closeDialog() {
    if (!dialog) return;
    dialog = null; turn++; clearTimeout(timer); hidePanel();
    if (mic.active) mic.listen(WAKE_WORDS);
  }
  async function ask() {
    const d = dialog, my = ++turn, q = d.question();
    clearTimeout(timer); mic.pause();
    showPanel({
      title: q.title, info: d.step === 'confirm' ? d.summary() : d.ack,
      options: q.options.map((o) => ({ label: o.label, run: () => answer(o.text) })),
      foot: [{ label: '↶ Zurück', run: () => answer('zurück') }, { label: '✕ Abbrechen', run: () => answer('abbrechen') }],
    });
    await speak(q.say, { interrupt: true });
    if (turn !== my) return;
    if (mic.active) { mic.listen(q.words); $('#voice-heard').textContent = '🎙️ Ich höre …'; }
    armTimer();
  }
  function armTimer() {
    clearTimeout(timer);
    if (!mic.active) return; // ohne Mikrofon wird getippt, das darf dauern
    timer = setTimeout(() => {
      if (!dialog) return;
      if (repeats++ < MAX_REPEATS) { dialog.ack = ''; ask(); return; }
      closeDialog(); speak('Okay, ich breche ab. Sag Neues Spiel, wenn es losgeht.');
    }, ANSWER_MS);
  }
  function answer(text) {
    if (!dialog) return;
    const d = dialog;
    if (!d.hear(text)) { $('#voice-heard').textContent = `„${text}“ habe ich nicht verstanden`; return; }
    repeats = 0;
    if (d.cancelled) { const goesOn = app.running(); closeDialog(); speak(goesOn ? 'Okay, das laufende Spiel geht weiter.' : 'Okay, abgebrochen.', { interrupt: true }); return; }
    if (d.done) { const r = d.result; closeDialog(); speak('Los geht’s!', { interrupt: true }); app.start(r); return; }
    ask();
  }

  render();
  return { get busy() { return !!dialog; }, openDialog };
}
