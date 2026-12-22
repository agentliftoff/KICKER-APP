// Dashboard-Darstellung (reines DOM/SVG, keine externen Bibliotheken -> funktioniert offline).

import { SPECIAL_LABELS } from './config.js';
import { TEAM } from './series.js';
import { START_POINTS } from './ranking.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => `${Math.round(x * 100)}%`;
const f1 = (x) => (x == null ? '–' : x.toFixed(1));
const dateStr = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

export function renderStats(st, players) {
  const colorOf = (id) => `var(--p${(players.findIndex((p) => p.id === id) % 4) + 1})`;
  const nameOf = (id) => players.find((p) => p.id === id)?.name ?? '?';
  const P = st.players.filter((p) => p.games > 0);

  // KPIs
  const specialsTotal = Object.values(st.totals.specials).reduce((a, b) => a + b, 0);
  $('#kpis').innerHTML = [
    ['Spiele', st.totals.games], ['Tore', st.totals.goals],
    ['Ø Torschuss', st.totals.avgSpeed ? `${f1(st.totals.avgSpeed)} km/h` : '–'],
    ['Härtester Schuss', st.records.fastestGoal ? `${f1(st.records.fastestGoal.speedKmh)} km/h` : '–'],
    ['Sondertore', specialsTotal],
  ].map(([l, v]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');

  // Auszeichnungen
  $('#awards').innerHTML = st.awards.map((a) => `<div class="award"><div class="i">${a.icon}</div><div class="t">${a.title}</div>
    <div class="n">${esc(a.player.name)}</div><div class="v muted">${a.digits ? a.value.toFixed(a.digits) : a.value} ${a.unit}</div></div>`).join('');

  // Megastatistik über alle Spiele
  const T = st.totals, mins = (ms) => `${Math.round(ms / 60000)} min`;
  const hours = (ms) => (ms >= 3600000 ? `${(ms / 3600000).toFixed(1).replace('.', ',')} h` : mins(ms));
  const sideTotal = T.sideWins.A + T.sideWins.B || 1;
  $('#mega').innerHTML = [
    ['Spiele', T.games], ['Tore', T.goals], ['Ø Tore pro Spiel', f1(T.goalsPerGame)],
    ['Gesamte Spielzeit', hours(T.durationMs)], ['Ø Spieldauer', mins(T.avgDurationMs)], ['Spieltage', T.gameDays],
    ['Eigentore', T.ownGoals], ['Zu-Null-Spiele', T.shutouts],
    ['Häufigstes Ergebnis', T.commonResult ? `${T.commonResult.score} (${T.commonResult.n}×)` : '–'],
    [`Siege ${TEAM.A} / ${TEAM.B}`, `${pct(T.sideWins.A / sideTotal)} / ${pct(T.sideWins.B / sideTotal)}`],
    ['Erstes Spiel', T.first ? dateStr(T.first) : '–'], ['Letztes Spiel', T.last ? dateStr(T.last) : '–'],
  ].map(([l, v]) => `<div class="mega-item"><div class="l muted small">${l}</div><div class="v">${v}</div></div>`).join('');

  renderRounds(st, nameOf, colorOf);

  // Torjägerliste (mit nächstem Meilenstein 100/200/300 …)
  $('#tbl-scorers').innerHTML = `<thead><tr><th>#</th><th>Spieler</th><th>Tore</th><th>Tore/Spiel</th><th>Vorlagen</th><th>Eigentore</th><th>Nächster Meilenstein</th></tr></thead><tbody>${
    st.scorers.map((p, i) => `<tr><td>${['🥇', '🥈', '🥉'][i] ?? i + 1}</td><td><span class="swatch" style="background:${colorOf(p.id)}"></span> ${esc(p.name)}</td><td><b>${p.goals}</b></td><td>${f1(p.goalsPerGame)}</td><td>${p.assists}</td><td>${p.ownGoals}</td><td>noch ${p.nextMilestone - p.goals} bis ${p.nextMilestone}</td></tr>`).join('')}</tbody>`;

  // Spielerprofile
  const rel = (r, txt) => (r ? `${esc(nameOf(r.id))} <span class="muted">(${txt} ${pct(r.winRate)}, ${r.games} Spiele)</span>` : '<span class="muted">noch zu wenig Spiele</span>');
  const posRate = (x) => (x.games ? `${pct(x.wins / x.games)} Siege in ${x.games} Spielen` : '–');
  $('#profiles').innerHTML = P.map((p) => `<div class="profile"><h3><span class="swatch" style="background:${colorOf(p.id)}"></span> ${esc(p.name)} <span class="muted small">${p.points} Punkte</span></h3>
    <div class="form">${p.form.map((r) => `<span class="${r === 'S' ? 'w' : 'l'}">${r}</span>`).join('')}<span class="muted small">letzte Spiele (rechts = neuestes)</span></div>
    <ul class="small">
      <li>${p.games} Spiele · ${p.wins} Siege (${pct(p.winRate)}) · ${p.goals} Tore · ${p.assists} Vorlagen</li>
      <li>In der Abwehr: ${posRate(p.pos.D)} · im Sturm: ${posRate(p.pos.O)}${p.pos.S.games ? ` · allein: ${posRate(p.pos.S)}` : ''}</li>
      <li>🤝 Bester Partner: ${rel(p.bestMate, 'Siege zusammen:')}</li>
      <li>😈 Angstgegner: ${rel(p.nemesis, 'Siege im Duell:')}</li>
      <li>🍬 Lieblingsgegner: ${rel(p.favouriteVictim, 'Siege im Duell:')}</li>
      <li>🚀 Härtester Schuss: ${p.maxShot ? `${f1(p.maxShot)} km/h` : '–'} · längste Siegesserie: ${p.bestStreak}</li>
      <li>⏱️ Spielzeit: ${hours(p.playMs)}${p.detailGames ? ` · 👟 ${p.touches} Ballkontakte · 🧲 ${p.steals} Ballgewinne · 🧤 ${p.saves} Torwart-Paraden` : ''}</li>
    </ul></div>`).join('');

  // Rangliste
  const streak = (s) => (s > 0 ? `${s}× S` : s < 0 ? `${-s}× N` : '–');
  $('#tbl-players').innerHTML = `<thead><tr><th>Spieler</th><th>Punkte</th><th>Spiele</th><th>Siege</th><th>Tore</th><th>Tore/Spiel</th><th>Ø Abstand bei Siegen</th><th>Vorlagen</th><th>Eigentore</th><th>Gegentore</th><th>Gegentore/Abwehrspiel</th><th>Ø Schuss</th><th>Max Schuss</th><th>Serie</th><th>Zu-Null-Siege</th></tr></thead><tbody>${
    P.map((p) => `<tr><td><span class="swatch" style="background:${colorOf(p.id)}"></span> ${esc(p.name)}</td><td><b>${p.points}</b></td><td>${p.games}</td><td>${p.wins} (${pct(p.winRate)})</td><td>${p.goals}</td><td>${f1(p.goalsPerGame)}</td><td>${p.wins ? f1(p.avgMargin) : '–'}</td><td>${p.assists}</td><td>${p.ownGoals}</td><td>${p.conceded}</td><td>${f1(p.concededPerDefGame)}</td><td>${f1(p.avgShot)}</td><td>${f1(p.maxShot || null)}</td><td>${streak(p.streak)}</td><td>${p.shutoutWins}</td></tr>`).join('')}</tbody>`;

  // Tore pro Spieler: Balken (Tore + schraffierte Eigentore)
  const maxG = Math.max(1, ...P.map((p) => p.goals + p.ownGoals));
  $('#chart-goals').innerHTML = `<div class="legend"><span><span class="swatch" style="background:var(--muted)"></span>Tore (Farbe = Spieler)</span><span><span class="swatch" style="background:repeating-linear-gradient(135deg,var(--muted) 0 2px,transparent 2px 4px)"></span>Eigentore</span></div>
    <div class="bars">${[...P].sort((a, b) => b.goals - a.goals).map((p) => `<div class="bar-row" title="${esc(p.name)}: ${p.goals} Tore, ${p.ownGoals} Eigentore">
      <div>${esc(p.name)}</div><div class="track"><div class="seg" style="width:${(p.goals / maxG) * 100}%;background:${colorOf(p.id)}"></div>${p.ownGoals ? `<div class="seg own" style="width:${(p.ownGoals / maxG) * 100}%"></div>` : ''}</div>
      <div class="val">${p.goals}${p.ownGoals ? ` +${p.ownGoals}` : ''}</div></div>`).join('')}</div>`;

  // Sondertore-Matrix
  const keys = Object.keys(SPECIAL_LABELS);
  $('#tbl-specials').innerHTML = `<thead><tr><th>Spieler</th>${keys.map((k) => `<th title="${SPECIAL_LABELS[k].desc}">${SPECIAL_LABELS[k].icon} ${SPECIAL_LABELS[k].label}</th>`).join('')}</tr></thead><tbody>${
    P.map((p) => `<tr><td>${esc(p.name)}</td>${keys.map((k) => `<td>${p.specials[k] || '·'}</td>`).join('')}</tr>`).join('')}</tbody>`;
  $('#special-legend').innerHTML = keys.map((k) => `${SPECIAL_LABELS[k].icon} <b>${SPECIAL_LABELS[k].label}</b>: ${SPECIAL_LABELS[k].desc}`).join(' · ');

  // Tore nach Stange
  const rods = ['Sturm', 'Mittelfeld', 'Abwehr', 'Torwart'];
  $('#tbl-rods').innerHTML = `<thead><tr><th>Spieler</th>${rods.map((r) => `<th>${r}</th>`).join('')}</tr></thead><tbody>${
    P.map((p) => `<tr><td>${esc(p.name)}</td>${rods.map((r) => `<td>${p.rods[r] || '·'}</td>`).join('')}</tr>`).join('')}</tbody>`;

  // Duos
  $('#tbl-pairs').innerHTML = `<thead><tr><th>Duo</th><th>Spiele</th><th>Siege</th><th>Quote</th><th>Tore</th><th>Gegentore</th></tr></thead><tbody>${
    st.pairs.map((d) => `<tr><td>${esc(nameOf(d.ids[0]))} & ${esc(nameOf(d.ids[1]))}</td><td>${d.games}</td><td>${d.wins}</td><td>${pct(d.winRate)}</td><td>${d.goalsFor}</td><td>${d.goalsAgainst}</td></tr>`).join('')}</tbody>`;

  // Rekorde
  const r = st.records, rec = [];
  if (r.fastestGoal) rec.push(`🚀 Härtester Torschuss: <b>${f1(r.fastestGoal.speedKmh)} km/h</b> von ${esc(nameOf(r.fastestGoal.scorer))} (${dateStr(r.fastestGoal.at)})`);
  if (r.quickestGoal) rec.push(`⚡ Schnellstes Tor nach Anstoß: <b>${f1(r.quickestGoal.rallyMs / 1000)} s</b> von ${esc(nameOf(r.quickestGoal.scorer))} (${dateStr(r.quickestGoal.at)})`);
  if (r.mostGoalsInGame) rec.push(`🎯 Meiste Tore in einem Spiel: <b>${r.mostGoalsInGame.n}</b> von ${esc(nameOf(r.mostGoalsInGame.player))} (${dateStr(r.mostGoalsInGame.at)})`);
  if (r.biggestWin) rec.push(`💥 Höchster Sieg: <b>${r.biggestWin.score.A}:${r.biggestWin.score.B}</b> (${dateStr(r.biggestWin.at)})`);
  if (r.longestGame) rec.push(`⏱️ Längstes Spiel: <b>${Math.round(r.longestGame.durationMs / 60000)} min</b> (${dateStr(r.longestGame.at)})`);
  $('#records').innerHTML = rec.map((x) => `<li>${x}</li>`).join('');

  renderPointsChart($('#chart-points'), P, colorOf);
}

// Best-of-3-Runden: Überblick, Rangliste nach Rundensiegen, letzte Runden
function renderRounds(st, nameOf, colorOf) {
  const R = st.roundTotals, box = $('#rounds');
  if (!R.rounds && !R.open) { box.innerHTML = '<p class="muted small">Noch keine Best-of-3-Runde gespielt. Beim Spielstart „Best of 3“ wählen.</p>'; return; }
  const side = R.sideWins.A + R.sideWins.B || 1;
  const mega = [
    ['Runden', R.rounds], ['Glatt 2:0', R.sweeps], ['Entscheidungsspiel 2:1', R.deciders],
    [`Rundensiege ${TEAM.A} / ${TEAM.B}`, `${pct(R.sideWins.A / side)} / ${pct(R.sideWins.B / side)}`], ['Einzelspiele', R.singles],
  ].map(([l, v]) => `<div class="mega-item"><div class="l muted small">${l}</div><div class="v">${v}</div></div>`).join('');
  const P = st.players.filter((p) => p.rounds > 0).sort((a, b) => b.roundWins - a.roundWins || b.roundWinRate - a.roundWinRate);
  const tbl = P.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Spieler</th><th>Runden</th><th>Rundensiege</th><th>Quote</th></tr></thead><tbody>${
    P.map((p) => `<tr><td><span class="swatch" style="background:${colorOf(p.id)}"></span> ${esc(p.name)}</td><td>${p.rounds}</td><td><b>${p.roundWins}</b></td><td>${pct(p.roundWinRate)}</td></tr>`).join('')}</tbody></table></div>` : '';
  const team = (r, t) => `<span class="pill-${t}">${TEAM[t]}</span> ${[...new Set(r.teams[t])].map((id) => esc(nameOf(id))).join(' & ')}`;
  const recent = st.rounds.slice(0, 8).map((r) => `<li>${dateStr(r.startedAt)} · ${team(r, 'A')} <b>${r.wins.A}:${r.wins.B}</b> ${team(r, 'B')}
    <span class="muted">(${r.games.map((g) => `${g.score.A}:${g.score.B}`).join(', ')})${r.complete ? '' : ' · nicht beendet'}</span></li>`).join('');
  box.innerHTML = `<div class="mega">${mega}</div>${tbl}<h3 style="margin-top:12px">Letzte Runden</h3><ul class="records small">${recent}</ul>`;
}

function renderPointsChart(el, P, colorOf) {
  const series = P.filter((p) => p.pointsHistory.length).map((p) => ({ p, pts: [{ i: 0, points: START_POINTS }, ...p.pointsHistory.map((h, i) => ({ i: i + 1, points: h.points, t: h.t }))] }));
  if (!series.length) { el.innerHTML = ''; return; }
  const W = 640, H = 240, m = { l: 40, r: 70, t: 10, b: 24 };
  const maxI = Math.max(...series.map((s) => s.pts.length - 1), 1);
  const all = series.flatMap((s) => s.pts.map((x) => x.points));
  const lo = Math.floor((Math.min(...all) - 10) / 50) * 50, hi = Math.ceil((Math.max(...all) + 10) / 50) * 50;
  const X = (i) => m.l + (i / maxI) * (W - m.l - m.r), Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  let grid = '';
  const stepV = Math.max(50, Math.ceil((hi - lo) / 6 / 50) * 50);
  for (let v = lo; v <= hi; v += stepV) grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v}</text>`;
  grid += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--muted)">Spiele</text>`;
  // Direkte Beschriftung am Linienende, Überlappungen auseinanderschieben
  const ends = series.map((s) => ({ s, y: Y(s.pts[s.pts.length - 1].points) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  const lines = series.map((s) => `<polyline fill="none" stroke="${colorOf(s.p.id)}" stroke-width="2" stroke-linejoin="round" points="${s.pts.map((x) => `${X(x.i)},${Y(x.points)}`).join(' ')}"/>`).join('');
  const labels = ends.map((e) => `<text x="${W - m.r + 6}" y="${e.y + 4}" font-size="12" fill="var(--text)">${esc(e.s.p.name)} ${e.s.p.points}</text>`).join('');
  el.style.position = 'relative';
  el.innerHTML = `<div class="legend">${series.map((s) => `<span><span class="swatch" style="background:${colorOf(s.p.id)}"></span>${esc(s.p.name)}</span>`).join('')}</div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Punkteverlauf je Spieler">${grid}${lines}${labels}<line class="cross" y1="${m.t}" y2="${H - m.b}" stroke="var(--muted)" stroke-dasharray="3 3" visibility="hidden"/></svg><div class="tip hidden"></div>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.tip'), cross = el.querySelector('.cross');
  svg.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect(), x = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(maxI, Math.round(((x - m.l) / (W - m.l - m.r)) * maxI)));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
    const rows = series.map((s) => { const pt = s.pts[Math.min(i, s.pts.length - 1)]; return { s, pt }; }).sort((a, b) => b.pt.points - a.pt.points);
    tip.innerHTML = `<b>Nach Spiel ${i}</b><br>${rows.map(({ s, pt }) => `<span class="swatch" style="background:${colorOf(s.p.id)}"></span> ${esc(s.p.name)}: ${pt.points}`).join('<br>')}`;
    tip.classList.remove('hidden');
    const px = (X(i) / W) * r.width;
    tip.style.left = `${Math.min(px + 12, r.width - 150)}px`; tip.style.top = '30px';
  });
  svg.addEventListener('pointerleave', () => { tip.classList.add('hidden'); cross.setAttribute('visibility', 'hidden'); });
}
