// Spielerrangliste nach dem Prinzip der FIFA-Weltrangliste. Reine Logik ohne DOM.
//
// Jeder startet mit 1000 Punkten. Nach jedem Spiel:
//   Punkte = Ergebnis + Tore + Abstand
//   Ergebnis = 40 × (W − We)   W = 1 bei Sieg, 0 bei Niederlage
//                              We = Siegerwartung = 1 / (10^(−Vorsprung / 600) + 1), wie bei der FIFA
//   Tore     = 1 Punkt pro selbst geschossenem Tor (Eigentore zählen nicht)
//   Abstand  = nur bei Siegen: 1 Punkt pro Tor Vorsprung (10:4 gibt 6 Punkte)
// Teamstärke = Durchschnitt der Mitspieler. Wer allein gegen zwei spielt, gilt als 100 Punkte schwächer:
// Ein Sieg allein bringt also mehr, eine Niederlage kostet weniger.

export const START_POINTS = 1000;
export const RESULT_WEIGHT = 40;
export const GOAL_POINTS = 1;
export const MARGIN_POINTS = 1;
export const SOLO_HANDICAP = 100;
const FIFA_SCALE = 600;
const SESSION_GAP_MS = 6 * 36e5; // längere Pause = neuer Spielabend

const other = (t) => (t === 'A' ? 'B' : 'A');

/** Spieler eines Teams ohne Doppelte: 2 im Duo, 1 beim Solo-Spieler (steht hinten und vorne). */
export const teamPlayers = (lineup, t) => [...new Set([lineup?.[t]?.D, lineup?.[t]?.O].filter(Boolean))];

export const winExpectation = (own, opp) => 1 / (10 ** (-(own - opp) / FIFA_SCALE) + 1);

/** Punkte für ein Spiel: { [spielerId]: { result, goals, margin, total } }. points = Stand vor dem Spiel. */
export function gamePoints(game, points = {}) {
  const ids = { A: teamPlayers(game.lineup, 'A'), B: teamPlayers(game.lineup, 'B') };
  const strength = (t) => {
    const avg = ids[t].reduce((s, id) => s + (points[id] ?? START_POINTS), 0) / (ids[t].length || 1);
    return ids[t].length === 1 && ids[other(t)].length > 1 ? avg - SOLO_HANDICAP : avg;
  };
  const S = { A: strength('A'), B: strength('B') };
  const out = {};
  for (const t of ['A', 'B']) {
    const won = game.winner === t;
    const result = Math.round(RESULT_WEIGHT * ((won ? 1 : 0) - winExpectation(S[t], S[other(t)])));
    const margin = won ? MARGIN_POINTS * Math.abs(game.score.A - game.score.B) : 0;
    for (const id of ids[t]) {
      const goals = GOAL_POINTS * (game.goals ?? []).filter((g) => g.scorer === id && !g.ownGoal).length;
      out[id] = { result, goals, margin, total: result + goals + margin };
    }
  }
  return out;
}

const byRank = (a, b) => b.points - a.points || b.wins - a.wins || b.goals - a.goals || b.marginSum - a.marginSum || a.order - b.order;

/**
 * Rangliste über alle beendeten Spiele.
 * @returns {{ table: object[], lastGame: {game: object, points: object}|null }}
 *   table: je Spieler { id, name, rank (null ohne Spiel), move (Plätze seit dem letzten Spielabend, + = hoch),
 *   points, eveningPoints, games, wins, goals, marginSum, avgMargin, form, history }
 */
export function computeRanking(games, players) {
  const sorted = games.filter((g) => g.winner).sort((a, b) => a.startedAt - b.startedAt);
  const R = {};
  const entry = (id) => (R[id] ??= { id, points: START_POINTS, games: 0, wins: 0, goals: 0, marginSum: 0, form: [], history: [] });
  players.forEach((p, order) => Object.assign(entry(p.id), { name: p.name, order }));
  const ranks = () => {
    const l = players.map((p) => R[p.id]).filter((r) => r.games).sort(byRank);
    return Object.fromEntries(l.map((r, i) => [r.id, i + 1]));
  };

  let before = {}, startPoints = {}, prev = null, lastGame = null;
  for (const g of sorted) {
    if (prev !== null && g.startedAt - prev > SESSION_GAP_MS) {
      before = ranks();
      startPoints = Object.fromEntries(Object.values(R).map((r) => [r.id, r.points]));
    }
    prev = g.startedAt;
    const pts = gamePoints(g, Object.fromEntries(Object.values(R).map((r) => [r.id, r.points])));
    for (const t of ['A', 'B']) for (const id of teamPlayers(g.lineup, t)) {
      const r = entry(id), won = g.winner === t;
      r.points += pts[id].total; r.games++; r.goals += pts[id].goals / GOAL_POINTS;
      if (won) { r.wins++; r.marginSum += Math.abs(g.score.A - g.score.B); }
      r.form.push(won ? 'S' : 'N');
      r.history.push({ t: g.startedAt, points: r.points });
    }
    lastGame = { game: g, points: pts };
  }

  const now = ranks();
  const table = players.map((p) => R[p.id])
    .sort((a, b) => (b.games > 0) - (a.games > 0) || byRank(a, b))
    .map((r) => ({
      ...r, form: r.form.slice(-5), rank: now[r.id] ?? null,
      move: before[r.id] && now[r.id] ? before[r.id] - now[r.id] : 0,
      eveningPoints: r.points - (startPoints[r.id] ?? START_POINTS),
      avgMargin: r.wins ? r.marginSum / r.wins : 0,
    }));
  return { table, lastGame };
}
