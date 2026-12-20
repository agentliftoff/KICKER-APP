import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoCalibrate, swapSides, enclosingQuad, convexHull } from '../js/autocalib.js';
import { tableHomography, applyHomography } from '../js/geometry.js';
import { DEFAULT_TABLE } from '../js/config.js';
import { mulberry32 } from '../js/sim.js';

const T = DEFAULT_TABLE;
// Figuren je Stange (y-Positionen in cm), Stange 0..7 von Tor A aus
const FIGS = [[34], [17, 51], [14, 34, 54], [8, 21, 34, 47, 60], [8, 21, 34, 47, 60], [14, 34, 54], [17, 51], [34]];
const TEAM = ['A', 'A', 'B', 'A', 'B', 'A', 'B', 'B'];

/**
 * Rendert ein synthetisches Kamerabild eines Kickertischs. gt = die 4 Feldecken im Bild
 * (Reihenfolge Schwarz-links, Weiß-links, Weiß-rechts, Schwarz-rechts) -> beliebige Perspektive.
 */
function renderTable({ w = 480, h = 270, gt, colors = { A: [25, 25, 28], B: [235, 235, 230] }, field = [40, 140, 70], ball = { x: 45, y: 25 }, seed = 1, rods = T.rods, shift = 0, hand = null }) {
  const H = tableHomography(gt, T), rnd = mulberry32(seed), data = new Uint8ClampedArray(w * h * 4);
  const L = T.length, W = T.width;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = applyHomography(H, { x: x + 0.5, y: y + 0.5 }), X = p.x, Y = p.y;
    let c;
    // shift: Stangen liegen höher als das Feld -> bei schräger Kamera wirken sie verschoben
    const onRod = rods.findIndex((r) => Math.abs(X - r - shift) < 0.8);
    const inField = X >= 0 && X <= L && Y >= 0 && Y <= W;
    const fig = rods.findIndex((r, i) => Math.abs(X - r - shift) < 1.6 && FIGS[i].some((fy) => Math.abs(Y - fy) < 2.2));
    if (hand && X > hand.x0 && X < hand.x1 && Y > hand.y0 && Y < hand.y1) c = [215, 160, 130];
    else if (fig >= 0 && inField) c = colors[TEAM[fig]];
    else if (onRod >= 0 && Y > -14 && Y < W + 14) c = [170, 172, 178];
    else if (inField) {
      if (ball && Math.hypot(X - ball.x, Y - ball.y) < 1.75) c = [250, 130, 20];
      else if (Math.abs(X - L / 2) < 0.4 || Math.abs(Math.hypot(X - L / 2, Y - W / 2) - 10) < 0.4) c = [230, 235, 230];
      else c = field;
    } else if (X > -8 && X < L + 8 && Y > -8 && Y < W + 8) {
      c = (X < 0 || X > L) && Math.abs(Y - W / 2) < T.goalWidth / 2 ? [15, 15, 15] : [120, 80, 45]; // Tor / Holzbande
    } else c = [95, 92, 88]; // Boden
    const light = 0.8 + 0.35 * (x / w) - 0.1 * (y / h); // ungleichmäßiges Licht
    const k = (y * w + x) * 4;
    for (let ch = 0; ch < 3; ch++) data[k + ch] = c[ch] * light + (rnd() - 0.5) * 16;
    data[k + 3] = 255;
  }
  return { data, width: w, height: h };
}

// Links/rechts (quer zum Tisch) ist frei wählbar: Ecken in beiden Reihenfolgen vergleichen.
// Wichtig ist nur, dass Ecke 1+4 am Tor von Schwarz liegen.
const MIRROR = [3, 2, 1, 0];
function cornerError(res, gt, w, h) {
  const err = (order) => Math.max(...order.map((j, i) => Math.hypot(res.corners[i].x * w - gt[j].x, res.corners[i].y * h - gt[j].y)));
  return Math.min(err([0, 1, 2, 3]), err(MIRROR));
}
const isMirrored = (res, gt, w, h) => Math.hypot(res.corners[0].x * w - gt[3].x, res.corners[0].y * h - gt[3].y) < Math.hypot(res.corners[0].x * w - gt[0].x, res.corners[0].y * h - gt[0].y);
const ballAt = (res, gt, w, h) => (isMirrored(res, gt, w, h) ? { x: res.ball.at.x, y: T.width - res.ball.at.y } : res.ball.at);

test('Umschließendes Viereck entfernt abgeschrägte Ecken', () => {
  const pts = [{ x: 10, y: 0 }, { x: 90, y: 0 }, { x: 100, y: 10 }, { x: 100, y: 50 }, { x: 90, y: 60 }, { x: 10, y: 60 }, { x: 0, y: 50 }, { x: 0, y: 10 }];
  const q = enclosingQuad(convexHull(pts));
  const exp = [[0, 0], [100, 0], [100, 60], [0, 60]];
  for (const [x, y] of exp) assert.ok(q.some((p) => Math.hypot(p.x - x, p.y - y) < 1e-6), `Ecke ${x},${y} fehlt: ${JSON.stringify(q)}`);
});

test('Tisch gerade von oben: Ecken, Stangen, Tore, Seiten und Ball', () => {
  const gt = [{ x: 50, y: 30 }, { x: 430, y: 32 }, { x: 428, y: 245 }, { x: 52, y: 243 }];
  const res = autoCalibrate(renderTable({ gt }), T);
  assert.ok(res.ok, res.reason);
  assert.ok(cornerError(res, gt, 480, 270) < 3, `Eckenfehler ${cornerError(res, gt, 480, 270)} px`);
  res.rods.forEach((r, i) => assert.ok(Math.abs(r - T.rods[i]) < 1.5, `Stange ${i}: ${r}`));
  assert.ok(Math.abs(res.goalCenter.A - 34) < 2 && Math.abs(res.goalCenter.B - 34) < 2, JSON.stringify(res.goalCenter));
  assert.ok(res.ball, 'Ball gefunden');
  assert.ok(res.ball.h > 15 && res.ball.h < 40 && res.ball.s > 0.6, `Ballfarbe ${JSON.stringify(res.ball)}`);
  const b = ballAt(res, gt, 480, 270);
  assert.ok(Math.hypot(b.x - 45, b.y - 25) < 2, JSON.stringify(b));
});

test('Kamera schräg + gedreht, Schwarz rechts im Bild', () => {
  // Perspektive: hinterer Rand (oben) deutlich schmaler als vorderer; Tisch leicht gedreht,
  // Tor von Schwarz liegt rechts -> Ecke 1 ist rechts oben
  const gt = [{ x: 400, y: 50 }, { x: 95, y: 40 }, { x: 40, y: 250 }, { x: 455, y: 236 }];
  const res = autoCalibrate(renderTable({ gt, seed: 7, ball: { x: 75, y: 50 } }), T);
  assert.ok(res.ok, res.reason);
  assert.ok(cornerError(res, gt, 480, 270) < 4, `Eckenfehler ${cornerError(res, gt, 480, 270)} px`);
  res.rods.forEach((r, i) => assert.ok(Math.abs(r - T.rods[i]) < 1.5, `Stange ${i}: ${r}`));
  assert.ok(res.tilt > 1.2, 'Schräge erkannt');
  const b = ballAt(res, gt, 480, 270);
  assert.ok(Math.hypot(b.x - 75, b.y - 50) < 2.5, JSON.stringify(b));
});

test('Tisch hochkant im Bild (Handy quer zum Tisch)', () => {
  const gt = [{ x: 330, y: 15 }, { x: 335, y: 258 }, { x: 195, y: 255 }, { x: 192, y: 18 }];
  const res = autoCalibrate(renderTable({ gt, seed: 3, ball: null }), T);
  assert.ok(res.ok, res.reason);
  assert.ok(cornerError(res, gt, 480, 270) < 3, `Eckenfehler ${cornerError(res, gt, 480, 270)} px`);
  assert.equal(res.ball, null, 'kein Ball auf dem Feld -> keiner erkannt');
});

test('Abweichende Stangen werden vermessen', () => {
  const rods = [8, 23.5, 38.5, 53, 67, 81.5, 96.5, 112];
  const gt = [{ x: 50, y: 30 }, { x: 430, y: 32 }, { x: 428, y: 245 }, { x: 52, y: 243 }];
  const res = autoCalibrate(renderTable({ gt, rods }), T);
  res.rods.forEach((r, i) => assert.ok(Math.abs(r - rods[i]) < 1.2, `Stange ${i}: ${r} statt ${rods[i]}`));
});

test('Bunte Figuren: Seiten werden über gelernte Teamfarben zugeordnet', () => {
  const colors = { A: [200, 30, 30], B: [30, 60, 200] }; // rot = Schwarz, blau = Weiß (gleich hell)
  const gt = [{ x: 50, y: 30 }, { x: 430, y: 32 }, { x: 428, y: 245 }, { x: 52, y: 243 }];
  const first = autoCalibrate(renderTable({ gt, colors }), T);
  assert.ok(first.ok);
  // Nutzer korrigiert ggf. per "Seiten tauschen" -> danach sind die Farben gelernt
  const learned = cornerError(first, gt, 480, 270) < 3 ? first : swapSides(first, T);
  // Neue Kameraposition, Tisch andersherum im Bild
  const gt2 = [{ x: 420, y: 235 }, { x: 60, y: 240 }, { x: 55, y: 40 }, { x: 425, y: 30 }];
  const res = autoCalibrate(renderTable({ gt: gt2, colors, seed: 9 }), T, learned);
  assert.ok(cornerError(res, gt2, 480, 270) < 3, `Seiten vertauscht? Fehler ${cornerError(res, gt2, 480, 270)} px`);
  assert.equal(res.swappedBy, 'gelernte Teamfarben');
});

test('Blaues Feld, Stangen-Versatz durch Schräge, Hand am Tischrand', () => {
  const gt = [{ x: 70, y: 45 }, { x: 410, y: 30 }, { x: 445, y: 250 }, { x: 35, y: 240 }];
  const img = renderTable({ gt, field: [40, 80, 170], shift: 2, hand: { x0: 50, x1: 62, y0: -10, y1: 6 }, seed: 11 });
  const res = autoCalibrate(img, T);
  assert.ok(res.ok, res.reason);
  assert.ok(cornerError(res, gt, 480, 270) < 4, `Eckenfehler ${cornerError(res, gt, 480, 270)} px`);
  // Symmetrie-Mittelung hebt den Versatz auf
  res.rods.forEach((r, i) => assert.ok(Math.abs(r - T.rods[i]) < 1, `Stange ${i}: ${r}`));
});

test('Seiten tauschen spiegelt Ecken, Stangen und Tore', () => {
  const c = { corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], rods: [8, 22, 37, 52, 67, 82, 97, 112], goalCenter: { A: 33, B: 35 } };
  const s = swapSides(c, T);
  assert.deepEqual(s.corners[0], { x: 1, y: 0 });
  assert.deepEqual(s.rods, [8, 23, 38, 53, 68, 83, 98, 112]);
  assert.deepEqual(s.goalCenter, { A: 35, B: 33 });
  assert.deepEqual(swapSides(s, T).rods, c.rods);
});

test('Ohne Tisch im Bild gibt es eine verständliche Meldung', () => {
  const w = 160, h = 90, data = new Uint8ClampedArray(w * h * 4), rnd = mulberry32(2);
  for (let i = 0; i < w * h; i++) { const v = rnd() * 255; data.set([v, rnd() * 255, v * 0.5, 255], i * 4); }
  const res = autoCalibrate({ data, width: w, height: h }, T);
  assert.equal(res.ok, false);
  assert.ok(res.reason.length > 10);
});
