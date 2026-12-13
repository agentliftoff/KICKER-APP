// Auswertung aller gespeicherten Spiele -> Kennzahlen für das Dashboard. Reine Funktionen.

import { SPECIAL_LABELS } from './config.js';
import { collectRounds } from './series.js';

const ELO_START = 1000, ELO_K = 32;
const teamOf = (lineup, pid) => (Object.values(lineup.A).includes(pid) ? 'A' : Object.values(lineup.B).includes(pid) ? 'B' : null);
const posOf = (lineup, pid) => { for (const t of ['A', 'B']) for (const p of ['D', 'O']) if (lineup[t][p] === pid) return p; return null; };

function emptyPlayer(p) {
  return {
    id: p.id, name: p.name, games: 0, wins: 0, losses: 0, goals: 0, ownGoals: 0, assists: 0,
    conceded: 0, gamesAsDefender: 0, gamesAsAttacker: 0, shots: [], maxShot: 0,
    specials: Object.fromEntries(Object.keys(SPECIAL_LABELS).map((k) => [k, 0])),
    rods: {}, form: [], rounds: 0, roundWins: 0, pos: { D: { games: 0, wins: 0 }, O: { games: 0, wins: 0 } }, mates: {}, opps: {}, elo: ELO_START, eloHistory: [], streak: 0, bestStreak: 0, shutoutWins: 0, shutoutLosses: 0,
  };
}

export function computeStats(games, players) {
  const sorted = [...games].filter((g) => g.winner).sort((a, b) => a.startedAt - b.startedAt);
  const P = Object.fromEntries(players.map((p) => [p.id, emptyPlayer(p)]));
  const pairs = {};
  const records = { fastestGoal: null, quickestGoal: null, longestGame: null, biggestWin: null, mostGoalsInGame: null };
  const totals = { games: sorted.length, goals: 0, specials: {}, speedSum: 0, speedN: 0, durationMs: 0, ownGoals: 0, sideWins: { A: 0, B: 0 }, shutouts: 0, results: {}, days: new Set(), first: null, last: null };
  const goalsByWeek = {};

  for (const g of sorted) {
    const ids = [g.lineup.A.D, g.lineup.A.O, g.lineup.B.D, g.lineup.B.O];
    // Elo (Team-Elo = Durchschnitt)
    const teamElo = (t) => ((P[g.lineup[t].D]?.elo ?? ELO_START) + (P[g.lineup[t].O]?.elo ?? ELO_START)) / 2;
    const eA = 1 / (1 + 10 ** ((teamElo('B') - teamElo('A')) / 400));
    const margin = Math.abs(g.score.A - g.score.B);
    const mult = Math.log(margin + 1) + 0.5; // höherer Sieg -> mehr Punkte
    const deltaA = ELO_K * mult * ((g.winner === 'A' ? 1 : 0) - eA);

    for (const t of ['A', 'B']) {
      for (const pos of ['D', 'O']) {
        const s = P[g.lineup[t][pos]];
        if (!s) continue;
        const won = g.winner === t;
        s.games++; won ? s.wins++ : s.losses++;
        s.form.push(won ? 'S' : 'N');
        s.pos[pos].games++; if (won) s.pos[pos].wins++;
        const mate = g.lineup[t][pos === 'D' ? 'O' : 'D'];
        s.mates[mate] ??= { games: 0, wins: 0 }; s.mates[mate].games++; if (won) s.mates[mate].wins++;
        for (const o of Object.values(g.lineup[t === 'A' ? 'B' : 'A'])) { s.opps[o] ??= { games: 0, wins: 0 }; s.opps[o].games++; if (won) s.opps[o].wins++; }
        pos === 'D' ? s.gamesAsDefender++ : s.gamesAsAttacker++;
        s.streak = won ? Math.max(1, s.streak + 1) : Math.min(-1, s.streak - 1);
        s.bestStreak = Math.max(s.bestStreak, s.streak);
        const opp = t === 'A' ? g.score.B : g.score.A;
        const own = g.score[t];
        if (won && opp === 0) s.shutoutWins++;
        if (!won && own === 0) s.shutoutLosses++;
        s.elo += t === 'A' ? deltaA : -deltaA;
        s.eloHistory.push({ t: g.startedAt, elo: Math.round(s.elo) });
      }
      const key = [g.lineup[t].D, g.lineup[t].O].sort().join('+');
      pairs[key] ??= { ids: [g.lineup[t].D, g.lineup[t].O], games: 0, wins: 0, goalsFor: 0, goalsAgainst: 0 };
      pairs[key].games++; if (g.winner === t) pairs[key].wins++;
      pairs[key].goalsFor += g.score[t]; pairs[key].goalsAgainst += g.score[t === 'A' ? 'B' : 'A'];
    }

    totals.durationMs += g.durationMs || 0;
    totals.sideWins[g.winner]++;
    if (Math.min(g.score.A, g.score.B) === 0) totals.shutouts++;
    const res = `${Math.max(g.score.A, g.score.B)}:${Math.min(g.score.A, g.score.B)}`;
    totals.results[res] = (totals.results[res] || 0) + 1;
    totals.days.add(new Date(g.startedAt).toDateString());
    totals.first ??= g.startedAt; totals.last = g.startedAt;
    const perPlayerGoals = {};
    for (const goal of g.goals) {
      totals.goals++;
      if (goal.ownGoal) totals.ownGoals++;
      const wk = weekKey(g.startedAt);
      goalsByWeek[wk] = (goalsByWeek[wk] || 0) + 1;
      if (goal.conceder && P[goal.conceder]) P[goal.conceder].conceded++;
      if (goal.scorer && P[goal.scorer]) {
        const s = P[goal.scorer];
        if (goal.ownGoal) s.ownGoals++;
        else {
          s.goals++;
          perPlayerGoals[goal.scorer] = (perPlayerGoals[goal.scorer] || 0) + 1;
          if (goal.scorerRod) s.rods[goal.scorerRod] = (s.rods[goal.scorerRod] || 0) + 1;
          if (goal.speedKmh) { s.shots.push(goal.speedKmh); s.maxShot = Math.max(s.maxShot, goal.speedKmh); }
        }
        for (const tag of goal.tags || []) s.specials[tag] = (s.specials[tag] || 0) + 1;
      }
      if (goal.assist && P[goal.assist]) P[goal.assist].assists++;
      for (const tag of goal.tags || []) totals.specials[tag] = (totals.specials[tag] || 0) + 1;
      if (goal.speedKmh) {
        totals.speedSum += goal.speedKmh; totals.speedN++;
        if (!records.fastestGoal || goal.speedKmh > records.fastestGoal.speedKmh) records.fastestGoal = { ...goal, gameId: g.id, at: g.startedAt };
      }
      if (goal.rallyMs != null && goal.rallyMs >= 0 && !goal.ownGoal && (!records.quickestGoal || goal.rallyMs < records.quickestGoal.rallyMs))
        records.quickestGoal = { ...goal, gameId: g.id, at: g.startedAt };
    }
    for (const [pid, n] of Object.entries(perPlayerGoals))
      if (!records.mostGoalsInGame || n > records.mostGoalsInGame.n) records.mostGoalsInGame = { player: pid, n, at: g.startedAt };
    if (!records.longestGame || g.durationMs > records.longestGame.durationMs) records.longestGame = { durationMs: g.durationMs, at: g.startedAt, score: g.score };
    if (!records.biggestWin || margin > records.biggestWin.margin) records.biggestWin = { margin, score: g.score, lineup: g.lineup, at: g.startedAt };
    void ids;
  }

  // Best-of-3-Runden: Teams bleiben gleich, nur vorne/hinten wird getauscht -> Runde zählt fürs Team
  const rounds = collectRounds(games);
  const done = rounds.filter((r) => r.complete);
  for (const r of done) for (const t of ['A', 'B']) for (const pid of r.teams[t]) {
    if (!P[pid]) continue;
    P[pid].rounds++; if (r.winner === t) P[pid].roundWins++;
  }
  const roundTotals = {
    rounds: done.length, open: rounds.length - done.length,
    sweeps: done.filter((r) => Math.min(r.wins.A, r.wins.B) === 0).length,
    deciders: done.filter((r) => Math.min(r.wins.A, r.wins.B) === 1).length,
    sideWins: { A: done.filter((r) => r.winner === 'A').length, B: done.filter((r) => r.winner === 'B').length },
    singles: sorted.filter((g) => g.series?.mode !== 'bo3').length,
  };

  const list = Object.values(P).map((s) => ({
    ...s,
    elo: Math.round(s.elo),
    winRate: s.games ? s.wins / s.games : 0,
    roundWinRate: s.rounds ? s.roundWins / s.rounds : 0,
    goalsPerGame: s.games ? s.goals / s.games : 0,
    concededPerDefGame: s.gamesAsDefender ? s.conceded / s.gamesAsDefender : null,
    avgShot: s.shots.length ? s.shots.reduce((a, b) => a + b, 0) / s.shots.length : null,
    form: s.form.slice(-5),
    nextMilestone: Math.floor(s.goals / 100) * 100 + 100,
    bestMate: pick(s.mates, (r) => r.wins / r.games),
    nemesis: pick(s.opps, (r) => -(r.wins / r.games)),
    favouriteVictim: pick(s.opps, (r) => r.wins / r.games),
  }));
  const resultsSorted = Object.entries(totals.results).sort((a, b) => b[1] - a[1]);
  const { days, ...rest } = totals;

  return {
    players: list.sort((a, b) => b.elo - a.elo),
    pairs: Object.values(pairs).map((p) => ({ ...p, winRate: p.games ? p.wins / p.games : 0 })).sort((a, b) => b.winRate - a.winRate || b.games - a.games),
    records,
    rounds: [...rounds].reverse(), roundTotals,
    totals: {
      ...rest, avgSpeed: totals.speedN ? totals.speedSum / totals.speedN : null,
      gameDays: days.size,
      avgDurationMs: totals.games ? totals.durationMs / totals.games : 0,
      goalsPerGame: totals.games ? totals.goals / totals.games : 0,
      commonResult: resultsSorted[0] ? { score: resultsSorted[0][0], n: resultsSorted[0][1] } : null,
    },
    scorers: [...list].filter((s) => s.games > 0).sort((a, b) => b.goals - a.goals || a.games - b.games),
    goalsByWeek,
    awards: awards(list),
  };
}

/** Bester Eintrag aus {id: {games, wins}} (mind. 2 gemeinsame Spiele). */
function pick(map, score) {
  const c = Object.entries(map).filter(([, r]) => r.games >= 2);
  if (!c.length) return null;
  c.sort((a, b) => score(b[1]) - score(a[1]) || b[1].games - a[1].games);
  const [id, r] = c[0];
  return { id, games: r.games, wins: r.wins, winRate: r.wins / r.games };
}

function weekKey(ts) {
  const d = new Date(ts);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const wk = 1 + Math.round(((d - firstThu) / 864e5 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-KW${String(wk).padStart(2, '0')}`;
}

function top(list, fn, { min = 1, low = false } = {}) {
  const c = list.filter((s) => fn(s) != null && (low || fn(s) >= min));
  if (!c.length) return null;
  c.sort((a, b) => (low ? fn(a) - fn(b) : fn(b) - fn(a)));
  return { player: c[0], value: fn(c[0]) };
}

function awards(list) {
  const played = list.filter((s) => s.games > 0);
  return [
    { key: 'king', icon: '👑', title: 'Torschützenkönig', unit: 'Tore', ...top(played, (s) => s.goals) },
    { key: 'wall', icon: '🧱', title: 'Die Mauer', unit: 'Gegentore/Abwehrspiel', ...top(played.filter((s) => s.gamesAsDefender), (s) => s.concededPerDefGame, { low: true }), digits: 1 },
    { key: 'rocket', icon: '🚀', title: 'Härtester Schuss', unit: 'km/h', ...top(played, (s) => s.maxShot), digits: 1 },
    { key: 'gurke', icon: '🥒', title: 'Gurkenkönig', unit: 'Gurkentore', ...top(played, (s) => s.specials.gurke) },
    { key: 'assist', icon: '🤝', title: 'Vorlagengeber', unit: 'Vorlagen', ...top(played, (s) => s.assists) },
    { key: 'oops', icon: '🙈', title: 'Eigentor-Spezialist', unit: 'Eigentore', ...top(played, (s) => s.ownGoals) },
  ].filter((a) => a.player);
}

/** Karriere-Tore je Spieler (ohne Eigentore), aus denselben Spielen wie die Statistik (nur beendete Spiele). */
export function careerGoalCounts(games) {
  const n = {};
  for (const g of games) {
    if (!g.winner) continue;
    for (const goal of g.goals || []) if (goal.scorer && !goal.ownGoal) n[goal.scorer] = (n[goal.scorer] || 0) + 1;
  }
  return n;
}

/** Liefert den erreichten Meilenstein (100, 200, …), wenn der Torstand von `before` auf `after` eine Marke überschreitet. */
export function milestoneReached(before, after, step = 100) {
  if (after <= before) return null;
  const m = Math.floor(after / step) * step;
  return m > before && m > 0 ? m : null;
}
