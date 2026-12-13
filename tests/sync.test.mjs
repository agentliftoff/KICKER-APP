import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sync, makeInviteLink, parseInvite, newGroupCode, normalizeUrl } from '../js/sync.js';

const URL_ = 'https://kicker-test-default-rtdb.europe-west1.firebasedatabase.app';

/** Minimaler Nachbau der Firebase-REST-API (GET, PATCH mit Mehrpfad-Update) im Speicher. */
function fakeFirebase() {
  const root = {};
  let online = true;
  const at = (path, create) => {
    let o = root;
    for (const k of path) { if (!(k in o)) { if (!create) return undefined; o[k] = {}; } o = o[k]; }
    return o;
  };
  const fetch = async (url, opts = {}) => {
    if (!online) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    assert.ok(u.href.startsWith(URL_));
    const path = u.pathname.replace(/\.json$/, '').split('/').filter(Boolean);
    if ((opts.method ?? 'GET') === 'GET') {
      const v = at(path, false);
      const out = u.searchParams.get('shallow') && v ? Object.fromEntries(Object.keys(v).map((k) => [k, true])) : v;
      return { ok: true, status: 200, json: async () => structuredClone(out ?? null) };
    }
    if (opts.method === 'PATCH') {
      const body = JSON.parse(opts.body);
      for (const [k, v] of Object.entries(body)) {
        const parts = [...path, ...k.split('/')];
        at(parts.slice(0, -1), true)[parts.at(-1)] = structuredClone(v);
      }
      return { ok: true, status: 200, json: async () => body };
    }
    return { ok: false, status: 405 };
  };
  return { root, fetch, setOnline: (v) => { online = v; } };
}

/** Lokale Datenbank eines Geräts im Speicher (gleiche Schnittstelle wie js/db.js). */
function memStore() {
  const players = new Map(), games = new Map(), settings = new Map();
  const c = (x) => structuredClone(x);
  return {
    allPlayers: async () => [...players.values()].map(c), putPlayer: async (p) => { players.set(p.id, c(p)); }, deletePlayer: async (id) => { players.delete(id); },
    allGames: async () => [...games.values()].map(c), putGame: async (g) => { games.set(g.id, c(g)); }, deleteGame: async (id) => { games.delete(id); },
    getSetting: async (k) => c(settings.get(k)), setSetting: async (k, v) => { settings.set(k, c(v)); },
  };
}

const game = (id, extra = {}) => ({ id, startedAt: 1, lineup: { A: { D: 'a', O: 'b' }, B: { D: 'c', O: 'd' } }, score: { A: 6, B: 2 }, goals: [], winner: 'A', ...extra });

test('Einladungslink: hin und zurück, nur gültige Codes', () => {
  const cfg = { url: URL_, group: newGroupCode() };
  assert.equal(cfg.group.length, 24);
  const link = makeInviteLink(cfg, 'https://kay.github.io/KICKER-APP/#alt');
  assert.ok(link.startsWith('https://kay.github.io/KICKER-APP/#join='));
  assert.deepEqual(parseInvite(link), cfg);
  assert.deepEqual(parseInvite(link.split('#')[1]), cfg);
  assert.equal(parseInvite('https://example.com'), null);
  assert.equal(parseInvite('#join=kaputt!!'), null);
  assert.equal(normalizeUrl('kicker.firebaseio.com/'), 'https://kicker.firebaseio.com');
});

test('Vier Geräte sehen dieselben Spiele, offline aufgezeichnete Spiele kommen nach', async () => {
  const fb = fakeFirebase();
  const cfg = { url: URL_, group: newGroupCode() };
  const devices = [0, 1, 2, 3].map(() => { const store = memStore(); return { store, sync: new Sync(store, { fetch: fb.fetch, EventSource: null }) }; });
  const [kay, ...friends] = devices;

  // Kay hat schon Spieler und ein Spiel lokal, erstellt die Gruppe und lädt alles hoch
  await kay.store.putPlayer({ id: 'p1', name: 'Kay', createdAt: 1 });
  await kay.store.putGame(game('g0'));
  await kay.sync.connect(cfg, { mode: 'upload' });
  for (const f of friends) await f.sync.connect(parseInvite(makeInviteLink(cfg, 'https://x/')), { mode: 'replace' });
  for (const f of friends) {
    assert.deepEqual((await f.store.allPlayers()).map((p) => p.name), ['Kay']);
    assert.deepEqual((await f.store.allGames())[0].goals, [], 'leere Listen bleiben erhalten');
  }

  // Freund 1 legt einen Spieler an, Kay zeichnet offline ein Spiel auf
  await friends[0].sync.savePlayer({ id: 'p2', name: 'Max', createdAt: 2 });
  fb.setOnline(false);
  await kay.sync.saveGame(game('g1', { goals: [{ t: 1000, scorer: 'p1', tags: [] }] }));
  await kay.sync.syncNow();
  assert.notEqual(kay.sync.state, 'ok');
  assert.equal(Object.keys(await kay.store.getSetting('syncOutbox')).length, 1, 'Spiel wartet im Ausgang');
  assert.equal((await kay.store.allGames()).length, 2, 'lokal sofort sichtbar');
  fb.setOnline(true);
  await kay.sync.syncNow();
  assert.deepEqual(await kay.store.getSetting('syncOutbox'), {});

  for (const d of devices) {
    await d.sync.syncNow();
    assert.deepEqual((await d.store.allGames()).map((g) => g.id).sort(), ['g0', 'g1']);
    assert.deepEqual((await d.store.allPlayers()).map((p) => p.name).sort(), ['Kay', 'Max']);
    assert.deepEqual((await d.store.allGames()).find((g) => g.id === 'g1').goals[0].tags, []);
  }

  // Löschen wird an alle weitergegeben
  await friends[2].sync.removeGame('g0');
  for (const d of devices) { await d.sync.syncNow(); assert.deepEqual((await d.store.allGames()).map((g) => g.id), ['g1']); }
});

test('Falsche Datenbank-Regeln melden einen verständlichen Fehler', async () => {
  const sync = new Sync(memStore(), { fetch: async () => ({ ok: false, status: 401 }), EventSource: null });
  await assert.rejects(sync.connect({ url: URL_, group: newGroupCode() }), /Regeln/);
  assert.equal(sync.enabled, false);
});
