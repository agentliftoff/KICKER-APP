import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../js/engine.js';
import { simulateRally, simulateSeries, simulateGame, mulberry32 } from '../js/sim.js';
import { computeStats } from '../js/stats.js';
import { TEAM, WIN_SCORE, swapPositions, createSeries, recordSeriesGame, lineupForGame, collectRounds } from '../js/series.js';

const lineup = { A: { D: 'anna', O: 'ben' }, B: { D: 'carl', O: 'dora' } };
const players = ['anna', 'ben', 'carl', 'dora'].map((id, i) => ({ id, name: id, createdAt: i }));

test('Teams heißen Schwarz und Weiß', () => {
  assert.deepEqual(TEAM, { A: 'Schwarz', B: 'Weiß' });
});

test('Spiel endet bei 10 Toren, 10:9 reicht', () => {
  const ends = [];
  const e = new MatchEngine({ lineup, detection: { targetScore: WIN_SCORE }, onEvent: (ev) => ev.type === 'end' && ends.push(ev) });
  let t = 0;
  for (let i = 0; i < 9; i++) { e.manualGoal((t += 3000), 'A'); e.manualGoal((t += 3000), 'B'); }
  assert.equal(e.finished, false, '9:9 ist noch nicht vorbei');
  e.manualGoal((t += 3000), 'A');
  assert.equal(e.finished, true);
  assert.deepEqual(ends[0].score, { A: 10, B: 9 });
  assert.equal(ends[0].winner, 'A');
});

test('Best of 3: Seiten bleiben, vorne/hinten wird getauscht, 2 Siege gewinnen', () => {
  assert.deepEqual(swapPositions(lineup), { A: { D: 'ben', O: 'anna' }, B: { D: 'dora', O: 'carl' } });
  let s = createSeries('r1', lineup);
  assert.deepEqual(lineupForGame(s), lineup);
  s = recordSeriesGame(s, 'B');
  assert.equal(s.done, false); assert.equal(s.gameNo, 2);
  assert.deepEqual(lineupForGame(s), swapPositions(lineup));
  s = recordSeriesGame(s, 'A');
  assert.equal(s.gameNo, 3);
  assert.deepEqual(lineupForGame(s), lineup, 'Spiel 3 wieder wie Spiel 1');
  s = recordSeriesGame(s, 'A');
  assert.equal(s.done, true); assert.equal(s.winner, 'A'); assert.deepEqual(s.wins, { A: 2, B: 1 });
  let t = recordSeriesGame(recordSeriesGame(createSeries('r2', lineup), 'B'), 'B');
  assert.equal(t.done, true); assert.equal(t.winner, 'B');
});

test('Tore zählen nach dem Positionstausch beim richtigen Spieler', () => {
  const s2 = recordSeriesGame(createSeries('r', lineup), 'A');
  const e = new MatchEngine({ lineup: lineupForGame(s2) });
  const ev = [];
  e.onEvent = (x) => ev.push(x);
  simulateRally(e, { t: 0 }, mulberry32(3), 'A', { kicks: 3, rod: 'Sturm', shotKmh: 25 });
  const g = ev.find((x) => x.type === 'goal').goal;
  assert.equal(g.scorer, 'anna', 'anna spielt in Spiel 2 vorne (Sturm)');
  assert.equal(g.conceder, 'dora', 'dora steht in Spiel 2 hinten bei Weiß');
});

test('Statistik: Runden, Rundensiege und alte Spiele ohne Modus', () => {
  const games = [];
  for (let i = 0; i < 4; i++) games.push(...simulateSeries(lineup, { seed: 10 + i, startedAt: 1e12 + i * 1e7, strengthA: 0.7 }));
  const old = simulateGame(lineup, { seed: 99, startedAt: 1e12 - 1e7 }); // alter Datensatz ohne mode/series
  games.push(old);
  const rounds = collectRounds(games);
  assert.equal(rounds.length, 4);
  for (const r of rounds) {
    assert.ok(r.complete);
    assert.equal(Math.max(r.wins.A, r.wins.B), 2);
    assert.ok(r.games.length >= 2 && r.games.length <= 3);
    assert.deepEqual(r.games[1].lineup, swapPositions(r.games[0].lineup));
  }
  const st = computeStats(games, players);
  assert.equal(st.roundTotals.rounds, 4);
  assert.equal(st.roundTotals.singles, 1);
  assert.equal(st.roundTotals.sweeps + st.roundTotals.deciders, 4);
  const anna = st.players.find((p) => p.id === 'anna');
  assert.equal(anna.rounds, 4);
  assert.equal(anna.roundWins, st.roundTotals.sideWins.A);
  assert.equal(anna.games, games.length);
});

test('100-Tore-Fanfare: Tore aus allen Spielen einer Best-of-3-Runde zählen mit', async () => {
  const { careerGoalCounts, milestoneReached } = await import('../js/stats.js');
  const games = [];
  for (let i = 0; i < 12; i++) games.push(...simulateSeries(lineup, { seed: 40 + i, startedAt: 1e12 + i * 1e7 }));
  const n = careerGoalCounts(games);
  const byHand = {};
  for (const g of games) for (const x of g.goals) if (x.scorer && !x.ownGoal) byHand[x.scorer] = (byHand[x.scorer] || 0) + 1;
  assert.deepEqual(n, byHand, 'jedes Spiel der Runde zählt für den jeweiligen Schützen');
  assert.equal(milestoneReached(99, 100), 100);
  assert.equal(milestoneReached(199, 200), 200);
  assert.equal(milestoneReached(100, 101), null);
});
