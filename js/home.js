// Startansicht: Spielerrangliste, letztes Spiel und Erklärung der Punkte.

import { TEAM } from './series.js';
import { teamPlayers, RESULT_WEIGHT, GOAL_POINTS, MARGIN_POINTS, START_POINTS, SOLO_HANDICAP } from './ranking.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const de1 = (x) => x.toFixed(1).replace('.', ',');

/** Kickerfigur auf der Stange, Trikot in der Spielerfarbe. */
const figure = (color) => `<svg class="figure" viewBox="0 0 64 92" aria-hidden="true" style="--c:${color}">
  <rect class="rod" x="0" y="37" width="64" height="7"/>
  <circle class="skin" cx="32" cy="13" r="11"/>
  <path class="shirt" d="M14 27h36l-4 33H18z"/><path class="shade" d="M32 27h18l-4 33H32z"/>
  <path class="shorts" d="M19 60h26l-3 14H22z"/><path class="boot" d="M23 74h18l3 16H20z"/>
  <rect class="clamp" x="22" y="35" width="20" height="11" rx="2"/></svg>`;

function moveBadge(r) {
  if (!r.move) return '';
  const up = r.move > 0, n = Math.abs(r.move);
  return `<span class="move ${up ? 'up' : 'down'}" title="Seit dem letzten Spielabend">${up ? '▲' : '▼'} ${n}<span class="sr"> ${n === 1 ? 'Platz' : 'Plätze'} ${up ? 'gewonnen' : 'verloren'}</span></span>`;
}

function row(r, color) {
  const played = r.games > 0;
  const form = r.form.map((f) => `<i class="${f === 'S' ? 'w' : 'l'}">${f}</i>`).join('');
  return `<li class="rank-card${r.rank === 1 ? ' first' : ''}${played ? '' : ' idle'}" style="--c:${color}">
    <div class="rank-no">${r.rank ?? '–'}</div>
    ${figure(color)}
    <div class="rank-main">
      <div class="rank-name">${esc(r.name)} ${moveBadge(r)}</div>
      ${played ? `<div class="form" title="Letzte Spiele, rechts das neueste">${form}</div>` : '<div class="muted small">Noch kein Spiel</div>'}
    </div>
    <div class="rank-points"><b>${r.points}</b><span>Punkte</span></div>
    ${played ? `<dl class="rank-stats">
      <div><dt>Siege</dt><dd>${r.wins}<small> / ${r.games}</small></dd></div>
      <div><dt>Tore</dt><dd>${r.goals}</dd></div>
      <div><dt>Ø Abstand bei Siegen</dt><dd>${r.wins ? de1(r.avgMargin) : '–'}</dd></div>
      <div><dt>Letzter Abend</dt><dd>${signed(r.eveningPoints)}</dd></div>
    </dl>` : ''}
  </li>`;
}

export function renderHome({ table, lastGame }, players) {
  const colorOf = (id) => `var(--p${(players.findIndex((p) => p.id === id) % 4) + 1})`;
  const nameOf = (id) => esc(players.find((p) => p.id === id)?.name ?? 'Unbekannt');
  $('#ranking').innerHTML = table.map((r) => row(r, colorOf(r.id))).join('')
    || '<li class="card">Noch keine Spieler. Leg sie unter „Spiel“ an.</li>';

  const box = $('#last-game');
  box.classList.toggle('hidden', !lastGame);
  if (lastGame) {
    const { game: g, points } = lastGame;
    const side = (t) => `<div class="lg-team"><span class="pill-${t}">${TEAM[t]}</span>${teamPlayers(g.lineup, t).map((id) => {
      const p = points[id];
      return `<div class="lg-player"><b>${nameOf(id)}</b><span class="lg-pts ${p.total < 0 ? 'neg' : 'pos'}">${signed(p.total)}</span>
        <span class="muted small">Ergebnis ${signed(p.result)}, Tore ${signed(p.goals)}${p.margin ? `, Abstand ${signed(p.margin)}` : ''}</span></div>`;
    }).join('')}</div>`;
    box.innerHTML = `<h2>Letztes Spiel</h2><div class="lg">${side('A')}<div class="lg-score">${g.score.A}:${g.score.B}</div>${side('B')}</div>`;
  }
  $('#points-help').innerHTML = `<p>Das Prinzip kommt von der FIFA-Weltrangliste. Jeder startet mit ${START_POINTS} Punkten, nach jedem Spiel kommen drei Teile dazu:</p>
    <ul>
      <li><b>Ergebnis:</b> Ein Sieg gegen gleich starke Gegner bringt ${RESULT_WEIGHT / 2} Punkte, eine Niederlage kostet ${RESULT_WEIGHT / 2}. Wer Stärkere schlägt, bekommt mehr (bis ${RESULT_WEIGHT}).</li>
      <li><b>Tore:</b> ${GOAL_POINTS} Punkt für jedes eigene Tor, auch bei einer Niederlage. Eigentore zählen nicht.</li>
      <li><b>Abstand:</b> Nur bei Siegen, ${MARGIN_POINTS} Punkt pro Tor Vorsprung. Ein 10:4 bringt also 6 Punkte.</li>
    </ul>
    <p>Wer allein gegen zwei spielt, wird mit ${SOLO_HANDICAP} Punkten Nachteil gerechnet: Ein Sieg bringt mehr, eine Niederlage kostet weniger.</p>`;
}
