import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SetupDialog, isWake, nameWords } from '../js/voice-dialog.js';
import { createSeries, recordSeriesGame, lineupForGame, seriesTag, collectRounds, isSolo } from '../js/series.js';
import { computeStats } from '../js/stats.js';
import { simulateGame } from '../js/sim.js';

const players = ['Tobi', 'Olli', 'Kay', 'Basti'].map((name) => ({ id: name.toLowerCase(), name, createdAt: 0 }));
const run = (answers, opts = {}) => {
  const d = new SetupDialog({ players, ...opts });
  for (const a of answers) assert.ok(d.hear(a), `"${a}" bei Frage ${d.step} nicht verstanden`);
  return d;
};

test('„Neues Spiel“ startet nur als eigener Satz', () => {
  for (const t of ['neues spiel', 'okay neues spiel', 'neues spiel neues spiel', 'neues spiel bitte']) assert.ok(isWake(t), t);
  for (const t of ['dass neues spiel von gestern war gut', 'geiles spiel', 'neues', 'spiel', '[unk]', '']) assert.ok(!isWake(t), t);
});

test('Best of 3: Name für Name, der letzte Spieler ergibt sich', () => {
  const d = run(['best of three', 'tobi', 'holly', 'kai']); // "holly" = so schreibt die Erkennung Olli
  assert.equal(d.step, 'confirm');
  assert.match(d.question().say, /Schwarz: Tobi hinten, Olli vorne\. Weiß: Kay hinten, Basti vorne/);
  d.hear('ja');
  assert.ok(d.done);
  assert.deepEqual(d.result, { mode: 'bo3', lineup: { A: { D: 'tobi', O: 'olli' }, B: { D: 'kay', O: 'basti' } } });
});

test('Mehrere Angaben in einem Satz, Position vor oder nach dem Namen', () => {
  const want = { A: { D: 'tobi', O: 'olli' }, B: { D: 'kay', O: 'basti' } };
  assert.deepEqual(run(['einzel spiel', 'tobi hinten holly vorne', 'basti vorne']).lineup, want);
  assert.deepEqual(run(['einzel spiel', 'vorne holly hinten tobi', 'hinten kay']).lineup, want);
  assert.deepEqual(run(['einzel spiel', 'schwarz tobi hinten holly vorne weiß kai hinten basti vorne']).lineup, want);
  assert.deepEqual(run(['einzel spiel', 'basti vorne weiß', 'tobi', 'holly']).lineup, want);
});

test('1 gegen 2: Solo-Spieler steht auf beiden Positionen, das Zweierteam wird abgefragt', () => {
  const d = run(['eins gegen zwei', 'kai', 'weiß', 'basti', 'tobi', 'genau']);
  assert.ok(d.done);
  assert.deepEqual(d.result, { mode: 'solo3', lineup: { A: { D: 'basti', O: 'tobi' }, B: { D: 'kay', O: 'kay' } } });
  assert.deepEqual(run(['eins gegen zwei', 'kai schwarz', 'basti hinten tobi vorne']).lineup, { A: { D: 'kay', O: 'kay' }, B: { D: 'basti', O: 'tobi' } });
});

test('Zurück, Nein, Abbrechen und doppelte Namen', () => {
  const d = run(['best haben drei', 'tobi', 'zurück']);
  assert.equal(d.question().title, 'Team Schwarz: Wer spielt hinten?');
  d.hear('basti'); d.hear('basti');
  assert.match(d.ack, /Basti steht schon hinten/);
  assert.equal(d.question().title, 'Team Schwarz: Wer spielt vorne?');
  d.hear('tobi'); d.hear('kay'); assert.equal(d.step, 'confirm');
  d.hear('nein');
  assert.equal(d.step, 'slot'); assert.equal(d.s.mode, 'bo3');
  d.hear('abbrechen'); assert.ok(d.cancelled);
});

test('Tischgespräche ändern nichts; laufendes Spiel wird nur nach „Ja“ verworfen', () => {
  const d = new SetupDialog({ players, running: true });
  assert.equal(d.step, 'discard');
  assert.equal(d.hear('das war ein tor'), false);
  assert.equal(d.step, 'discard');
  d.hear('ja'); assert.equal(d.step, 'mode');
  assert.equal(d.hear('komm noch eins'), false);
  const n = run(['nein'], { running: true }); assert.ok(n.cancelled);
});

test('Antippen: jeder Knopf gibt eine Antwort, die verstanden wird', () => {
  const extra = [...players, { id: 'x', name: 'Zbigniew' }];
  const d = new SetupDialog({ players: extra });
  for (let guard = 0; !d.done && guard < 12; guard++) { const o = d.question().options; assert.ok(d.hear(o[0].text), o[0].label); }
  assert.ok(d.done);
  const e = new SetupDialog({ players: extra }); e.hear('einzel'); e.hear('nummer fünf hinten');
  assert.equal(e.lineup.A.D, 'x');
  assert.equal(nameWords(extra).get('holly'), 'olli');
});

test('1-gegen-2-Runde: Tausch nur im Zweierteam, Runde und Statistik zählen den Solo-Spieler einmal', () => {
  const lineup = { A: { D: 'kay', O: 'kay' }, B: { D: 'tobi', O: 'olli' } };
  assert.ok(isSolo(lineup, 'A') && !isSolo(lineup, 'B'));
  let s = createSeries('r1', lineup, 1e12, 'solo3');
  const games = [];
  while (!s.done) {
    const g = simulateGame(lineupForGame(s), { seed: 3 + s.gameNo, startedAt: 1e12 + s.gameNo * 1e6 });
    g.mode = s.mode; g.series = seriesTag(s); games.push(g);
    s = recordSeriesGame(s, g.winner);
  }
  assert.deepEqual(games[1].lineup, { A: { D: 'kay', O: 'kay' }, B: { D: 'olli', O: 'tobi' } });
  const [r] = collectRounds(games);
  assert.equal(r.mode, 'solo3'); assert.deepEqual(r.teams, { A: ['kay'], B: ['tobi', 'olli'] }); assert.ok(r.complete);
  const kay = computeStats(games, players).players.find((p) => p.id === 'kay');
  assert.equal(kay.games, games.length); assert.equal(kay.rounds, 1);
  assert.ok(games.flatMap((g) => g.goals).every((x) => !(x.scoringTeam === 'A' && x.assist)), 'keine Vorlage an sich selbst');
});
