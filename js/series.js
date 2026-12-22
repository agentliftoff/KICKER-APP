// Spielmodus: Einzelspiel, "Best of 3" oder "1 gegen 2". Reine Logik ohne DOM -> mit Node testbar.
//
// Best of 3: Beide Teams bleiben auf ihrer Seite (A = Schwarz, B = Weiß). Nach jedem Spiel tauschen
// die beiden Mitspieler eines Teams ihre Position: wer vorne war (Mittelfeld + Sturm), spielt hinten
// (Abwehr + Tor) und umgekehrt. Wer zuerst 2 Spiele gewinnt, gewinnt die Runde.
//
// 1 gegen 2 (solo3): ebenfalls Best of 3. Ein Spieler hat allein alle Stangen seines Teams und steht deshalb
// in der Aufstellung auf beiden Positionen: { D: id, O: id }. Im Zweierteam wird wie oben getauscht.

export const TEAM = { A: 'Schwarz', B: 'Weiß' };
export const WIN_SCORE = 10;   // ein Spiel endet bei 10 Toren, 1 Tor Vorsprung reicht (10:9 gewinnt)
export const BO3_WINS = 2;

export const MODES = {
  single: { label: 'Einzelspiel' },
  bo3: { label: 'Best of 3' },
  solo3: { label: '1 gegen 2, Best of 3' },
};
/** Modi, die als Runde bis 2 Siege gespielt werden. */
export const isRoundMode = (mode) => mode === 'bo3' || mode === 'solo3';

/** Spielt dieses Team mit nur einem Spieler? */
export const isSolo = (lineup, t) => !!lineup?.[t]?.D && lineup[t].D === lineup[t].O;

/** Vorne/hinten innerhalb beider Teams tauschen, Seiten bleiben gleich. */
export function swapPositions(l) {
  return { A: { D: l.A.O, O: l.A.D }, B: { D: l.B.O, O: l.B.D } };
}

/** Neue Best-of-3-Runde. lineup = Aufstellung für Spiel 1. */
export function createSeries(id, lineup, startedAt = Date.now(), mode = 'bo3') {
  return { id, mode, startedAt, lineup, wins: { A: 0, B: 0 }, gameNo: 1, done: false, winner: null };
}

/** Aufstellung für Spiel n (1-basiert) der Runde. */
export function lineupForGame(series, n = series.gameNo) {
  return n % 2 === 1 ? series.lineup : swapPositions(series.lineup);
}

/** Ergebnis eines Spiels eintragen. Gibt eine neue Runde zurück (done/winner gesetzt, sobald 2 Siege). */
export function recordSeriesGame(series, winner) {
  const wins = { ...series.wins, [winner]: series.wins[winner] + 1 };
  const done = wins[winner] >= BO3_WINS;
  return { ...series, wins, done, winner: done ? winner : null, gameNo: done ? series.gameNo : series.gameNo + 1 };
}

/** Info, die in jedem gespeicherten Spiel einer Runde steht. */
export function seriesTag(series) {
  return { id: series.id, mode: series.mode, game: series.gameNo };
}

/**
 * Runden (Best of 3 und 1 gegen 2) aus den gespeicherten Spielen zusammensetzen (Spiele tragen series.id).
 * Ältere Spiele ohne series-Feld sind Einzelspiele.
 */
export function collectRounds(games) {
  const by = {};
  for (const g of games) {
    if (!isRoundMode(g.series?.mode) || !g.winner) continue;
    (by[g.series.id] ??= []).push(g);
  }
  return Object.entries(by).map(([id, gs]) => {
    gs.sort((a, b) => (a.series.game - b.series.game) || (a.startedAt - b.startedAt));
    const wins = { A: 0, B: 0 };
    let winner = null;
    for (const g of gs) {
      if (winner) break;
      wins[g.winner]++;
      if (wins[g.winner] >= BO3_WINS) winner = g.winner;
    }
    const first = gs[0].lineup;
    return {
      id, mode: gs[0].series.mode, games: gs, wins, winner, complete: !!winner,
      teams: { A: [...new Set([first.A.D, first.A.O])], B: [...new Set([first.B.D, first.B.O])] },
      startedAt: gs[0].startedAt, endedAt: gs[gs.length - 1].endedAt ?? gs[gs.length - 1].startedAt,
    };
  }).sort((a, b) => a.startedAt - b.startedAt);
}
