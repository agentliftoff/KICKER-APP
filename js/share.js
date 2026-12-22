// Oberfläche für "Gemeinsam spielen" (Gruppe erstellen/beitreten, Einladungslink teilen)
// und "App installieren" (Android-Installationsknopf, iPhone-Anleitung).

import { newGroupCode, makeInviteLink, parseInvite, normalizeUrl } from './sync.js';
import { SYNC_DB_URL } from './config.js';
import { isPristine } from './players.js';

const $ = (s) => document.querySelector(s);
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const STATE_TEXT = {
  off: 'Nicht verbunden – Daten liegen nur auf diesem Gerät.',
  connecting: 'Verbinde …',
  ok: '✓ Verbunden. Alle Spiele und Spieler werden mit der Gruppe geteilt.',
  offline: 'Offline. Neue Spiele werden gespeichert und hochgeladen, sobald wieder Internet da ist.',
  error: 'Problem beim Abgleich',
};

export function setupShare({ sync, toast, reload }) {
  // ---------- Gemeinsam spielen ----------
  const render = (st = { state: sync.state, pending: 0 }) => {
    const on = sync.enabled;
    $('#sync-off').classList.toggle('hidden', on);
    $('#sync-on').classList.toggle('hidden', !on);
    let txt = STATE_TEXT[st.state] ?? '';
    if (st.state === 'error' && st.error) txt += `: ${st.error}`;
    if (st.pending) txt += ` (${st.pending} Änderung${st.pending === 1 ? '' : 'en'} warten aufs Hochladen)`;
    $('#sync-state').textContent = txt;
    if (on) $('#sync-link').value = makeInviteLink(sync.cfg, location.href);
  };
  const prevStatus = sync.onStatus;
  sync.onStatus = (st) => { prevStatus(st); render(st); };
  render();
  if (SYNC_DB_URL) $('#sync-url').value = SYNC_DB_URL;

  async function join(cfg, { create = false } = {}) {
    const games = await sync.store.allGames(), players = await sync.store.allPlayers();
    let mode = 'upload';
    if (!create && isPristine(players, games)) {
      // Nur die automatischen Standardspieler: Es gelten die Spieler der Gruppe (fehlen dort welche, werden sie danach ergänzt)
      mode = 'replace';
    } else if (!create) {
      mode = confirm('Auf diesem Gerät sind schon Spieler/Spiele gespeichert.\n\nOK = in die Gruppe übernehmen\nAbbrechen = verwerfen und nur die Daten der Gruppe nutzen') ? 'upload' : 'replace';
    }
    try {
      toast('Verbinde mit der Gruppe …');
      await sync.connect(cfg, { mode });
      if (mode === 'replace') await sync.store.setSetting('defaultPlayersDone', false);
      await reload();
      toast('✓ Gruppe verbunden – ihr seht jetzt alle dieselben Statistiken', 4000);
    } catch (err) { toast('Verbinden fehlgeschlagen: ' + err.message, 6000); }
    render();
  }

  $('#btn-sync-join').onclick = () => {
    const cfg = parseInvite($('#sync-invite').value);
    if (!cfg) return toast('Das ist kein gültiger Einladungslink');
    join(cfg);
  };
  $('#btn-sync-paste').onclick = async () => {
    try { $('#sync-invite').value = await navigator.clipboard.readText(); $('#btn-sync-join').click(); } catch { toast('Bitte den Link per langem Tippen einfügen'); }
  };
  $('#btn-sync-create').onclick = () => {
    let url;
    try { url = normalizeUrl($('#sync-url').value); } catch { url = ''; }
    if (!/firebasedatabase\.app|firebaseio\.com/.test(url)) return toast('Bitte die Adresse der Firebase-Datenbank eintragen (endet auf firebasedatabase.app)', 5000);
    join({ url, group: newGroupCode() }, { create: true });
  };
  $('#btn-sync-share').onclick = async () => {
    const url = $('#sync-link').value;
    const text = 'Unsere Kicker-Stats: Link öffnen, App installieren (Teilen → „Zum Home-Bildschirm“ bzw. „App installieren“) und dann unter ⚙️ Mehr den Link einfügen.';
    if (navigator.share) { try { await navigator.share({ title: 'Kicker-Stats', text, url }); return; } catch { /* abgebrochen */ } }
    try { await navigator.clipboard.writeText(url); toast('Link kopiert – jetzt z. B. in WhatsApp einfügen'); } catch { $('#sync-link').select(); }
  };
  $('#btn-sync-copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('#sync-link').value); toast('Link kopiert'); } catch { $('#sync-link').select(); }
  };
  $('#btn-sync-now').onclick = () => sync.syncNow().then(() => toast(sync.error ? 'Abgleich fehlgeschlagen: ' + sync.error : 'Abgeglichen ✓'));
  $('#btn-sync-leave').onclick = () => {
    if (!confirm('Gruppe auf diesem Gerät verlassen? Die Daten bleiben für die anderen erhalten, und hier bleibt der aktuelle Stand gespeichert.')) return;
    sync.disconnect(); render(); toast('Gruppe verlassen');
  };

  // Einladungslink direkt geöffnet (…#join=…)
  const invite = parseInvite(location.hash);
  if (invite) {
    const startJoin = () => {
      if (sync.enabled && sync.cfg.group === invite.group) return;
      if (confirm('Der Kicker-Gruppe beitreten? Danach siehst du alle gemeinsamen Spiele und Statistiken.')) join(invite);
    };
    // Auf dem iPhone ist die Startbildschirm-App vom Safari-Speicher getrennt -> Link im Feld bereithalten
    $('#sync-invite').value = location.href;
    setTimeout(startJoin, 600);
    if (isIOS() && !isStandalone()) setTimeout(() => toast('Tipp: Erst über Teilen → „Zum Home-Bildschirm“ installieren und den Link dann in der installierten App unter ⚙️ Mehr einfügen.', 8000), 4000);
  }

  // ---------- App installieren ----------
  let deferred = null;
  const renderInstall = () => {
    const box = $('#install-help');
    if (isStandalone()) { box.innerHTML = '✓ Die App ist installiert und läuft vom Startbildschirm.'; $('#btn-install').classList.add('hidden'); return; }
    if (deferred) { $('#btn-install').classList.remove('hidden'); box.textContent = 'Tippe auf „App installieren“, dann liegt Kicker-Stats wie eine normale App auf dem Startbildschirm.'; return; }
    $('#btn-install').classList.add('hidden');
    box.innerHTML = isIOS()
      ? '<b>iPhone/iPad:</b> In <b>Safari</b> öffnen, unten auf <b>Teilen</b> (Quadrat mit Pfeil) tippen, dann <b>„Zum Home-Bildschirm“</b> → <b>Hinzufügen</b>.'
      : '<b>Android:</b> In <b>Chrome</b> oben rechts auf <b>⋮</b> tippen, dann <b>„App installieren“</b> bzw. <b>„Zum Startbildschirm hinzufügen“</b>.';
  };
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; renderInstall(); });
  addEventListener('appinstalled', () => { deferred = null; renderInstall(); });
  $('#btn-install').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; renderInstall(); };
  renderInstall();

  addEventListener('online', () => sync.syncNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync.syncNow(); });
}
