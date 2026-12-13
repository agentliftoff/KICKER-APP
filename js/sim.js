// Simulator: erzeugt künstliche Ballbahnen (wie sie die Kamera liefern würde) und spielt sie
// durch die echte MatchEngine. Dient für Tests und für den Demo-Modus der App.

import { DEFAULT_TABLE, ROD_LAYOUT } from './config.js';
import { MatchEngine } from './engine.js';
import { createSeries, recordSeriesGame, lineupForGame, seriesTag } from './series.js';

export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FPS = 60, DT = 1000 / FPS;

/** Bewegt den Ball linear von a nach b mit speed (cm/s) und füttert die Engine. */
function move(engine, clock, a, b, speed, noise, rng, table) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const dur = (dist / speed) * 1000;
  const t0 = clock.t;
  while (clock.t + DT <= t0 + dur) {
    clock.t += DT;
    const f = (clock.t - t0) / dur;
    const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
    const visible = x >= 0 && x <= table.length;
    engine.observe(clock.t, visible ? { x: x + (rng() - 0.5) * noise, y: y + (rng() - 0.5) * noise } : null);
  }
}

function idle(engine, clock, ms, pos, noise, rng) {
  const end = clock.t + ms;
  while (clock.t + DT <= end) {
    clock.t += DT;
    engine.observe(clock.t, pos ? { x: pos.x + (rng() - 0.5) * noise, y: pos.y + (rng() - 0.5) * noise } : null);
  }
}

/**
 * Simuliert einen Ballwechsel, der mit einem Tor für scoringTeam endet.
 * opts.ownGoal: letzter Kontakt vom verteidigenden Team.
 */
export function simulateRally(engine, clock, rng, scoringTeam, opts = {}) {
  const table = engine.table, W = table.width, L = table.length;
  const noise = opts.noise ?? 0.3;
  let pos = { x: L / 2, y: W / 2 + (rng() - 0.5) * 10 };
  idle(engine, clock, opts.kickoffMs ?? 800 + rng() * 2500, pos, noise, rng);
  const nKicks = opts.kicks ?? 2 + Math.floor(rng() * 8);
  const rodsOf = (team) => ROD_LAYOUT.map((r, i) => ({ ...r, i })).filter((r) => r.team === team);
  let lastY = pos.y;
  for (let k = 0; k < nKicks; k++) {
    const team = rng() < 0.5 ? 'A' : 'B';
    const rod = rodsOf(team)[Math.floor(rng() * 4)];
    lastY = lastY > W / 2 ? 8 + rng() * 18 : W - 8 - rng() * 18; // Seitenwechsel -> klarer Richtungswechsel
    const target = { x: table.rods[rod.i] + (rng() - 0.5) * 2, y: lastY };
    move(engine, clock, pos, target, 120 + rng() * 500, noise, rng, table);
    pos = target;
    if (rng() < 0.5) idle(engine, clock, 200 + rng() * 1800, pos, noise, rng); // Ball gestoppt/aufgebaut
    if (rng() < 0.07) { // Abpraller an der Bande
      const wall = { x: pos.x + (rng() - 0.5) * 20, y: pos.y > W / 2 ? 0.5 : W - 0.5 };
      move(engine, clock, pos, wall, 200 + rng() * 400, noise, rng, table);
      pos = wall;
    }
  }
  // Abschluss
  const shooterTeam = opts.ownGoal ? (scoringTeam === 'A' ? 'B' : 'A') : scoringTeam;
  const shooterRods = rodsOf(shooterTeam).filter((r) => (opts.rod ? r.rod === opts.rod : true));
  const weights = { Sturm: 0.62, Mittelfeld: 0.25, Abwehr: 0.09, Torwart: 0.04 };
  let r = rng() * shooterRods.reduce((a, x) => a + weights[x.rod], 0), rod = shooterRods[0];
  for (const x of shooterRods) { r -= weights[x.rod]; if (r <= 0) { rod = x; break; } }
  const shotFrom = { x: table.rods[rod.i], y: pos.y > W / 2 ? 12 + rng() * 10 : W - 12 - rng() * 10 };
  move(engine, clock, pos, shotFrom, 150 + rng() * 300, noise, rng, table);
  if (opts.pause) idle(engine, clock, opts.pause, shotFrom, noise, rng); // Ball gestoppt (z.B. eingeklemmt)
  const goalX = scoringTeam === 'A' ? L + 6 : -6;
  const goalY = W / 2 + (rng() - 0.5) * (table.goalWidth - 4);
  const kmh = opts.shotKmh ?? 8 + rng() * 20;
  move(engine, clock, shotFrom, { x: goalX, y: goalY }, kmh / 0.036, noise, rng, table);
  idle(engine, clock, 3200, null, noise, rng); // Ball im Tor + Herausnehmen
  return { shooterTeam, rod: rod.rod, rodIndex: rod.i, kmh };
}

/** Komplettes Spiel simulieren -> Datensatz wie aus der Live-Erkennung. */
export function simulateGame(lineup, { seed = 1, startedAt = Date.now(), target = 10, strengthA = 0.5 } = {}) {
  const rng = mulberry32(seed);
  const engine = new MatchEngine({ lineup, detection: { targetScore: target } });
  const clock = { t: 0 };
  let guard = 0;
  while (!engine.finished && guard++ < 60) {
    const team = rng() < strengthA ? 'A' : 'B';
    simulateRally(engine, clock, rng, team, {
      ownGoal: rng() < 0.06,
      shotKmh: rng() < 0.12 ? 32 + rng() * 15 : undefined,
      rod: rng() < 0.05 ? 'Torwart' : undefined,
    });
  }
  return engine.toRecord({ id: `demo-${seed}-${startedAt}`, startedAt, endedAt: startedAt + clock.t, source: 'demo' });
}

/** Komplette Best-of-3-Runde simulieren -> Liste von Spiel-Datensätzen (wie live gespeichert). */
export function simulateSeries(lineup, { seed = 1, startedAt = Date.now(), strengthA = 0.5 } = {}) {
  let s = createSeries(`demo-bo3-${seed}-${startedAt}`, lineup, startedAt);
  const recs = [];
  let t = startedAt;
  while (!s.done) {
    const rec = simulateGame(lineupForGame(s), { seed: seed * 7 + s.gameNo, startedAt: t, strengthA });
    rec.mode = 'bo3'; rec.series = seriesTag(s);
    recs.push(rec);
    s = recordSeriesGame(s, rec.winner);
    t = rec.endedAt + 60e3;
  }
  return recs;
}

export { DEFAULT_TABLE };
