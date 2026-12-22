// Standardspieler der Kickerrunde und Reihenfolge der Spielerliste. Reine Logik ohne DOM.

export const DEFAULT_PLAYERS = ['Tobi', 'Olli', 'Kay', 'Basti'];

const key = (name) => String(name ?? '').trim().toLowerCase();
const defaultIndex = (p) => DEFAULT_PLAYERS.findIndex((n) => key(n) === key(p.name));
// Feste IDs: Legen mehrere Handys die Standardspieler an, entstehen in der Gruppe keine doppelten Spieler.
const defaultId = (name) => `std-${key(name)}`;

/** Standardspieler, deren Name noch fehlt (Groß-/Kleinschreibung egal). */
export function missingDefaults(players) {
  return DEFAULT_PLAYERS
    .filter((n) => !players.some((p) => key(p.name) === key(n)))
    .map((name) => ({ id: defaultId(name), name, createdAt: DEFAULT_PLAYERS.indexOf(name) + 1 }));
}

/** Automatisch ergänzen nur, wenn noch keine anderen Namen eingetragen sind (sonst gäbe es z. B. Tobias und Tobi). */
export const canAutoFill = (players) => players.every((p) => defaultIndex(p) >= 0);

/** Noch unberührte Neuinstallation: nur automatisch angelegte Standardspieler, keine Spiele. */
export const isPristine = (players, games) => !games.length && players.every((p) => p.id === defaultId(p.name));

/** Standardspieler zuerst (Tobi, Olli, Kay, Basti), danach alle anderen in der Reihenfolge des Anlegens. */
export function sortPlayers(players) {
  const rank = (p) => { const i = defaultIndex(p); return i < 0 ? DEFAULT_PLAYERS.length : i; };
  return [...players].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
}
