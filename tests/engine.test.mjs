import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../js/engine.js';
import { simulateRally, simulateGame, mulberry32 } from '../js/sim.js';
import { computeHomography, applyHomography, tableHomography } from '../js/geometry.js';
import { computeStats } from '../js/stats.js';
import { BallTracker, rgbToHsv } from '../js/tracker.js';
import { DEFAULT_DETECTION } from '../js/config.js';

const lineup = { A: { D: 'anna', O: 'ben' }, B: { D: 'carl', O: 'dora' } };

test('Homographie bildet die vier Ecken exakt ab', () => {
  const src = [{ x: 10, y: 20 }, { x: 300, y: 30 }, { x: 290, y: 200 }, { x: 15, y: 190 }];
  const H = tableHomography(src, { length: 120, width: 68 });
  const exp = [[0, 0], [120, 0], [120, 68], [0, 68]];
  src.forEach((p, i) => {
    const q = applyHomography(H, p);
    assert.ok(Math.abs(q.x - exp[i][0]) < 1e-6 && Math.abs(q.y - exp[i][1]) < 1e-6);
  });
  assert.ok(computeHomography);
});

test('Tor wird erkannt und dem letzten Schützen zugeordnet', () => {
  const events = [];
  const e = new MatchEngine({ lineup, onEvent: (ev) => events.push(ev) });
  const clock = { t: 0 };
  simulateRally(e, clock, mulberry32(3), 'A', { kicks: 3, rod: 'Sturm', shotKmh: 25 });
  const goals = events.filter((x) => x.type === 'goal');
  assert.equal(goals.length, 1);
  const g = goals[0].goal;
  assert.equal(g.scoringTeam, 'A');
  assert.equal(g.scorer, 'ben', 'Sturm von Team A spielt der Angreifer');
  assert.equal(g.conceder, 'carl', 'Gegentor zählt beim Abwehrspieler von B');
  assert.ok(Math.abs(g.speedKmh - 25) < 3, `Tempo ${g.speedKmh} km/h`);
});

test('Eigentor, Torwart-Tor und Hammer werden markiert', () => {
  const run = (opts, team, seed = 5) => {
    const e = new MatchEngine({ lineup });
    simulateRally(e, { t: 0 }, mulberry32(seed), team, opts);
    return e.goals[0];
  };
  const own = run({ ownGoal: true, kicks: 2 }, 'B', 7);
  assert.ok(own.ownGoal && own.tags.includes('eigentor'), JSON.stringify(own));
  assert.equal(own.scoringTeam, 'B');
  assert.ok(['anna', 'ben'].includes(own.scorer));

  const keeper = run({ rod: 'Torwart', kicks: 2, shotKmh: 35 }, 'B');
  assert.equal(keeper.scorer, 'carl');
  assert.ok(keeper.tags.includes('torwart') && keeper.tags.includes('hammer'), keeper.tags.join());

  const slow = run({ kicks: 1, shotKmh: 4 }, 'A');
  assert.ok(slow.tags.includes('schnecke'), slow.tags.join());
});

test('Ball unter der Figur (kurz verdeckt) ist kein Tor', () => {
  const e = new MatchEngine({ lineup });
  let t = 0;
  for (; t < 500; t += 16) e.observe(t, { x: 8, y: 34 });
  for (; t < 1100; t += 16) e.observe(t, null); // 600 ms verdeckt
  for (; t < 1500; t += 16) e.observe(t, { x: 8, y: 34 });
  for (; t < 4000; t += 16) e.observe(t, null); // ruhender Ball verschwindet -> kein Schuss Richtung Tor
  assert.equal(e.goals.length, 0);
});

test('Spiel endet automatisch bei 10 Toren', () => {
  const rec = simulateGame(lineup, { seed: 42, startedAt: 0 });
  assert.equal(Math.max(rec.score.A, rec.score.B), 10);
  assert.equal(rec.goals.length, rec.score.A + rec.score.B);
  const withScorer = rec.goals.filter((g) => g.scorer).length;
  assert.ok(withScorer / rec.goals.length > 0.9, `Schütze erkannt in ${withScorer}/${rec.goals.length}`);
});

test('Statistik: Tore, Gegentore, Punkte und Auszeichnungen', () => {
  const players = ['anna', 'ben', 'carl', 'dora'].map((id) => ({ id, name: id }));
  const games = [1, 2, 3, 4, 5].map((s) => simulateGame(lineup, { seed: s, startedAt: s * 1e8, strengthA: 0.7 }));
  const st = computeStats(games, players);
  const goalsTotal = games.reduce((a, g) => a + g.goals.length, 0);
  assert.equal(st.totals.goals, goalsTotal);
  assert.ok(st.players.every((p, i) => p.points === p.pointsHistory.at(-1).points && (!i || p.points <= st.players[i - 1].points)), 'nach Punkten sortiert');
  const conceded = st.players.reduce((a, p) => a + p.conceded, 0);
  assert.equal(conceded, goalsTotal);
  assert.ok(st.awards.length >= 3);
});

test('Tracker findet einen orangefarbenen Ball', () => {
  const w = 80, h = 50, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = 20; data[i * 4 + 1] = 120; data[i * 4 + 2] = 40; data[i * 4 + 3] = 255; }
  for (let y = 20; y < 25; y++) for (let x = 50; x < 55; x++) { const k = (y * w + x) * 4; data[k] = 250; data[k + 1] = 140; data[k + 2] = 20; }
  const ball = rgbToHsv(250, 140, 20);
  const tr = new BallTracker({ ...DEFAULT_DETECTION, ball, minBlob: 4 });
  const p = tr.detect({ data, width: w, height: h });
  assert.ok(p && Math.abs(p.x - 52) < 0.01 && Math.abs(p.y - 22) < 0.01);
});

test('Trefferquote der Schützen-Erkennung über 300 simulierte Tore', () => {
  let ok = 0, own = 0, ownOk = 0, speedErr = 0;
  const N = 300;
  for (let s = 0; s < N; s++) {
    const rng = mulberry32(1000 + s);
    const e = new MatchEngine({ lineup });
    const isOwn = rng() < 0.2;
    const truth = simulateRally(e, { t: 0 }, rng, rng() < 0.5 ? 'A' : 'B', { ownGoal: isOwn });
    const g = e.goals[0];
    assert.ok(g, `Tor ${s} nicht erkannt`);
    if (g.scorerRod === truth.rod && g.ownGoal === isOwn) ok++;
    if (isOwn) { own++; if (g.ownGoal) ownOk++; }
    speedErr += Math.abs((g.speedKmh ?? 0) - truth.kmh);
  }
  console.log(`  Schütze korrekt: ${ok}/${N}, Eigentore erkannt: ${ownOk}/${own}, Ø Tempo-Fehler: ${(speedErr / N).toFixed(1)} km/h`);
  assert.ok(ok / N > 0.85);
  assert.ok(speedErr / N < 3);
});

test('Megastatistik, Torjägerliste und Spielerprofile', () => {
  const players = ['anna', 'ben', 'carl', 'dora'].map((id, i) => ({ id, name: id, createdAt: i }));
  const games = Array.from({ length: 6 }, (_, i) => simulateGame(lineup, { seed: 100 + i, startedAt: 1e12 + i * 864e5 }));
  const st = computeStats(games, players);
  const T = st.totals;
  assert.equal(T.games, 6);
  assert.equal(T.gameDays, 6);
  assert.equal(T.sideWins.A + T.sideWins.B, 6);
  assert.ok(T.avgDurationMs > 0 && T.durationMs >= T.avgDurationMs);
  assert.ok(T.commonResult && /^\d+:\d+$/.test(T.commonResult.score));
  assert.equal(st.scorers.length, 4);
  for (let i = 1; i < st.scorers.length; i++) assert.ok(st.scorers[i - 1].goals >= st.scorers[i].goals);
  const anna = st.players.find((p) => p.id === 'anna');
  assert.equal(anna.bestMate.id, 'ben');
  assert.ok(['carl', 'dora'].includes(anna.nemesis.id));
  assert.equal(anna.pos.D.games, 6);
  assert.ok(anna.form.length === 5 && anna.form.every((r) => r === 'S' || r === 'N'));
  assert.equal(anna.nextMilestone, 100);
});
