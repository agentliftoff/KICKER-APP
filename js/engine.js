// Spiel-Logik: bekommt pro Kamerabild die Ballposition in Tischkoordinaten (cm) oder null
// (Ball nicht sichtbar) und erkennt daraus Ballkontakte, Banden, Tore, Torschützen,
// Schussgeschwindigkeit und Sondertore. Reine Logik ohne DOM -> mit Node testbar.

import { DEFAULT_TABLE, ROD_LAYOUT, DEFAULT_DETECTION, DEFAULT_SPECIALS } from './config.js';

const MAX_PLAUSIBLE_SPEED = 2500; // cm/s (=90 km/h); schnellere "Sprünge" sind Erkennungsfehler
const otherTeam = (t) => (t === 'A' ? 'B' : 'A');
export const cmsToKmh = (v) => v * 0.036;

export class MatchEngine {
  /**
   * @param {object} o
   * @param {{A:{D:string,O:string},B:{D:string,O:string}}} o.lineup  Spieler-IDs je Team/Position
   * @param {(ev:object)=>void} [o.onEvent]  Callback für 'touch' | 'goal' | 'undo' | 'end'
   */
  constructor({ lineup, table = DEFAULT_TABLE, detection = DEFAULT_DETECTION, specials = DEFAULT_SPECIALS, onEvent = () => {} }) {
    this.lineup = lineup;
    this.table = { ...DEFAULT_TABLE, ...table };
    this.det = { ...DEFAULT_DETECTION, ...detection };
    this.sp = { ...DEFAULT_SPECIALS, ...specials };
    this.onEvent = onEvent;
    this.score = { A: 0, B: 0 };
    this.goals = [];
    this.touches = [];       // Kontakte der aktuellen Ballwechsel-Phase
    this.points = [];        // letzte Ballpositionen {t,x,y}
    this.lostSince = null;
    this.lossHandled = false;
    this.cooldownUntil = -Infinity;
    this.rallyStart = null;
    this.startedAt = null;
    this.finished = false;
    this.seg = null;
    this.pending = null;
    this.playerStats = {};   // je Spieler: Ballkontakte, Ballgewinne, Paraden, härtester Schuss
    this.stats = { frames: 0, seenFrames: 0, touches: 0, maxSpeedKmh: 0 };
  }

  playerFor(team, pos) { return this.lineup?.[team]?.[pos] ?? null; }

  nearestRod(x) {
    let best = -1, bd = Infinity;
    this.table.rods.forEach((rx, i) => { const d = Math.abs(rx - x); if (d < bd) { bd = d; best = i; } });
    return { index: best, dist: bd };
  }

  /** Ein Kamerabild verarbeiten. t in ms, p = {x,y} in cm oder null. */
  observe(t, p) {
    if (this.finished) return;
    if (this.startedAt === null) this.startedAt = t;
    this.stats.frames++;
    if (!p) return this._lost(t);

    const prev = this.points[this.points.length - 1];
    if (prev && t - prev.t < 200) {
      const v = Math.hypot(p.x - prev.x, p.y - prev.y) / ((t - prev.t) / 1000);
      if (v > MAX_PLAUSIBLE_SPEED) return; // Ausreißer verwerfen
    }
    this.stats.seenFrames++;

    if (this.lostSince !== null) {
      // Ball taucht wieder auf
      this.lostSince = null;
      this.lossHandled = false;
      if (this.rallyStart === null && t >= this.cooldownUntil) this.rallyStart = t;
      if (prev && t - prev.t > 200) { this.points = []; this.seg = null; this.pending = null; } // Lücke: keine Geschwindigkeit über die Lücke
    }
    if (this.rallyStart === null && t >= this.cooldownUntil) this.rallyStart = t;

    this.points.push({ t, x: p.x, y: p.y });
    while (this.points.length && t - this.points[0].t > 4000) this.points.shift();
    this._detectContact();
  }

  _vel(a, b) {
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > 0.2) return null;
    return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
  }

  // Kontakt-Erkennung: Der Ball fliegt zwischen zwei Kontakten (fast) geradeaus. Weicht ein
  // neuer Schritt deutlich von der bisherigen Richtung/Geschwindigkeit ab und bestätigt der
  // nächste Schritt das, war es ein Kontakt. Der Kontaktpunkt ist der Schnittpunkt der alten
  // und der neuen Flugbahn (genauer als das nächste Kamerabild, wenn der Ball schnell ist).
  _detectContact() {
    const p = this.points[this.points.length - 1];
    const seg = this.seg;
    if (!seg || (seg.length && p.t - seg[seg.length - 1].t > 200)) { this.seg = [p]; this.pending = null; return; }
    if (seg.length < 2) { seg.push(p); return; }
    const a = seg[seg.length - 1];
    const ref = seg[Math.max(0, seg.length - 4)];
    const dirOld = this._vel(ref, a) || { vx: 0, vy: 0 };

    if (this.pending) {
      const b = this.pending.p;
      const dirNew = this._vel(b, p);
      if (dirNew && this._deviates(dirOld, dirNew)) {
        this._contact(a, b, dirOld, dirNew);
        this.seg = [b, p];
        this.pending = null;
        return;
      }
      seg.push(b); this.pending = null; // war nur Rauschen
      if (seg.length > 12) seg.shift();
      return this._detectContact();
    }
    const step = this._vel(a, p);
    if (step) {
      const kmh = cmsToKmh(Math.hypot(step.vx, step.vy));
      if (kmh > this.stats.maxSpeedKmh) this.stats.maxSpeedKmh = kmh;
    }
    if (step && this._deviates(dirOld, step)) { this.pending = { p }; return; }
    seg.push(p);
    if (seg.length > 12) seg.shift();
  }

  _deviates(d1, d2) {
    const s1 = Math.hypot(d1.vx, d1.vy), s2 = Math.hypot(d2.vx, d2.vy);
    if (s2 < this.det.kickMinSpeed) return false;
    if (s2 >= this.det.kickSpeedGain * s1 + 20) return true;
    if (s1 < 5) return false;
    const cos = (d1.vx * d2.vx + d1.vy * d2.vy) / (s1 * s2);
    return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI >= this.det.kickAngle;
  }

  _contact(a, b, d1, d2) {
    // Schnittpunkt a + s*d1 = b + u*d2 (s,u in Sekunden), s begrenzt auf [0, dt]
    const dt = (b.t - a.t) / 1000;
    let s = 0;
    const den = d1.vx * -d2.vy - d1.vy * -d2.vx;
    if (Math.hypot(d1.vx, d1.vy) >= 5 && Math.abs(den) > 1e-6) {
      const rx = b.x - a.x, ry = b.y - a.y;
      s = (rx * -d2.vy - ry * -d2.vx) / den;
    }
    s = Math.max(0, Math.min(dt, s));
    const c = { t: a.t + s * 1000, x: a.x + d1.vx * s, y: a.y + d1.vy * s };
    const kmh = cmsToKmh(Math.hypot(d2.vx, d2.vy));

    const last = this.touches[this.touches.length - 1];
    if (last && c.t - last.t < 60) return;

    const W = this.table.width, L = this.table.length, m = this.det.wallMargin;
    const sideWall = (c.y < m || c.y > W - m) && Math.sign(d1.vy) !== Math.sign(d2.vy) && Math.abs(d1.vy) > 5;
    const endWall = (c.x < m || c.x > L - m) && Math.sign(d1.vx) !== Math.sign(d2.vx) && Math.abs(d1.vx) > 5;
    let touch;
    if (sideWall || endWall) {
      touch = { t: c.t, x: c.x, y: c.y, kind: 'wall', speedKmh: kmh };
    } else {
      const rod = this.nearestRod(c.x);
      if (rod.dist > this.det.rodReach) return;
      const info = ROD_LAYOUT[rod.index];
      touch = {
        t: c.t, x: c.x, y: c.y, kind: 'kick', rodIndex: rod.index, rod: info.rod,
        team: info.team, player: this.playerFor(info.team, info.pos), speedKmh: kmh,
      };
    }
    if (touch.kind === 'kick') this._countPlayer(touch);
    this.touches.push(touch);
    if (this.touches.length > 60) this.touches.shift();
    this.stats.touches++;
    this.onEvent({ type: 'touch', touch });
  }

  /** Spieler-Zähler für einen Ballkontakt; muss vor dem Eintragen in this.touches laufen. */
  _countPlayer(touch) {
    if (!touch.player) return;
    const s = (this.playerStats[touch.player] ??= { touches: 0, steals: 0, saves: 0, topKickKmh: 0 });
    s.touches++;
    s.topKickKmh = Math.max(s.topKickKmh, Math.round(touch.speedKmh * 10) / 10);
    const prev = this.touches.findLast((x) => x.kind === 'kick');
    if (prev && prev.team !== touch.team) {
      s.steals++;                                 // Ball vom Gegner übernommen
      if (touch.rod === 'Torwart') s.saves++;     // … und zwar mit dem Torwart
    }
  }

  _mouthOk(y, side) {
    // Tormitte: automatisch erkannt (table.goalCenter) oder Mitte der Stirnseite
    const c = this.table.goalCenter?.[side] ?? this.table.width / 2;
    return Math.abs(y - c) <= this.table.goalWidth / 2 + this.det.goalMouthMargin;
  }

  _lost(t) {
    if (this.lostSince === null) {
      this.lostSince = t; this.lossHandled = false;
      // Abpraller direkt vor dem Verschwinden (z.B. abgefälscht ins Tor): Kontakt trotzdem werten
      if (this.pending && this.seg?.length >= 2) {
        const a = this.seg[this.seg.length - 1], b = this.pending.p;
        const ref = this.seg[Math.max(0, this.seg.length - 4)];
        const d1 = this._vel(ref, a), d2 = this._vel(a, b);
        if (d1 && d2) this._contact(a, b, d1, d2);
        this.pending = null;
      }
    }
    if (this.lossHandled || t - this.lostSince < this.det.goalLostMs) return;
    this.lossHandled = true;
    if (t < this.cooldownUntil) return;
    const n = this.points.length;
    if (n === 0) return;
    const last = this.points[n - 1];
    const v = n >= 2 ? this._vel(this.points[n - 2], last) : null;
    const L = this.table.length, Z = this.det.goalZone;

    // Welches Tor? A liegt bei x=0, B bei x=L.
    const towards = (side) => v && (side === 'A' ? v.vx < -5 : v.vx > 5);
    let side = null;
    for (const s of ['A', 'B']) {
      const gx = s === 'A' ? 0 : L;
      const dist = Math.abs(last.x - gx);
      if (!towards(s) && dist > 3) continue;
      // Position, an der der Ball die Torlinie kreuzt (Extrapolation bei schnellen Schüssen)
      const yAtLine = v && Math.abs(v.vx) > 1 ? last.y + v.vy * ((gx - last.x) / v.vx) : last.y;
      const inZone = dist <= Z && (this._mouthOk(last.y, s) || this._mouthOk(yAtLine, s));
      const speed = v ? Math.abs(v.vx) : 0;
      const fastShot = dist <= L / 3 && speed > 150 && dist / speed < this.det.goalLostMs / 1000 && this._mouthOk(yAtLine, s);
      if (inZone || fastShot) {
        side = s;
        // Flog der Ball eigentlich NICHT aufs Tor zu, muss ihn direkt vor dem Verschwinden
        // noch eine Figur abgelenkt haben (Kontakt war zu schnell für die Kamera).
        const rod = this.nearestRod(last.x);
        const lastKick = [...this.touches].reverse().find((x) => x.kind === 'kick');
        if (!this._mouthOk(yAtLine, s) && rod.dist <= this.det.rodReach + 2 && (!lastKick || last.t - lastKick.t > 50)) {
          const info = ROD_LAYOUT[rod.index];
          this.touches.push({ t: last.t, x: last.x, y: last.y, kind: 'kick', rodIndex: rod.index, rod: info.rod,
            team: info.team, player: this.playerFor(info.team, info.pos), speedKmh: null, inferred: true });
        }
        break;
      }
    }
    if (!side) return;
    this._registerGoal(t, otherTeam(side), 'camera');
  }

  _registerGoal(t, scoringTeam, source) {
    const conceding = otherTeam(scoringTeam);
    const kicks = this.touches.filter((x) => x.kind === 'kick');
    const lastKick = kicks[kicks.length - 1] || null;
    const ownGoal = !!lastKick && lastKick.team === conceding;

    // Schussgeschwindigkeit: schnellstes Segment seit dem letzten Kontakt
    let maxV = 0;
    const from = lastKick ? lastKick.t : t - 800;
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1], b = this.points[i];
      if (a.t < from) continue; // Segment mit dem Kontakt selbst ist verfälscht
      const v = this._vel(a, b);
      if (v) maxV = Math.max(maxV, Math.hypot(v.vx, v.vy));
    }
    const speedKmh = source === 'camera' ? Math.round(cmsToKmh(maxV) * 10) / 10 : null;

    let assist = null;
    if (lastKick && !ownGoal) {
      const prevKick = [...kicks].reverse().find((k) => k !== lastKick && lastKick.t - k.t < 3000);
      if (prevKick && prevKick.team === lastKick.team && prevKick.player !== lastKick.player) assist = prevKick.player;
    }

    const rallyMs = this.rallyStart !== null ? t - this.rallyStart - this.det.goalLostMs : null;
    const tags = [];
    if (source === 'camera') {
      if (ownGoal) tags.push('eigentor');
      if (lastKick && !ownGoal && lastKick.rod === 'Torwart') tags.push('torwart');
      if (speedKmh !== null && speedKmh >= this.sp.hammerKmh) tags.push('hammer');
      if (speedKmh !== null && speedKmh > 0 && speedKmh < this.sp.snailKmh) tags.push('schnecke');
      if (lastKick && this.touches.some((x) => x.kind === 'wall' && x.t > lastKick.t)) tags.push('bande');
      if (rallyMs !== null && rallyMs >= 0 && rallyMs <= this.sp.blitzSec * 1000) tags.push('blitz');
      const windowStart = t - this.det.goalLostMs - this.sp.gurkeWindowMs;
      const recent = this.touches.filter((x) => x.t >= windowStart);
      const teams = new Set(recent.filter((x) => x.kind === 'kick').map((x) => x.team));
      // Gurkentor: Pingpong im Strafraum – viele Kontakte beider Teams plus Bande/Abpraller
      if (recent.length >= this.sp.gurkeMinTouches && teams.size === 2 && recent.some((x) => x.kind === 'wall')) tags.push('gurke');
      if (lastKick && !ownGoal) {
        const prevKick = kicks[kicks.length - 2];
        if (prevKick && prevKick.team === lastKick.team && prevKick.rodIndex !== lastKick.rodIndex
            && lastKick.t - prevKick.t <= this.sp.directMs) tags.push('direkt');
      }
    }

    const goal = {
      t: t - (this.startedAt ?? t), scoringTeam, concedingTeam: conceding,
      scorer: lastKick ? lastKick.player : null,
      scorerRod: lastKick ? lastKick.rod : null,
      ownGoal, assist,
      conceder: this.playerFor(conceding, 'D'),
      speedKmh, rallyMs, tags, source,
    };
    this.goals.push(goal);
    this.score[scoringTeam]++;
    this.cooldownUntil = t + this.det.goalCooldownMs;
    this.rallyStart = null;
    this.touches = [];
    this.points = [];
    this.seg = null; this.pending = null;
    this.onEvent({ type: 'goal', goal, score: { ...this.score } });
    if (this.score[scoringTeam] >= this.det.targetScore) {
      this.finished = true;
      this.onEvent({ type: 'end', winner: scoringTeam, score: { ...this.score } });
    }
    return goal;
  }

  /** Korrektur: letztes Tor zurücknehmen (falls die Kamera sich geirrt hat). */
  undoLastGoal() {
    const g = this.goals.pop();
    if (!g) return null;
    this.score[g.scoringTeam]--;
    this.finished = false;
    this.onEvent({ type: 'undo', goal: g, score: { ...this.score } });
    return g;
  }

  /** Notfall-Knopf, falls die Kamera ein Tor verpasst hat. */
  manualGoal(t, scoringTeam) { return this._registerGoal(t, scoringTeam, 'manual'); }

  /** Ergebnis als speicherbarer Datensatz. */
  toRecord(extra = {}) {
    return {
      lineup: this.lineup, score: { ...this.score }, goals: this.goals,
      winner: this.score.A === this.score.B ? null : this.score.A > this.score.B ? 'A' : 'B',
      durationMs: this.goals.length ? this.goals[this.goals.length - 1].t : 0,
      maxSpeedKmh: Math.round(this.stats.maxSpeedKmh * 10) / 10,
      touches: this.stats.touches,
      playerStats: this.playerStats,
      ballVisibility: this.stats.frames ? this.stats.seenFrames / this.stats.frames : 0,
      ...extra,
    };
  }
}
