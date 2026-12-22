import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRanking, gamePoints, START_POINTS } from '../js/ranking.js';
import { computeStats } from '../js/stats.js';
import { simulateGame } from '../js/sim.js';
import { missingDefaults, canAutoFill, isPristine, sortPlayers, DEFAULT_PLAYERS } from '../js/players.js';

const players = ['t', 'o', 'k', 'b'].map((id) => ({ id, name: id.toUpperCase() }));
const duo = { A: { D: 't', O: 'o' }, B: { D: 'k', O: 'b' } };
const solo = { A: { D: 'k', O: 'k' }, B: { D: 't', O: 'o' } };
const goals = (...ids) => ids.map((scorer) => ({ scorer, tags: [] }));
const game = (o) => ({ id: Math.random(), startedAt: 0, durationMs: 60000, lineup: duo, winner: 'A', score: { A: 10, B: 4 }, goals: [], ...o });

test('Punkte: Ergebnis, eigene Tore und Abstand (nur beim Sieger)', () => {
  const p = gamePoints(game({ goals: [...goals('t', 't', 'o', 'k'), { scorer: 'b', ownGoal: true, tags: [] }] }));
  assert.deepEqual(p.t, { result: 20, goals: 2, margin: 6, total: 28 });
  assert.deepEqual(p.o, { result: 20, goals: 1, margin: 6, total: 27 });
  assert.deepEqual(p.k, { result: -20, goals: 1, margin: 0, total: -19 });
  assert.deepEqual(p.b, { result: -20, goals: 0, margin: 0, total: -20 });
});

test('Sieg gegen Stärkere bringt mehr als Sieg gegen Schwächere', () => {
  const up = gamePoints(game(), { t: 900, o: 900, k: 1100, b: 1100 }).t.result;
  const down = gamePoints(game(), { t: 1100, o: 1100, k: 900, b: 900 }).t.result;
  assert.ok(up > 20 && down < 20 && down > 0);
});

test('1 gegen 2: Solo-Sieg zählt mehr, Solo-Niederlage kostet weniger, Spieler wird nur einmal gezählt', () => {
  const win = gamePoints(game({ lineup: solo }));
  const loss = gamePoints(game({ lineup: solo, winner: 'B', score: { A: 4, B: 10 } }));
  assert.ok(win.k.result > 20 && loss.k.result > -20);
  const st = computeStats([game({ lineup: solo, goals: goals('k', 'k', 't') })], players);
  const k = st.players.find((p) => p.id === 'k');
  assert.deepEqual([k.games, k.wins, k.goals, k.pos.S.games, k.pos.D.games, k.playMs], [1, 1, 2, 1, 0, 60000]);
  assert.equal(st.players.find((p) => p.id === 't').opps.k.games, 1);
  assert.deepEqual(st.pairs.map((p) => [...p.ids].sort().join()), ['o,t']);
  assert.equal(k.points, START_POINTS + win.k.result + 2 + 6);
});

test('Rangliste: Platzwechsel seit dem letzten Spielabend, Spieler ohne Spiel ohne Platz am Ende', () => {
  const day = 864e5;
  const games = [
    game({ startedAt: day }),
    game({ startedAt: 8 * day, winner: 'B', score: { A: 0, B: 10 }, goals: goals('k', 'k') }),
    game({ startedAt: 8 * day + 36e5, winner: 'B', score: { A: 0, B: 10 } }),
    game({ startedAt: 9 * day, winner: null }),
  ];
  const { table, lastGame } = computeRanking(games, [{ id: 'neu', name: 'Neu' }, ...players]);
  assert.deepEqual(table.map((r) => [r.id, r.rank, r.move]), [['k', 1, 2], ['b', 2, 2], ['t', 3, -2], ['o', 4, -2], ['neu', null, 0]]);
  assert.equal(lastGame.game.startedAt, 8 * day + 36e5);
  assert.equal(table[0].points, table[0].history.at(-1).points);
  assert.equal(table.at(-1).points, START_POINTS);
});

test('Spieler-Details werden je Spiel gespeichert, alte Spiele ohne Details zählen weiter', () => {
  const g = simulateGame(duo, { seed: 3, startedAt: 1 });
  const sum = Object.values(g.playerStats).reduce((a, s) => a + s.touches, 0);
  assert.ok(sum > 0 && sum <= g.touches);
  const { playerStats, ...old } = simulateGame(duo, { seed: 4, startedAt: 2 });
  const p = computeStats([g, old], players).players.find((x) => x.id === 'k');
  assert.deepEqual([p.games, p.detailGames, p.touches], [2, 1, g.playerStats.k.touches]);
});

test('Standardspieler: ergänzen ohne Doppelte, Reihenfolge Tobi, Olli, Kay, Basti', () => {
  assert.deepEqual(missingDefaults([]).map((p) => p.name), DEFAULT_PLAYERS);
  const kay = { id: 'x1', name: ' kay ', createdAt: 99 };
  assert.ok(canAutoFill([kay]) && !canAutoFill([{ id: 'x2', name: 'Tobias' }]));
  const all = [kay, ...missingDefaults([kay])];
  assert.equal(all.length, 4);
  assert.deepEqual(sortPlayers([{ id: 'g', name: 'Gast', createdAt: 0 }, ...all]).map((p) => p.name.trim().toLowerCase()), ['tobi', 'olli', 'kay', 'basti', 'gast']);
  assert.ok(isPristine(missingDefaults([]), []) && !isPristine([kay], []) && !isPristine([], [{}]));
});
