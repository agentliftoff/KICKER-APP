// UI der Kicker-Stats-App: Kamera, Kalibrierung, Live-Spiel, Setup, Statistik, Verlauf.

import { db } from './db.js';
import { APP_VERSION, DEFAULT_TABLE, DEFAULT_DETECTION, DEFAULT_SPECIALS, SPECIAL_LABELS, ROD_LAYOUT } from './config.js';
import { tableHomography, applyHomography, computeHomography, pointInPolygon } from './geometry.js';
import { BallTracker, sampleColor } from './tracker.js';
import { autoCalibrate, swapSides } from './autocalib.js';
import { MatchEngine } from './engine.js';
import { computeStats, careerGoalCounts, milestoneReached } from './stats.js';
import { installAudioUnlock, unlockAudio, setSoundOptions, playGoalSound, playMilestoneSound, playSound, GOAL_SOUNDS, MILESTONE_SOUNDS } from './sounds.js';
import { simulateGame, simulateSeries } from './sim.js';
import { renderStats } from './dashboard.js';
import { Sync } from './sync.js';
import { setupShare } from './share.js';
import { computeRanking } from './ranking.js';
import { renderHome } from './home.js';
import { goalSplash } from './effects.js';
import { missingDefaults, canAutoFill, sortPlayers } from './players.js';
import { TEAM, WIN_SCORE, MODES, isRoundMode, isSolo, createSeries, recordSeriesGame, lineupForGame, seriesTag, collectRounds } from './series.js';
import { speak, mute } from './voice.js';
import { setupVoice } from './voice-ui.js';

const $ = (s) => document.querySelector(s);
// Alle Änderungen an Spielern/Spielen laufen über sync: lokal speichern + (falls Gruppe verbunden) mit allen teilen.
const sync = new Sync(db, { onChange: () => reloadData(), onStatus: (s) => { state.syncStatus = s; updateTopStatus(); } });
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const state = {
  players: [], games: [],
  settings: { table: { ...DEFAULT_TABLE }, detection: { ...DEFAULT_DETECTION }, specials: { ...DEFAULT_SPECIALS } },
  calib: null,          // { corners:[{x,y}] normiert 0..1, ball:{h,s,v}, auto?, rods?, goalCenter?, teamColors? }
  lineup: null,
  solo: null,           // Aufstellung für 1 gegen 2: { side: 'A'|'B', player, D, O } (D/O = Zweierteam)
  mode: 'single',       // 'single' = Einzelspiel, 'bo3' = Best of 3, 'solo3' = 1 gegen 2 (wird bei jedem Spielstart gewählt)
  series: null,         // laufende Runde (Best of 3 oder 1 gegen 2)
  engine: null, gameStartedAt: null,
  running: false, calibrating: null, trail: [],
};

// ---------- Hilfen ----------
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
// Namen kommen jetzt auch von anderen Handys -> HTML-Sonderzeichen entfernen, da sie in innerHTML landen
const nameOf = (id) => String(state.players.find((p) => p.id === id)?.name ?? 'Unbekannt').replace(/[<>&"'`]/g, '');
function say(text) {
  if (!voice?.busy) speak(text); // nicht in die Fragen der Sprachsteuerung hineinreden
}
/** Tischmaße inkl. automatisch vermessener Stangen und Tor-Mitten. */
function tableNow() {
  const t = { ...state.settings.table };
  if (state.calib?.rods?.length === t.rods.length) t.rods = state.calib.rods;
  if (state.calib?.goalCenter) t.goalCenter = state.calib.goalCenter;
  return t;
}
const fmtTime = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- Navigation ----------
function show(view) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $(`#view-${view}`).classList.remove('hidden');
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  scrollTo(0, 0);
  if (view === 'home') refreshHome();
  if (view === 'stats') refreshStats();
  if (view === 'history') renderHistory();
  if (view === 'live') resizeOverlay();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
$('#btn-new-game').onclick = () => show('setup');

// ---------- Laden ----------
async function load() {
  state.players = sortPlayers(await db.allPlayers());
  state.games = await db.allGames();
  const s = await db.getSetting('settings');
  if (s) state.settings = { table: { ...DEFAULT_TABLE, ...s.table }, detection: { ...DEFAULT_DETECTION, ...s.detection }, specials: { ...DEFAULT_SPECIALS, ...s.specials } };
  state.calib = (await db.getSetting('calib')) ?? null;
  if (state.calib?.ball) state.settings.detection.ball = state.calib.ball;
  state.lineup = (await db.getSetting('lineup')) ?? null;
  const snd = { enabled: true, volume: 0.8, ...(await db.getSetting('sound')) };
  setSoundOptions(snd); $('#chk-sound').checked = snd.enabled; $('#rng-volume').value = Math.round(snd.volume * 100);
  $('#chk-autonext').checked = (await db.getSetting('autonext')) ?? true;
  state.solo = (await db.getSetting('solo')) ?? null;
  setMode((await db.getSetting('mode')) ?? 'single');
  renderPlayers(); renderLineup(); renderSettingsForm(); updateTopStatus(); refreshHome();
  $('#about').innerHTML = `Version ${APP_VERSION} · Erkennung läuft komplett auf dem Gerät, es werden keine Videos gespeichert oder hochgeladen.`;
}

function updateTopStatus() {
  const c = state.calib?.corners ? (state.calib.auto ? '🎯 Tisch erkannt' : '📐 kalibriert') : '🎯 Tisch nicht erkannt';
  const st = state.syncStatus, icon = { ok: '☁️✓', connecting: '☁️…', offline: '☁️✕', error: '☁️⚠' }[st?.state];
  const cloud = icon ? ` · ${icon}${st.pending ? ` ${st.pending} offen` : ''}` : '';
  $('#top-status').textContent = `${state.games.length} Spiele · ${c}${cloud}`;
}

/** Neue Daten aus der Gruppe: Listen neu laden und die sichtbare Ansicht aktualisieren. */
async function reloadData() {
  state.players = sortPlayers(await db.allPlayers());
  state.games = await db.allGames();
  renderPlayers(); if (!state.engine) renderLineup(); updateTopStatus();
  refreshHome();
  if (!$('#view-stats').classList.contains('hidden')) refreshStats();
  if (!$('#view-history').classList.contains('hidden')) renderHistory();
}

// ---------- Spieler & Aufstellung ----------
async function addDefaultPlayers() {
  for (const p of missingDefaults(state.players)) await sync.savePlayer(p);
  await reloadData();
}
/** Tobi, Olli, Kay und Basti einmalig anlegen. In einer Gruppe erst, wenn deren Spieler geladen sind. */
async function ensureDefaultPlayers() {
  if (sync.enabled) { await sync.syncNow(); if (sync.error) return; }
  if (await db.getSetting('defaultPlayersDone')) return;
  state.players = sortPlayers(await db.allPlayers());
  if (canAutoFill(state.players)) await addDefaultPlayers();
  await db.setSetting('defaultPlayersDone', true);
}
$('#btn-default-players').onclick = addDefaultPlayers;
function renderPlayers() {
  const ul = $('#player-list'); ul.innerHTML = '';
  state.players.forEach((p, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="swatch" style="background:var(--p${(i % 4) + 1})"></span><span></span><button title="Entfernen">✕</button>`;
    li.children[1].textContent = p.name;
    li.querySelector('button').onclick = async () => {
      if (!confirm(`${p.name} entfernen? Gespeicherte Spiele bleiben erhalten.`)) return;
      await sync.removePlayer(p.id); state.players = state.players.filter((x) => x.id !== p.id); renderPlayers(); renderLineup();
    };
    ul.appendChild(li);
  });
  $('#btn-default-players').classList.toggle('hidden', !missingDefaults(state.players).length);
}
$('#player-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#player-name').value.trim(); if (!name) return;
  const p = { id: uid(), name, createdAt: Date.now() };
  await sync.savePlayer(p); state.players = sortPlayers([...state.players, p]); $('#player-name').value = '';
  renderPlayers(); renderLineup();
});

const SLOTS = [['A', 'D'], ['A', 'O'], ['B', 'D'], ['B', 'O']];
function renderLineup() {
  if (!state.lineup || SLOTS.some(([t, p]) => !state.players.find((x) => x.id === state.lineup[t]?.[p]))) {
    const ids = state.players.map((p) => p.id);
    state.lineup = ids.length >= 4 ? { A: { D: ids[0], O: ids[1] }, B: { D: ids[2], O: ids[3] } } : null;
  }
  for (const [t, p] of SLOTS) {
    const sel = $(`#sel-${t}${p}`); sel.innerHTML = '';
    for (const pl of state.players) {
      const o = document.createElement('option'); o.value = pl.id; o.textContent = pl.name;
      if (state.lineup?.[t][p] === pl.id) o.selected = true;
      sel.appendChild(o);
    }
    sel.onchange = () => { readLineup(); };
  }
  renderSolo();
  updateNames();
}
/** Auswahl für 1 gegen 2: wer allein spielt, auf welcher Seite, und das Zweierteam. */
function renderSolo() {
  const ids = state.players.map((p) => p.id), s = state.solo;
  if (!s || new Set([s.player, s.D, s.O]).size < 3 || [s.player, s.D, s.O].some((id) => !ids.includes(id))) {
    state.solo = ids.length >= 3 ? { side: s?.side ?? 'A', player: ids[0], D: ids[1], O: ids[2] } : null;
  }
  for (const [key, el] of [['player', '#sel-solo'], ['D', '#sel-pairD'], ['O', '#sel-pairO']]) {
    const sel = $(el); sel.innerHTML = '';
    for (const pl of state.players) sel.add(new Option(pl.name, pl.id, false, state.solo?.[key] === pl.id));
    sel.onchange = readSolo;
  }
  $('#sel-side').value = state.solo?.side ?? 'A'; $('#sel-side').onchange = readSolo;
}
function readSolo() {
  state.solo = { side: $('#sel-side').value, player: $('#sel-solo').value, D: $('#sel-pairD').value, O: $('#sel-pairO').value };
  db.setSetting('solo', state.solo);
}
function soloLineup() {
  const { side, player, D, O } = state.solo, solo = { D: player, O: player }, pair = { D, O };
  return side === 'A' ? { A: solo, B: pair } : { A: pair, B: solo };
}
function readLineup() {
  const l = { A: {}, B: {} };
  for (const [t, p] of SLOTS) l[t][p] = $(`#sel-${t}${p}`).value;
  state.lineup = l; db.setSetting('lineup', l); updateNames();
  return l;
}
function updateNames() {
  const l = state.engine?.lineup ?? state.lineup;
  const text = (t) => (isSolo(l, t) ? `allein ${nameOf(l[t].D)}` : `hinten ${nameOf(l[t].D)} · vorne ${nameOf(l[t].O)}`);
  $('#name-a').textContent = l ? text('A') : TEAM.A;
  $('#name-b').textContent = l ? text('B') : TEAM.B;
}
const teamNames = (l, t) => (isSolo(l, t) ? nameOf(l[t].D) : `${nameOf(l[t].D)} & ${nameOf(l[t].O)}`);
const teamPositions = (l, t) => (isSolo(l, t) ? `${nameOf(l[t].D)} allein` : `${nameOf(l[t].D)} hinten, ${nameOf(l[t].O)} vorne`);

// ---------- Spielmodus: Einzelspiel / Best of 3 / 1 gegen 2 ----------
function setMode(m) {
  state.mode = MODES[m] ? m : 'single';
  document.querySelectorAll('input[name="mode"]').forEach((r) => { r.checked = r.value === state.mode; });
  $('#lineup-teams').classList.toggle('hidden', state.mode === 'solo3');
  $('#lineup-solo').classList.toggle('hidden', state.mode !== 'solo3');
  $('#btn-rotate').classList.toggle('hidden', state.mode === 'solo3');
}
document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener('change', () => { setMode(r.value); db.setSetting('mode', state.mode); }));
function updateSeriesBar() {
  const bar = $('#series-bar'), s = state.series;
  bar.classList.toggle('hidden', !s);
  if (!s) return;
  bar.innerHTML = `${MODES[s.mode].label} · Spiel ${s.gameNo} · Runde <span class="pill-A">${TEAM.A} ${s.wins.A}</span> : <span class="pill-B">${s.wins.B} ${TEAM.B}</span>`;
}

/** Rotation: alle 3 möglichen Paarungen reihum, Positionen und Seiten wechseln. */
function nextLineup(prev) {
  const ids = state.players.slice(0, 4).map((p) => p.id);
  if (ids.length < 4) return null;
  const [a, b, c, d] = ids;
  const pairings = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const key = (l) => [l.A.D, l.A.O].sort().join() + '|' + [l.B.D, l.B.O].sort().join();
  let idx = -1, flip = false;
  if (prev) {
    idx = pairings.findIndex(([x, y]) => [x.slice().sort().join() + '|' + y.slice().sort().join(), y.slice().sort().join() + '|' + x.slice().sort().join()].includes(key(prev)));
    flip = prev.A.D === pairings[Math.max(idx, 0)][0][0] || prev.A.D === pairings[Math.max(idx, 0)][1][0];
  }
  const n = (idx + 1) % 3, [x, y] = pairings[n];
  const round = Math.floor(state.games.length / 3) % 2 === 1;
  const sw = flip !== round;
  return { A: { D: sw ? x[1] : x[0], O: sw ? x[0] : x[1] }, B: { D: sw ? y[1] : y[0], O: sw ? y[0] : y[1] } };
}
$('#btn-rotate').onclick = () => { const l = nextLineup(state.lineup); if (!l) return toast('Mindestens 4 Spieler anlegen'); state.lineup = l; db.setSetting('lineup', l); renderLineup(); };
$('#chk-autonext').onchange = (e) => db.setSetting('autonext', e.target.checked);

$('#btn-start').onclick = () => {
  if (state.mode === 'solo3') {
    if (state.players.length < 3) return toast('Bitte zuerst 3 Spieler anlegen');
    readSolo();
    if (new Set([state.solo.player, state.solo.D, state.solo.O]).size < 3) return toast('Jeder Spieler darf nur einmal aufgestellt sein');
    return startMatch('solo3', soloLineup());
  }
  if (state.players.length < 4) return toast('Bitte zuerst 4 Spieler anlegen');
  const l = readLineup();
  if (new Set(Object.values(l.A).concat(Object.values(l.B))).size < 4) return toast('Jeder Spieler darf nur einmal aufgestellt sein');
  startMatch(state.mode, l);
};

/** Neues Spiel bzw. neue Runde beginnen (vom Knopf oder per Sprache). */
function startMatch(mode, lineup) {
  state.series = isRoundMode(mode) ? createSeries(uid(), lineup, Date.now(), mode) : null;
  startGame(state.series ? lineupForGame(state.series) : lineup);
  show('live');
  if (!state.running) toast('Spiel bereit – jetzt Kamera starten');
}
/** Per Sprache gewählte Aufstellung übernehmen, damit sie auch im Formular steht. */
function startByVoice({ mode, lineup }) {
  if (mode === 'solo3') {
    const side = isSolo(lineup, 'A') ? 'A' : 'B', pair = lineup[side === 'A' ? 'B' : 'A'];
    state.solo = { side, player: lineup[side].D, D: pair.D, O: pair.O }; db.setSetting('solo', state.solo);
  } else { state.lineup = lineup; db.setSetting('lineup', lineup); }
  setMode(mode); db.setSetting('mode', mode); renderLineup();
  startMatch(mode, lineup);
  // Das Handy liegt schon am Tisch: Kamera ohne weiteren Tipp starten (klappt, wenn sie einmal freigegeben wurde)
  if (!state.running) startCamera();
}
/** Würde ein neues Spiel gerade einen Spielstand verwerfen? */
const matchInProgress = () => (!!state.engine && !state.engine.finished && state.engine.goals.length > 0)
  || (!!state.series && !state.series.done && state.series.gameNo > 1);

// ---------- Spiel ----------
function startGame(lineup) {
  state.engine = new MatchEngine({
    // Ein Spiel endet immer bei 10 Toren; 1 Tor Vorsprung reicht (kein "2 Tore Abstand")
    lineup, table: tableNow(), detection: { ...state.settings.detection, targetScore: WIN_SCORE }, specials: state.settings.specials, onEvent,
  });
  state.gameStartedAt = Date.now();
  $('#ticker').innerHTML = '';
  $('#banner').classList.add('hidden');
  updateScore(); updateNames(); updateSeriesBar();
  const pos = (t) => teamPositions(lineup, t);
  const what = state.series ? `${MODES[state.series.mode].label}, Spiel ${state.series.gameNo}` : 'Einzelspiel';
  addTicker(`Anpfiff (${what}): <span class="pill-A">${TEAM.A}</span> ${pos('A')} gegen <span class="pill-B">${TEAM.B}</span> ${pos('B')}`);
}

function updateScore() {
  const s = state.engine?.score ?? { A: 0, B: 0 };
  $('#score-a').textContent = s.A; $('#score-b').textContent = s.B;
}
function addTicker(html) {
  const li = document.createElement('li'); li.innerHTML = html;
  $('#ticker').prepend(li);
}
function goalText(g) {
  const tags = g.tags.map((t) => `${SPECIAL_LABELS[t].icon} ${SPECIAL_LABELS[t].label}`).join(', ');
  const who = g.scorer ? nameOf(g.scorer) : 'unbekannt';
  const how = g.ownGoal ? `Eigentor von ${who}` : `${who}${g.scorerRod ? ` (${g.scorerRod})` : ''}`;
  const speed = g.speedKmh ? ` · ${g.speedKmh.toFixed(1)} km/h` : '';
  const assist = g.assist ? ` · Vorlage ${nameOf(g.assist)}` : '';
  return `<span class="pill-${g.scoringTeam}">Tor ${TEAM[g.scoringTeam]}</span>: ${how}${assist}${speed}${tags ? ` · ${tags}` : ''}${g.source === 'manual' ? ' · (manuell)' : ''}`;
}

function onEvent(ev) {
  if (ev.type === 'goal') {
    updateScore();
    addTicker(`${fmtTime(ev.goal.t)} – ${goalText(ev.goal)} → ${ev.score.A}:${ev.score.B}`);
    const g = ev.goal;
    const special = g.tags.length ? `${SPECIAL_LABELS[g.tags[0]].label}! ` : '';
    const milestone = goalMilestone(g);
    let soundSec;
    if (milestone) {
      soundSec = playMilestoneSound(milestone);
      addTicker(`🎉 <b>${nameOf(g.scorer)}</b> hat das <b>${milestone}. Tor</b> geschossen!`);
      celebrate(`🎉 ${nameOf(g.scorer)}: ${milestone} Tore!`);
    } else soundSec = playGoalSound();
    mute(soundSec * 1000 + 300); // die Sprachsteuerung soll den Tor-Sound nicht hören
    // Ansage erst nach dem Sound, damit sich beides nicht überlagert
    setTimeout(() => {
      if (milestone) say(`Wahnsinn! ${nameOf(g.scorer)} hat ${milestone} Tore geschossen!`);
      say(`${special}Tor für ${TEAM[g.scoringTeam]}${g.scorer && !g.ownGoal ? ` durch ${nameOf(g.scorer)}` : ''}. ${ev.score.A} zu ${ev.score.B}`);
    }, soundSec * 1000);
    flash(g.scoringTeam);
    goalSplash({
      team: g.scoringTeam, big: !!milestone,
      title: milestone ? `${milestone}. TOR!` : g.ownGoal ? 'EIGENTOR!' : 'TOR!',
      sub: [g.scorer ? nameOf(g.scorer) : TEAM[g.scoringTeam], `${ev.score.A}:${ev.score.B}`].join(' · '),
    });
  } else if (ev.type === 'undo') {
    updateScore(); addTicker(`↶ Tor zurückgenommen → ${ev.score.A}:${ev.score.B}`);
  } else if (ev.type === 'end') {
    finishGame(ev.winner);
  }
}
/** Karriere-Meilenstein (100, 200, …) des Torschützen? Zählt gespeicherte Spiele + laufendes Spiel. */
function goalMilestone(g) {
  if (!g.scorer || g.ownGoal) return null;
  const inGame = state.engine.goals.filter((x) => x.scorer === g.scorer && !x.ownGoal).length;
  const after = (careerGoalCounts(state.games)[g.scorer] || 0) + inGame;
  return milestoneReached(after - 1, after);
}
function celebrate(text) {
  const b = $('#banner'); b.classList.remove('hidden'); b.style.color = 'var(--accent)'; b.textContent = text;
  setTimeout(() => { if (b.textContent === text) b.classList.add('hidden'); }, 8000);
}
function flash(team) {
  const el = $(`.team-${team.toLowerCase()} .score`);
  el.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 600 });
}

async function finishGame(winner) {
  const e = state.engine;
  const extra = { id: uid(), startedAt: state.gameStartedAt, endedAt: Date.now(), source: 'camera', mode: state.series?.mode ?? 'single' };
  if (state.series) extra.series = seriesTag(state.series);
  const rec = e.toRecord(extra);
  await sync.saveGame(rec); state.games.push(rec); updateTopStatus(); refreshHome();
  const names = teamNames(e.lineup, winner);
  const result = `${rec.score.A}:${rec.score.B}`;
  const b = $('#banner'); b.classList.remove('hidden'); b.style.color = 'var(--accent)';
  b.textContent = `🏆 ${TEAM[winner]} (${names}) gewinnt ${result}! Spiel gespeichert.`;
  say(`Spielende. Team ${TEAM[winner]}, ${names}, gewinnt ${rec.score[winner]} zu ${rec.score[winner === 'A' ? 'B' : 'A']}.`);

  let next = null, label = '', onStart = null;
  if (state.series) {
    const s = recordSeriesGame(state.series, winner);
    state.series = s; updateSeriesBar();
    if (!s.done) {
      // Gleiche Seiten, vorne und hinten tauschen
      next = lineupForGame(s);
      b.textContent = `🏆 ${TEAM[winner]} gewinnt Spiel ${s.gameNo - 1} (${result}). Runde ${s.wins.A}:${s.wins.B}.`;
      label = `Spiel ${s.gameNo} (Positionen getauscht)`;
    } else {
      b.textContent = `🏆🏆 ${TEAM[winner]} (${names}) gewinnt die Runde ${s.wins.A}:${s.wins.B}!`;
      say(`Team ${TEAM[winner]} gewinnt die Runde ${s.wins[winner]} zu ${s.wins[winner === 'A' ? 'B' : 'A']}.`);
      addTicker(`🏆 Runde an <span class="pill-${winner}">${TEAM[winner]}</span> (${names}) – ${s.wins.A}:${s.wins.B}`);
      if (s.mode === 'bo3' && $('#chk-autonext').checked && state.players.length >= 4) {
        const l = nextLineup(s.lineup);
        next = l; label = 'Neue Best-of-3-Runde';
        onStart = () => { state.series = createSeries(uid(), l); };
      }
    }
  } else if ($('#chk-autonext').checked && state.players.length >= 4) {
    next = nextLineup(e.lineup); label = 'Nächstes Spiel';
  }
  if (!next) return;
  const head = b.textContent;
  let n = 20;
  const tick = () => {
    if (state.engine !== e) return;
    if (voice.busy) { setTimeout(tick, 1000); return; } // per Sprache wird gerade ein neues Spiel eingerichtet
    if (n-- <= 0) {
      onStart?.();
      if (state.series?.mode !== 'solo3') { state.lineup = state.series ? state.series.lineup : next; db.setSetting('lineup', state.lineup); renderLineup(); }
      startGame(next); return;
    }
    b.textContent = `${head} ${label} in ${n + 1}s: ${TEAM.A} ${teamPositions(next, 'A')} · ${TEAM.B} ${teamPositions(next, 'B')}`;
    setTimeout(tick, 1000);
  };
  tick();
}

$('#btn-undo').onclick = () => state.engine?.undoLastGoal();
$('#btn-goal-a').onclick = () => state.engine && !state.engine.finished && state.engine.manualGoal(state.lastT ?? performance.now(), 'A');
$('#btn-goal-b').onclick = () => state.engine && !state.engine.finished && state.engine.manualGoal(state.lastT ?? performance.now(), 'B');
$('#btn-abort').onclick = async () => {
  if (!state.engine) return;
  const e = state.engine;
  if (e.goals.length && confirm('Zwischenstand trotzdem speichern? (zählt nur, wenn es einen Führenden gibt)')) {
    const extra = { id: uid(), startedAt: state.gameStartedAt, endedAt: Date.now(), source: 'camera', aborted: true, mode: state.series?.mode ?? 'single' };
    if (state.series) extra.series = seriesTag(state.series);
    const rec = e.toRecord(extra);
    if (rec.winner) { await sync.saveGame(rec); state.games.push(rec); updateTopStatus(); refreshHome(); }
  }
  state.engine = null; state.series = null; updateScore(); updateNames(); updateSeriesBar(); addTicker('Spiel abgebrochen');
};

// ---------- Kamera & Verarbeitung ----------
const video = $('#video'), overlay = $('#overlay'), octx = overlay.getContext('2d');
const proc = document.createElement('canvas'), pctx = proc.getContext('2d', { willReadFrequently: true });
const tracker = new BallTracker(state.settings.detection);
let H = null, Hinv = null, wakeLock = null, frameSource = 'camera';

async function startCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }, audio: false,
    });
    video.srcObject = stream; frameSource = 'camera';
    await video.play();
    begin();
  } catch (err) {
    toast('Kamera nicht verfügbar: ' + err.message + ' (HTTPS nötig, Berechtigung erteilen)', 5000);
  }
}
$('#btn-camera').onclick = startCamera;
$('#file-video').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (video.srcObject) { video.srcObject.getTracks().forEach((t) => t.stop()); video.srcObject = null; }
  video.src = URL.createObjectURL(f); video.loop = false; frameSource = 'file';
  await video.play(); begin();
};
$('#btn-stop').onclick = stop;

async function begin() {
  state.running = true;
  $('#stage-hint').classList.toggle('hidden', !!state.calib?.corners);
  if (state.calib?.corners) $('#stage-hint').classList.add('hidden');
  else { $('#stage-hint').textContent = 'Suche den Kickertisch …'; setTimeout(() => { if (state.running && !state.calib?.corners) runAutoCalibration(); }, 1200); }
  $('#btn-stop').classList.remove('hidden'); $('#btn-camera').classList.add('hidden');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  if (!state.engine && state.lineup && state.players.length >= 4) startGame(state.lineup);
  setupGeometry(); resizeOverlay(); loop();
}
function stop() {
  state.running = false;
  if (video.srcObject) { video.srcObject.getTracks().forEach((t) => t.stop()); video.srcObject = null; }
  video.pause();
  wakeLock?.release?.(); wakeLock = null;
  $('#btn-stop').classList.add('hidden'); $('#btn-camera').classList.remove('hidden');
}

function setupGeometry() {
  if (!video.videoWidth) return;
  const w = state.settings.detection.procWidth, h = Math.round((w * video.videoHeight) / video.videoWidth);
  proc.width = w; proc.height = h;
  tracker.setConfig(state.settings.detection);
  if (!state.calib?.corners) { H = Hinv = null; tracker.setRoi(null); tracker.setExpectedArea(null); return; }
  const px = state.calib.corners.map((c) => ({ x: c.x * w, y: c.y * h }));
  const T = tableNow();
  H = tableHomography(px, T);
  Hinv = computeHomography([{ x: 0, y: 0 }, { x: T.length, y: 0 }, { x: T.length, y: T.width }, { x: 0, y: T.width }], px);
  // Bildbereich: Spielfeld + Toröffnungen (damit der Ball im Tor noch kurz gesehen wird).
  // Die Banden gehören nicht dazu: Holzbanden haben oft fast dieselbe Farbe wie ein oranger Ball.
  const box = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => applyHomography(Hinv, { x, y }));
  const gw = T.goalWidth / 2 + 1, gc = (side) => T.goalCenter?.[side] ?? T.width / 2;
  const polys = [box(0, T.length, 0, T.width), box(-6, 0, gc('A') - gw, gc('A') + gw), box(T.length, T.length + 6, gc('B') - gw, gc('B') + gw)];
  const roi = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) roi[y * w + x] = polys.some((pl) => pointInPolygon({ x, y }, pl)) ? 1 : 0;
  tracker.setRoi(roi);
  // Ball ≈ 3,5 cm: erwartete Fläche aus der mittleren Bildauflösung des Felds
  const fieldPx = Math.abs(polys[0].reduce((s, a, i) => { const b = polys[0][(i + 1) % 4]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
  tracker.setExpectedArea(Math.PI * 1.75 * 1.75 * (fieldPx / (T.length * T.width)));
}

let fpsCount = 0, fpsT = performance.now(), fps = 0;
function loop() {
  if (!state.running) return;
  const schedule = (cb) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(cb) : requestAnimationFrame(() => cb(performance.now(), null)));
  schedule((now, meta) => {
    if (!state.running) return;
    if (proc.width === 0 || proc.height === 0 || (proc.height !== Math.round((proc.width * video.videoHeight) / video.videoWidth))) setupGeometry();
    // Zeitbasis: bei Videodateien die Videozeit (unabhängig von der Rechengeschwindigkeit)
    const t = frameSource === 'file' && meta?.mediaTime != null ? meta.mediaTime * 1000 : now;
    processFrame(t);
    fpsCount++;
    if (now - fpsT > 1000) { fps = fpsCount; fpsCount = 0; fpsT = now; }
    if (video.ended) { state.running = false; $('#btn-stop').classList.add('hidden'); $('#btn-camera').classList.remove('hidden'); toast('Video zu Ende'); return; }
    loop();
  });
}

function processFrame(t) {
  if (!proc.width) return;
  state.lastT = t;
  pctx.drawImage(video, 0, 0, proc.width, proc.height);
  const img = pctx.getImageData(0, 0, proc.width, proc.height);
  state.lastImg = img;
  const hit = H ? tracker.detect(img) : null;
  $('#ball-dot').classList.toggle('on', !!hit);
  let tp = null;
  if (hit) {
    tp = applyHomography(H, hit);
    state.trail.push({ ...hit, t }); if (state.trail.length > 20) state.trail.shift();
  }
  if (state.engine && H && !state.calibrating) state.engine.observe(t, tp);
  drawOverlay(hit);
  if (state.engine && state.engine.startedAt !== null && !state.engine.finished) {
    $('#game-clock').textContent = `${fmtTime(t - state.engine.startedAt)} · ${fps} fps`;
  }
}

// Overlay in Bildschirmkoordinaten (Video ist "contain" skaliert)
function videoRect() {
  const r = overlay.getBoundingClientRect(), vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const s = Math.min(r.width / vw, r.height / vh), w = vw * s, h = vh * s;
  return { x: (r.width - w) / 2, y: (r.height - h) / 2, w, h, r };
}
function resizeOverlay() {
  const r = overlay.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr);
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resizeOverlay);

function drawOverlay(hit) {
  const vr = videoRect();
  octx.clearRect(0, 0, vr.r.width, vr.r.height);
  const P = (p) => ({ x: vr.x + (p.x / proc.width) * vr.w, y: vr.y + (p.y / proc.height) * vr.h }); // proc-Pixel -> Bildschirm
  const T = tableNow();
  if (Hinv) {
    const tp = (x, y) => P(applyHomography(Hinv, { x, y }));
    octx.lineWidth = 2; octx.strokeStyle = 'rgba(0,229,168,.8)';
    octx.beginPath(); [[0, 0], [T.length, 0], [T.length, T.width], [0, T.width], [0, 0]].forEach(([x, y], i) => { const q = tp(x, y); i ? octx.lineTo(q.x, q.y) : octx.moveTo(q.x, q.y); }); octx.stroke();
    T.rods.forEach((rx, i) => {
      const team = ROD_LAYOUT[i].team;
      octx.strokeStyle = team === 'A' ? 'rgba(0,0,0,.85)' : 'rgba(255,255,255,.9)';
      const a = tp(rx, 0), b = tp(rx, T.width); octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
    });
    // Kurz nach der Erkennung: Ecken und Ballposition hervorheben
    if (state.calibFlashUntil > performance.now()) {
      octx.fillStyle = '#00e5a8';
      [[0, 0], [T.length, 0], [T.length, T.width], [0, T.width]].forEach(([x, y]) => { const q = tp(x, y); octx.beginPath(); octx.arc(q.x, q.y, 8, 0, Math.PI * 2); octx.fill(); });
      if (state.calib?.ballAt) { const q = tp(state.calib.ballAt.x, state.calib.ballAt.y); octx.strokeStyle = '#ffd600'; octx.lineWidth = 3; octx.beginPath(); octx.arc(q.x, q.y, 14, 0, Math.PI * 2); octx.stroke(); }
    }
    octx.lineWidth = 5;
    for (const [gx, col] of [[0, '#000000'], [T.length, '#ffffff']]) {
      const gc = T.goalCenter?.[gx === 0 ? 'A' : 'B'] ?? T.width / 2;
      const a = tp(gx, gc - T.goalWidth / 2), b = tp(gx, gc + T.goalWidth / 2);
      octx.strokeStyle = col; octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
    }
  }
  if (state.trail.length > 1) {
    octx.strokeStyle = 'rgba(255,214,0,.8)'; octx.lineWidth = 2; octx.beginPath();
    state.trail.forEach((p, i) => { const q = P(p); i ? octx.lineTo(q.x, q.y) : octx.moveTo(q.x, q.y); }); octx.stroke();
  }
  if (hit) { const q = P(hit); octx.strokeStyle = '#ffd600'; octx.lineWidth = 3; octx.beginPath(); octx.arc(q.x, q.y, 12, 0, Math.PI * 2); octx.stroke(); }
  if (state.calibrating) {
    const pts = state.calibrating.corners;
    octx.fillStyle = '#00e5a8'; octx.font = 'bold 14px system-ui';
    pts.forEach((c, i) => { const q = { x: vr.x + c.x * vr.w, y: vr.y + c.y * vr.h }; octx.beginPath(); octx.arc(q.x, q.y, 7, 0, Math.PI * 2); octx.fill(); octx.fillText(String(i + 1), q.x + 9, q.y - 9); });
  }
}

// ---------- Kalibrierung ----------
const CAL_STEPS = [
  'Tippe die <b>1. Ecke</b>: eine Ecke direkt neben dem Tor von <span class="pill-A">Team Schwarz</span>.',
  'Tippe die <b>2. Ecke</b>: an derselben Längsseite, neben dem Tor von <span class="pill-B">Team Weiß</span>.',
  'Tippe die <b>3. Ecke</b>: gegenüber, ebenfalls neben dem weißen Tor.',
  'Tippe die <b>4. Ecke</b>: die letzte Ecke neben dem schwarzen Tor.',
  'Lege den Ball gut sichtbar aufs Feld und <b>tippe auf den Ball</b>, damit die App seine Farbe lernt.',
];
$('#btn-calibrate').onclick = () => {
  if (!state.running) return toast('Erst Kamera starten');
  state.pickBall = false;
  state.calibrating = { corners: [] };
  $('#stage-hint').classList.add('hidden');
  $('#calib-help').classList.remove('hidden'); $('#calib-help').innerHTML = `📐 ${CAL_STEPS[0]} <button id="cal-cancel">Abbrechen</button>`;
  $('#cal-cancel').onclick = endCalibration;
};
function endCalibration() { state.calibrating = null; $('#calib-help').classList.add('hidden'); }
overlay.addEventListener('pointerdown', async (e) => {
  if (!state.calibrating && !state.pickBall) return;
  const vr = videoRect();
  const x = (e.clientX - vr.r.left - vr.x) / vr.w, y = (e.clientY - vr.r.top - vr.y) / vr.h;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  if (state.pickBall) {
    const img = state.lastImg; if (!img || !state.calib) return;
    const ball = sampleColor(img, Math.round(x * img.width), Math.round(y * img.height), 2);
    state.calib = { ...state.calib, ball, ballAt: null }; state.settings.detection.ball = ball;
    await db.setSetting('calib', state.calib);
    state.pickBall = false; $('#calib-help').classList.add('hidden');
    toast(`Ballfarbe gelernt ✓ H${Math.round(ball.h)}° S${Math.round(ball.s * 100)}% V${Math.round(ball.v * 100)}%`);
    return;
  }
  const c = state.calibrating;
  if (c.corners.length < 4) {
    if (c.corners.some((q) => Math.hypot(q.x - x, q.y - y) < 0.05)) return toast('Zu nah an einer anderen Ecke');
    c.corners.push({ x, y });
    if (c.corners.length === 4) {
      try { tableHomography(c.corners, state.settings.table); } catch { c.corners = []; toast('Ecken ungültig – bitte nochmal von vorn'); }
    }
  } else {
    const img = state.lastImg; if (!img) return;
    const ball = sampleColor(img, Math.round(x * img.width), Math.round(y * img.height), 2);
    state.calib = { corners: c.corners, ball, auto: false };
    state.settings.detection.ball = ball;
    await db.setSetting('calib', state.calib);
    endCalibration(); afterCalibrationChange();
    $('#stage-hint').classList.add('hidden');
    toast(`Kalibriert ✓ Ballfarbe: H${Math.round(ball.h)}° S${Math.round(ball.s * 100)}% V${Math.round(ball.v * 100)}%`);
    return;
  }
  $('#calib-help').innerHTML = `📐 ${CAL_STEPS[c.corners.length]} <button id="cal-cancel">Abbrechen</button>`;
  $('#cal-cancel').onclick = endCalibration;
});

// ---------- Automatische Tisch-Erkennung ----------
const calCanvas = document.createElement('canvas'), calCtx = calCanvas.getContext('2d', { willReadFrequently: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Mittelwert aus mehreren Kamerabildern (weniger Rauschen, kurze Bewegungen verschwinden). */
async function grabAveragedFrame(frames = 5, gap = 70) {
  const w = 480, h = Math.round((w * video.videoHeight) / video.videoWidth);
  calCanvas.width = w; calCanvas.height = h;
  const acc = new Float32Array(w * h * 4);
  for (let f = 0; f < frames; f++) {
    calCtx.drawImage(video, 0, 0, w, h);
    const d = calCtx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < d.length; i++) acc[i] += d[i];
    if (f < frames - 1) await sleep(gap);
  }
  const data = new Uint8ClampedArray(acc.length);
  for (let i = 0; i < acc.length; i++) data[i] = acc[i] / frames;
  return { data, width: w, height: h };
}

let autoBusy = false;
async function runAutoCalibration() {
  if (!state.running || !video.videoWidth) return toast('Erst Kamera starten');
  if (autoBusy) return;
  autoBusy = true; state.calibrating = null; state.pickBall = false;
  const btn = $('#btn-autocal'); btn.disabled = true; btn.textContent = '🎯 Suche Tisch …';
  try {
    const img = await grabAveragedFrame();
    const res = autoCalibrate(img, state.settings.table, state.calib);
    if (!res.ok) {
      $('#stage-hint').textContent = `🎯 ${res.reason}`; $('#stage-hint').classList.remove('hidden');
      toast(`Tisch nicht erkannt: ${res.reason}`, 5000);
      return;
    }
    const ball = res.ball ? { h: res.ball.h, s: res.ball.s, v: res.ball.v } : state.calib?.ball ?? null;
    state.calib = { corners: res.corners, ball, ballAt: res.ball?.at ?? null, auto: true, rods: res.rods, goalCenter: res.goalCenter, teamColors: res.teamColors, quality: res.quality, at: Date.now() };
    if (ball) state.settings.detection.ball = ball;
    await db.setSetting('calib', state.calib);
    afterCalibrationChange();
    state.calibFlashUntil = performance.now() + 4000;
    const notes = [...res.warnings];
    if (!res.ball) notes.push(ball ? 'Ball nicht auf dem Feld – bisherige Ballfarbe bleibt' : 'Ball nicht gefunden – Ball aufs Feld legen und nochmal erkennen oder „Ball antippen“');
    showCalibSummary(res, notes);
    toast(res.warnings.length ? 'Tisch erkannt – mit Hinweisen' : 'Tisch erkannt ✓');
  } catch (err) {
    toast('Erkennung fehlgeschlagen: ' + err.message, 5000);
  } finally {
    autoBusy = false; btn.disabled = false; btn.textContent = '🎯 Tisch neu erkennen';
  }
}

function afterCalibrationChange() {
  setupGeometry(); updateTopStatus();
  if (state.engine) state.engine.table = { ...state.engine.table, ...tableNow() };
  $('#stage-hint').classList.add('hidden');
}

function showCalibSummary(res, notes) {
  const box = $('#calib-help');
  const side = { 'gelernte Teamfarben': 'an den Figurenfarben', 'dunkle Figuren = Schwarz': 'dunkle Figuren = Schwarz', 'wie letzte Kalibrierung': 'wie beim letzten Mal', geraten: 'geschätzt' }[res.swappedBy] ?? res.swappedBy;
  box.innerHTML = `🎯 <b>Tisch erkannt</b> · Qualität ${Math.round(res.quality * 100)}%<br>
    <span class="small">8 Stangen vermessen, Tore ${res.goalCenter ? 'gefunden' : 'angenommen'}, Seiten ${side}${res.ball ? ', Ball gefunden' : ''}.
    ${res.tilt > 1.15 ? 'Schräge Kamera wird ausgeglichen.' : ''}</span>
    ${notes.length ? `<ul class="small">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}
    <span class="small muted">Schwarze Linien = Stangen von Schwarz, weiße = Weiß. Stimmt die Seite nicht? „⇄ Seiten tauschen“.</span>
    <button id="cal-ok">OK</button>`;
  box.classList.remove('hidden');
  $('#cal-ok').onclick = () => box.classList.add('hidden');
}

$('#btn-autocal').onclick = runAutoCalibration;
$('#btn-swap').onclick = async () => {
  if (!state.calib?.corners) return toast('Erst den Tisch erkennen');
  state.calib = swapSides(state.calib, state.settings.table);
  if (state.calib.ballAt) state.calib.ballAt = { x: state.settings.table.length - state.calib.ballAt.x, y: state.calib.ballAt.y };
  await db.setSetting('calib', state.calib);
  afterCalibrationChange(); state.calibFlashUntil = performance.now() + 2000;
  toast('Seiten getauscht – die App merkt sich die Figurenfarben');
};
$('#btn-pickball').onclick = () => {
  if (!state.running) return toast('Erst Kamera starten');
  if (!state.calib?.corners) return toast('Erst den Tisch erkennen');
  state.calibrating = null; state.pickBall = true;
  $('#calib-help').innerHTML = '⚽ Lege den Ball gut sichtbar aufs Feld und <b>tippe auf den Ball</b>. <button id="cal-cancel">Abbrechen</button>';
  $('#calib-help').classList.remove('hidden');
  $('#cal-cancel').onclick = () => { state.pickBall = false; $('#calib-help').classList.add('hidden'); };
};

// ---------- Rangliste (Startansicht) ----------
function refreshHome() { renderHome(computeRanking(state.games, state.players), state.players); }

// ---------- Statistik ----------
function refreshStats() {
  const st = computeStats(state.games, state.players);
  const empty = st.totals.games === 0;
  $('#stats-empty').classList.toggle('hidden', !empty);
  $('#stats-content').classList.toggle('hidden', empty);
  if (!empty) renderStats(st, state.players);
}

// ---------- Verlauf ----------
/** "Kay 3, Max 2, Eigentor Tom 1" */
function scorerSummary(g) {
  const n = {};
  for (const x of g.goals) { const k = x.ownGoal ? `Eigentor ${nameOf(x.scorer)}` : x.scorer ? nameOf(x.scorer) : 'unbekannt'; n[k] = (n[k] || 0) + 1; }
  return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'keine Tore';
}
/** " · Best of 3, Spiel 2 · Runde 1:1", " · 1 gegen 2, Best of 3, Spiel 1 · …" bzw. " · Einzelspiel" */
function roundInfo(g, rounds) {
  if (!isRoundMode(g.series?.mode)) return ' · Einzelspiel';
  const what = `${MODES[g.series.mode].label}, Spiel ${g.series.game}`;
  const r = rounds[g.series.id];
  if (!r) return ` · ${what}`;
  const res = r.complete ? `Runde ${r.wins.A}:${r.wins.B} für ${TEAM[r.winner]}` : `Runde ${r.wins.A}:${r.wins.B} (nicht beendet)`;
  return ` · ${what} · ${res}`;
}
function renderHistory() {
  const box = $('#history'); box.innerHTML = '';
  const games = [...state.games].sort((a, b) => b.startedAt - a.startedAt);
  const rounds = Object.fromEntries(collectRounds(state.games).map((r) => [r.id, r]));
  if (!games.length) { box.innerHTML = '<div class="card">Noch keine Spiele.</div>'; return; }
  for (const g of games) {
    const d = document.createElement('div'); d.className = 'card';
    const date = new Date(g.startedAt).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
    const strip = g.goals.map((x) => `<span class="${x.scoringTeam}" title="${x.scorer ? nameOf(x.scorer) : '?'}">${x.ownGoal ? '🙈' : ''}${x.scorer ? nameOf(x.scorer).slice(0, 3) : '?'}${x.tags.filter((t) => t !== 'eigentor').map((t) => SPECIAL_LABELS[t].icon).join('')}</span>`).join('');
    d.innerHTML = `<div class="game"><div><div class="muted small">${date}${roundInfo(g, rounds)}${g.source === 'demo' ? ' · Demo' : ''}${g.aborted ? ' · abgebrochen' : ''}</div>
      <div><span class="pill-A">${TEAM.A}</span> ${teamNames(g.lineup, 'A')} vs. <span class="pill-B">${TEAM.B}</span> ${teamNames(g.lineup, 'B')}</div></div>
      <div class="res">${g.score.A}:${g.score.B}</div></div>
      <div class="game-meta muted small"><span>⏱️ ${fmtTime(g.durationMs ?? 0)} min</span><span>⚽ ${scorerSummary(g)}</span></div>
      <div class="goal-strip">${strip}</div>
      <details><summary class="small">Details</summary><ol class="small">${g.goals.map((x) => `<li>${fmtTime(x.t)} – ${goalText(x)}</li>`).join('')}</ol>
      <div class="muted small">Dauer ${fmtTime(g.durationMs)} · Höchsttempo ${g.maxSpeedKmh ?? '–'} km/h · Ballkontakte ${g.touches ?? '–'} · Ball sichtbar ${Math.round((g.ballVisibility ?? 0) * 100)}%</div>
      <button class="danger small" data-del="${g.id}">Spiel löschen</button></details>`;
    d.querySelector('[data-del]').onclick = async () => {
      if (!confirm('Spiel wirklich löschen?')) return;
      await sync.removeGame(g.id); state.games = state.games.filter((x) => x.id !== g.id); renderHistory(); updateTopStatus();
    };
    box.appendChild(d);
  }
}

// ---------- Einstellungen ----------
const SETTING_FIELDS = [
  ['sec', 'Tisch'],
  ['table', 'length', 'Spielfeldlänge (cm)'], ['table', 'width', 'Spielfeldbreite (cm)'], ['table', 'goalWidth', 'Torbreite (cm)'],
  ['table', 'rods', 'Stangen-Positionen ab Tor Schwarz (cm, Komma-getrennt; die Tisch-Erkennung vermisst sie automatisch)'],
  ['sec', 'Erkennung'],
  ['detection', 'goalLostMs', 'Ball weg für Tor (ms)'], ['detection', 'goalZone', 'Torzone (cm vor Linie)'],
  ['detection', 'hueTol', 'Farbtoleranz (Grad)'], ['detection', 'satMin', 'Min. Sättigung (0–1)'], ['detection', 'valMin', 'Min. Helligkeit (0–1)'],
  ['detection', 'procWidth', 'Verarbeitungsbreite (px)'], ['detection', 'minBlob', 'Ball min. Fläche (px)'], ['detection', 'maxBlob', 'Ball max. Fläche (px)'],
  ['detection', 'rodReach', 'Reichweite Stange (cm)'], ['detection', 'kickAngle', 'Richtungsänderung für Kontakt (Grad)'],
  ['sec', 'Sondertore'],
  ['specials', 'hammerKmh', '🚀 Hammer ab (km/h)'], ['specials', 'snailKmh', '🐌 Schnecke unter (km/h)'], ['specials', 'blitzSec', '⚡ Blitztor innerhalb (s)'],
  ['specials', 'gurkeWindowMs', '🥒 Gurkentor: Zeitfenster (ms)'], ['specials', 'gurkeMinTouches', '🥒 Gurkentor: min. Kontakte'], ['specials', 'directMs', '🎯 Direktabnahme: max. ms nach Pass'],
];
function renderSettingsForm() {
  const f = $('#settings-form'); f.innerHTML = '';
  for (const fld of SETTING_FIELDS) {
    if (fld[0] === 'sec') { const d = document.createElement('div'); d.className = 'sec'; d.textContent = fld[1]; f.appendChild(d); continue; }
    const [grp, key, label] = fld, v = state.settings[grp][key];
    const l = document.createElement('label'); l.textContent = label;
    const i = document.createElement('input'); i.name = `${grp}.${key}`; i.value = Array.isArray(v) ? v.join(', ') : v;
    l.appendChild(i); f.appendChild(l);
  }
}
$('#btn-save-settings').onclick = async () => {
  for (const i of $('#settings-form').querySelectorAll('input')) {
    const [grp, key] = i.name.split('.');
    state.settings[grp][key] = key === 'rods' ? i.value.split(',').map(Number).filter((x) => !Number.isNaN(x)) : Number(i.value);
  }
  await db.setSetting('settings', state.settings); setupGeometry(); toast('Gespeichert');
};
$('#btn-reset-settings').onclick = async () => {
  const ball = state.settings.detection.ball;
  state.settings = { table: { ...DEFAULT_TABLE }, detection: { ...DEFAULT_DETECTION, ball }, specials: { ...DEFAULT_SPECIALS } };
  await db.setSetting('settings', state.settings); renderSettingsForm(); setupGeometry(); toast('Standardwerte wiederhergestellt');
};

// ---------- Sounds ----------
installAudioUnlock();
const saveSound = () => {
  const o = { enabled: $('#chk-sound').checked, volume: Number($('#rng-volume').value) / 100 };
  setSoundOptions(o); db.setSetting('sound', o);
};
$('#chk-sound').onchange = saveSound;
$('#rng-volume').onchange = saveSound;
$('#btn-sound-test').onclick = () => { unlockAudio(); playGoalSound(); };
{
  const box = $('#sound-list');
  const add = (s, label) => {
    const b = document.createElement('button'); b.className = 'small'; b.textContent = label;
    b.onclick = () => { unlockAudio(); playSound(s, { force: true }); };
    box.appendChild(b);
  };
  GOAL_SOUNDS.forEach((s, i) => add(s, `${i + 1}. ${s.name}`));
  MILESTONE_SOUNDS.forEach((s) => add(s, `🎉 ${s.name}`));
}

$('#btn-export').onclick = async () => {
  const data = await db.exportAll();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `kicker-stats-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#file-import').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data?.app !== 'kicker-stats') throw new Error('Keine Kicker-Stats-Datei');
    for (const p of data.players || []) await sync.savePlayer(p);
    for (const g of data.games || []) await sync.saveGame(g); // gleiche IDs werden zusammengeführt
    await load(); toast('Import fertig'); } catch (err) { toast('Import fehlgeschlagen: ' + err.message); }
};
$('#btn-demo').onclick = async () => {
  if (sync.enabled) return toast('Demo-Daten gehen nur ohne verbundene Gruppe (sonst sehen alle die Fake-Spiele)', 4000);
  if (state.players.length < 4) await addDefaultPlayers();
  let lineup = state.lineup ?? nextLineup(null);
  const start = Date.now() - 6 * 7 * 864e5;
  let n = 0;
  for (let i = 0; i < 12; i++) {
    // pro Woche zwei Best-of-3-Runden und ein Einzelspiel
    lineup = nextLineup(lineup);
    const strength = 0.5 + (state.players.findIndex((p) => p.id === lineup.A.O) - 1.5) * 0.08;
    const at = start + Math.floor(i / 2) * 7 * 864e5 + (i % 2) * 60 * 60e3;
    const seed = Date.now() % 1e6 + i * 10;
    const recs = i % 2 === 0
      ? simulateSeries(lineup, { seed, startedAt: at, strengthA: strength })
      : [simulateSeries(lineup, { seed, startedAt: at, strengthA: strength }), [{ ...simulateGame(lineup, { seed: seed + 5, startedAt: at + 50 * 60e3, strengthA: strength }), mode: 'single' }]].flat();
    for (const rec of recs) { await db.putGame(rec); state.games.push(rec); n++; }
  }
  renderPlayers(); renderLineup(); updateTopStatus(); refreshHome(); toast(`${n} Demo-Spiele erzeugt (Best of 3 und Einzelspiele) – schau in die Statistik`);
};
$('#btn-wipe').onclick = async () => {
  if (!confirm(sync.enabled ? 'Alle Daten auf DIESEM Gerät löschen und die Gruppe verlassen? Die Daten der Gruppe bleiben für die anderen erhalten.' : 'Wirklich ALLE Spieler und Spiele löschen?')) return;
  if (sync.enabled) sync.disconnect();
  await db.clear(); state.players = []; state.games = []; state.lineup = null;
  await db.setSetting('defaultPlayersDone', false); await ensureDefaultPlayers(); // danach wieder wie frisch installiert
  toast('Gelöscht');
};

// ---------- Start ----------
// Updates: Bei jedem Öffnen bzw. Zurückholen der App nach einer neuen Version suchen. Ist eine da, lädt
// die App sich einmal selbst neu (außer mitten im Spiel, dann nur ein Hinweis).
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    if (state.engine && !state.engine.finished) { toast('Neue App-Version da – wird nach dem Spiel beim nächsten Öffnen geladen', 5000); return; }
    reloading = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    check();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  }).catch(() => {});
}
const voice = setupVoice({
  players: () => state.players, running: matchInProgress, start: startByVoice, toast,
  getSetting: (k) => db.getSetting(k), setSetting: (k, v) => db.setSetting(k, v),
});
load().then(() => sync.init()).then(ensureDefaultPlayers);
setupShare({ sync, toast, reload: async () => { await load(); await ensureDefaultPlayers(); } });
