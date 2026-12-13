// Gemeinsame Daten für alle Spieler: Abgleich mit einer Firebase Realtime Database (kostenloser Spark-Tarif).
//
// Prinzip:
// - Die lokale Datenbank (IndexedDB) bleibt die Hauptquelle. Die App funktioniert dadurch auch offline.
// - Jede Änderung (Spieler/Spiel speichern oder löschen) landet zusätzlich in einem Ausgang ("Outbox")
//   und wird hochgeladen, sobald Internet da ist.
// - Änderungen der anderen kommen per Live-Verbindung (Server-Sent Events) sofort an.
// - Daten liegen unter  <Datenbank-URL>/groups/<Gruppencode>/{players,games}/<id>
//   als { u: Zeitstempel, d: 1 wenn gelöscht, j: JSON-Text }. Der JSON-Text umgeht,
//   dass Firebase leere Listen verwirft und Listen in Objekte umwandelt.
// - Kein SDK, keine Bibliothek: nur fetch + EventSource -> läuft auf Android und iPhone ohne Build-Schritt.

const KINDS = ['players', 'games'];
const OUTBOX = 'syncOutbox';
const CONFIG = 'syncConfig';
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Zufälliger, nicht erratbarer Gruppencode (24 Zeichen, ~118 Bit). */
export function newGroupCode(rand = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  return Array.from(rand(24), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

/** Datenbank-URL säubern: https erzwingen, Schrägstrich am Ende weg. */
export function normalizeUrl(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  u = u.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  const parsed = new URL(u);
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function validConfig(cfg) {
  return !!(cfg && typeof cfg.url === 'string' && /^https:\/\//.test(cfg.url) && typeof cfg.group === 'string' && /^[a-z0-9]{12,64}$/.test(cfg.group));
}

/** Einladungslink: enthält Datenbank-URL und Gruppencode im #-Teil (wird nie an einen Server geschickt). */
export function makeInviteLink(cfg, appUrl) {
  const base = String(appUrl).split('#')[0];
  const payload = btoa(JSON.stringify({ u: cfg.url, g: cfg.group })).replace(/=+$/, '');
  return `${base}#join=${payload}`;
}

/** Liest einen Einladungslink oder nur den #join=…-Teil. Gibt {url, group} oder null zurück. */
export function parseInvite(text) {
  const m = String(text || '').match(/join=([A-Za-z0-9+/_-]+)/);
  if (!m) return null;
  try {
    let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const o = JSON.parse(atob(b));
    const cfg = { url: normalizeUrl(o.u), group: String(o.g) };
    return validConfig(cfg) ? cfg : null;
  } catch { return null; }
}

const wrap = (rec, deleted = false) => (deleted ? { u: Date.now(), d: 1 } : { u: rec.updatedAt ?? Date.now(), j: JSON.stringify(rec) });

/**
 * store: { allPlayers, putPlayer, deletePlayer, allGames, putGame, deleteGame, getSetting, setSetting }
 * deps:  { fetch, EventSource, onChange(), onStatus({state, pending, error}) }
 */
export class Sync {
  constructor(store, deps = {}) {
    this.store = store;
    this.fetch = deps.fetch ?? globalThis.fetch?.bind(globalThis);
    this.EventSource = deps.EventSource ?? globalThis.EventSource;
    this.onChange = deps.onChange ?? (() => {});
    this.onStatus = deps.onStatus ?? (() => {});
    this.cfg = null;
    this.es = null;
    this.state = 'off';
    this.error = null;
    this._busy = null;
    this._pullTimer = null;
  }

  get enabled() { return validConfig(this.cfg); }
  groupUrl(path = '') { return `${this.cfg.url}/groups/${this.cfg.group}${path}.json`; }

  async init() {
    const cfg = await this.store.getSetting(CONFIG);
    this.cfg = validConfig(cfg) ? cfg : null;
    await this._status(this.cfg ? 'connecting' : 'off');
    if (this.cfg) { this._listen(); this.syncNow(); }
  }

  /**
   * Gruppe verbinden. mode: 'upload' = lokale Daten in die Gruppe übernehmen,
   * 'replace' = lokale Daten verwerfen und nur die Gruppendaten nehmen.
   */
  async connect(cfg, { mode = 'upload' } = {}) {
    cfg = { url: normalizeUrl(cfg.url), group: String(cfg.group).trim().toLowerCase() };
    if (!validConfig(cfg)) throw new Error('Datenbank-Adresse oder Gruppencode ungültig');
    // Erreichbarkeit prüfen, bevor etwas gespeichert wird
    const r = await this.fetch(`${cfg.url}/groups/${cfg.group}/players.json?shallow=true`);
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Zugriff verweigert – sind die Datenbank-Regeln eingetragen?' : `Datenbank nicht erreichbar (${r.status})`);
    this.disconnect(false);
    if (mode === 'replace') {
      await this.store.setSetting(OUTBOX, {});
      for (const p of await this.store.allPlayers()) await this.store.deletePlayer(p.id);
      for (const g of await this.store.allGames()) await this.store.deleteGame(g.id);
    } else {
      const out = (await this.store.getSetting(OUTBOX)) ?? {};
      for (const p of await this.store.allPlayers()) out[`players/${p.id}`] = wrap(p);
      for (const g of await this.store.allGames()) out[`games/${g.id}`] = wrap(g);
      await this.store.setSetting(OUTBOX, out);
    }
    this.cfg = cfg;
    await this.store.setSetting(CONFIG, cfg);
    this._listen();
    await this.syncNow();
  }

  disconnect(clearConfig = true) {
    this.es?.close(); this.es = null;
    clearTimeout(this._pullTimer);
    if (clearConfig) { this.cfg = null; this.store.setSetting(CONFIG, null); this._status('off'); }
  }

  // ---- Schreiben (lokal sofort, Gruppe sobald online) ----
  async savePlayer(p) { p.updatedAt = Date.now(); await this.store.putPlayer(p); await this._queue(`players/${p.id}`, wrap(p)); }
  async removePlayer(id) { await this.store.deletePlayer(id); await this._queue(`players/${id}`, wrap(null, true)); }
  async saveGame(g) { g.updatedAt = Date.now(); await this.store.putGame(g); await this._queue(`games/${g.id}`, wrap(g)); }
  async removeGame(id) { await this.store.deleteGame(id); await this._queue(`games/${id}`, wrap(null, true)); }

  async _queue(key, val) {
    if (!this.enabled) return;
    const out = (await this.store.getSetting(OUTBOX)) ?? {};
    out[key] = val;
    await this.store.setSetting(OUTBOX, out);
    this.syncNow();
  }

  /** Ausgang hochladen, dann Gruppendaten holen. Mehrfachaufrufe werden zusammengefasst. */
  syncNow() {
    if (!this.enabled) return Promise.resolve();
    if (this._busy) { this._again = true; return this._busy; }
    this._busy = (async () => {
      try {
        do {
          this._again = false;
          await this._push();
          await this._pull();
        } while (this._again);
        this.error = null;
        await this._status(this.es && this.es.readyState === 2 ? 'offline' : 'ok');
      } catch (err) {
        this.error = err.message;
        await this._status(globalThis.navigator?.onLine === false ? 'offline' : 'error');
      } finally { this._busy = null; }
    })();
    return this._busy;
  }

  async _push() {
    const out = (await this.store.getSetting(OUTBOX)) ?? {};
    const keys = Object.keys(out);
    if (!keys.length) return;
    // Mehrpfad-Update: ein einziger Request für alle ausstehenden Änderungen
    const r = await this.fetch(this.groupUrl(), { method: 'PATCH', body: JSON.stringify(out), headers: { 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error(`Hochladen fehlgeschlagen (${r.status})`);
    // Nur entfernen, was hochgeladen wurde (inzwischen neu Hinzugekommenes bleibt drin)
    const now = (await this.store.getSetting(OUTBOX)) ?? {};
    for (const k of keys) if (now[k] && now[k].u === out[k].u && now[k].j === out[k].j) delete now[k];
    await this.store.setSetting(OUTBOX, now);
  }

  async _pull() {
    const r = await this.fetch(this.groupUrl());
    if (!r.ok) throw new Error(`Laden fehlgeschlagen (${r.status})`);
    await this.applyRemote(await r.json());
  }

  /** Gruppendaten in die lokale Datenbank übernehmen. Lokal noch nicht Hochgeladenes hat Vorrang. */
  async applyRemote(data) {
    const out = (await this.store.getSetting(OUTBOX)) ?? {};
    let changed = false;
    for (const kind of KINDS) {
      const remote = data?.[kind] ?? {};
      const local = new Map((kind === 'players' ? await this.store.allPlayers() : await this.store.allGames()).map((x) => [x.id, x]));
      const put = kind === 'players' ? (x) => this.store.putPlayer(x) : (x) => this.store.putGame(x);
      const del = kind === 'players' ? (id) => this.store.deletePlayer(id) : (id) => this.store.deleteGame(id);
      for (const [id, rec] of Object.entries(remote)) {
        if (out[`${kind}/${id}`] || !rec) continue;
        if (rec.d) { if (local.has(id)) { await del(id); changed = true; } continue; }
        let obj; try { obj = JSON.parse(rec.j); } catch { continue; }
        if (!obj || obj.id !== id) continue;
        if (JSON.stringify(local.get(id)) !== rec.j) { await put(obj); changed = true; }
      }
    }
    if (changed) this.onChange();
    return changed;
  }

  // ---- Live-Verbindung: bei jeder Änderung der anderen neu laden ----
  _listen() {
    if (!this.EventSource || !this.enabled) return;
    this.es?.close();
    const es = new this.EventSource(this.groupUrl());
    const schedule = () => { clearTimeout(this._pullTimer); this._pullTimer = setTimeout(() => this.syncNow(), 400); };
    es.addEventListener('put', schedule);
    es.addEventListener('patch', schedule);
    es.addEventListener('cancel', () => { this.error = 'Zugriff verweigert'; this._status('error'); });
    es.onopen = () => this._status('ok');
    es.onerror = () => { if (es.readyState === 2) this._status('offline'); };
    this.es = es;
  }

  async _status(state) {
    this.state = state;
    const pending = Object.keys((await this.store.getSetting(OUTBOX)) ?? {}).length;
    this.onStatus({ state, pending, error: this.error, cfg: this.cfg });
  }
}
