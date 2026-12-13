// Lokale Datenbank im Browser (IndexedDB). Tabellen: players, games, settings.
// Export/Import als JSON, damit ihr die Daten zwischen Handys teilen oder sichern könnt.

const DB_NAME = 'kicker-stats', VERSION = 1;
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('players')) db.createObjectStore('players', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r instanceof IDBRequest ? r.result : r); // fehlender Schlüssel -> undefined (nicht das Request-Objekt)
    t.onerror = () => reject(t.error);
  });
}

export const db = {
  allPlayers: () => tx('players', 'readonly', (s) => s.getAll()),
  putPlayer: (p) => tx('players', 'readwrite', (s) => s.put(p)),
  deletePlayer: (id) => tx('players', 'readwrite', (s) => s.delete(id)),
  allGames: () => tx('games', 'readonly', (s) => s.getAll()),
  putGame: (g) => tx('games', 'readwrite', (s) => s.put(g)),
  deleteGame: (id) => tx('games', 'readwrite', (s) => s.delete(id)),
  getSetting: (k) => tx('settings', 'readonly', (s) => s.get(k)),
  setSetting: (k, v) => tx('settings', 'readwrite', (s) => s.put(v, k)),
  async exportAll() {
    return { app: 'kicker-stats', version: 1, exportedAt: Date.now(), players: await this.allPlayers(), games: await this.allGames() };
  },
  async importAll(data, { replace = false } = {}) {
    if (data?.app !== 'kicker-stats') throw new Error('Keine Kicker-Stats-Datei');
    if (replace) await this.clear();
    for (const p of data.players || []) await this.putPlayer(p);
    for (const g of data.games || []) await this.putGame(g); // gleiche IDs werden zusammengeführt
  },
  async clear() {
    await tx('players', 'readwrite', (s) => s.clear());
    await tx('games', 'readwrite', (s) => s.clear());
  },
};
