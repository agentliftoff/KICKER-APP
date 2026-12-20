// Automatische Tisch-Erkennung: findet im Kamerabild das Spielfeld (auch wenn die Kamera schräg
// auf den Tisch schaut), die 8 Stangen, beide Tore, welches Team auf welcher Seite spielt und,
// wenn er auf dem Feld liegt, den Ball. Ergebnis sind die 4 Feldecken (für die Perspektiv-Korrektur
// per Homographie), Stangen-Positionen, Tor-Mitten und Ballfarbe.
//
// Läuft auf jedem {data,width,height} (ImageData) -> ohne Browser testbar. Keine Bibliotheken.
//
// Ablauf:
//  1. Feldfarbe schätzen (häufigste Farbe in der Bildmitte, über Farbanteile -> unabhängig von Helligkeit)
//  2. Feld-Maske, Lücken durch Stangen/Figuren schließen, größte Fläche nehmen, Löcher füllen
//  3. Konvexe Hülle -> kleinstes umschließendes Viereck = die 4 Feldecken (perspektivisch verzerrt)
//  4. Bild entzerren (Draufsicht in cm) und prüfen, welche Seite die Längsseite ist: Stangen laufen
//     quer über die ganze Breite und ergeben 8 klare Spitzen im Spaltenprofil
//  5. Welches Ende gehört Schwarz? Figurenfarbe der Stangen-Gruppen (Schwarz = dunkler bzw. wie beim
//     letzten Mal gelernt), sonst wie bei der vorigen Kalibrierung
//  6. Stangen exakt verorten (symmetrisch gemittelt -> hebt Verschiebung durch schräge Kamera auf),
//     Toröffnungen als dunkle Lücke in der Stirnseite, Ball als runder Fleck abseits der Stangen

import { computeHomography, applyHomography } from './geometry.js';
import { ROD_LAYOUT } from './config.js';
import { rgbToHsv } from './tracker.js';

const TEAM_A_RODS = ROD_LAYOUT.map((r, i) => (r.team === 'A' ? i : -1)).filter((i) => i >= 0);
const TEAM_B_RODS = ROD_LAYOUT.map((r, i) => (r.team === 'B' ? i : -1)).filter((i) => i >= 0);

// ---------- Bildmerkmale ----------

function features(img) {
  const { width: w, height: h, data } = img, n = w * h;
  const c1 = new Float32Array(n), c2 = new Float32Array(n), v = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    const r = data[k], g = data[k + 1], b = data[k + 2], s = r + g + b + 3;
    c1[i] = (r + 1) / s; c2[i] = (g + 1) / s; v[i] = (r + g + b) / 3;
  }
  return { w, h, n, c1, c2, v, data };
}

/** Feldfarbe: häufigster Farbanteil (r,g) im mittleren Bildbereich. */
function fieldModel(F) {
  const B = 40, hist = new Float32Array(B * B);
  const x0 = Math.floor(F.w * 0.25), x1 = Math.ceil(F.w * 0.75), y0 = Math.floor(F.h * 0.25), y1 = Math.ceil(F.h * 0.75);
  const bin = (i) => Math.min(B - 1, Math.floor(F.c1[i] * B)) * B + Math.min(B - 1, Math.floor(F.c2[i] * B));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * F.w + x; if (F.v[i] > 20) hist[bin(i)]++; }
  let best = -1, bi = 0;
  for (let a = 0; a < B; a++) for (let b = 0; b < B; b++) {
    let s = 0;
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
      const aa = a + da, bb = b + db;
      if (aa >= 0 && aa < B && bb >= 0 && bb < B) s += hist[aa * B + bb];
    }
    if (s > best) { best = s; bi = a * B + b; }
  }
  const pa = Math.floor(bi / B), pb = bi % B;
  let s1 = 0, s2 = 0, sl = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * F.w + x, b = bin(i), a1 = Math.floor(b / B), b1 = b % B;
    if (F.v[i] > 20 && Math.abs(a1 - pa) <= 1 && Math.abs(b1 - pb) <= 1) { s1 += F.c1[i]; s2 += F.c2[i]; sl += Math.log(F.v[i] + 10); n++; }
  }
  return { c1: s1 / n, c2: s2 / n, lv: sl / n, share: n / ((x1 - x0) * (y1 - y0)) };
}

/** Farbabstand jedes Pixels zur Feldfarbe (≈1 = typische Abweichung innerhalb des Felds). */
function fieldDistance(F, m) {
  const d = new Float32Array(F.n);
  for (let i = 0; i < F.n; i++) {
    const dc = Math.hypot(F.c1[i] - m.c1, F.c2[i] - m.c2) / 0.025;
    const dl = Math.abs(Math.log(F.v[i] + 10) - m.lv) / 0.35;
    // sehr dunkle Pixel (Toröffnung, Schatten): Farbanteile dort nur Rauschen -> nie Feld
    d[i] = dc + dl + (F.v[i] < 40 ? (40 - F.v[i]) / 8 : 0);
  }
  return d;
}

function otsu(values, max = 10, bins = 100) {
  const hist = new Float64Array(bins);
  for (const x of values) hist[Math.min(bins - 1, Math.floor((Math.min(x, max) / max) * bins))]++;
  let total = 0, sum = 0;
  for (let i = 0; i < bins; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sB = 0, best = 0, th = 0;
  for (let i = 0; i < bins; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = i; }
  }
  return ((th + 1) / bins) * max;
}

// ---------- Morphologie / Flächen ----------

/** Binäre Dilatation (mode 'max') oder Erosion ('min') mit quadratischem Fenster (Radius r). */
function morph(mask, w, h, r, mode) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const pass = (src, dst, len, count, idx) => {
    for (let line = 0; line < count; line++) {
      let ones = 0, cnt = 0;
      for (let j = 0; j < Math.min(r, len); j++) { ones += src[idx(line, j)]; cnt++; }
      for (let j = 0; j < len; j++) {
        const add = j + r, rem = j - r - 1;
        if (add < len) { ones += src[idx(line, add)]; cnt++; }
        if (rem >= 0) { ones -= src[idx(line, rem)]; cnt--; }
        dst[idx(line, j)] = mode === 'max' ? (ones > 0 ? 1 : 0) : (ones === cnt ? 1 : 0);
      }
    }
  };
  pass(mask, tmp, w, h, (y, x) => y * w + x);
  pass(tmp, out, h, w, (x, y) => y * w + x);
  return out;
}

/** Zusammenhängende Flächen (4er-Nachbarschaft). */
function components(mask, w, h) {
  const labels = new Int32Array(w * h), comps = [], stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || labels[i]) continue;
    const id = comps.length + 1;
    let area = 0, sx = 0, sy = 0, minX = w, maxX = 0, minY = h, maxY = 0;
    labels[i] = id; stack.push(i);
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = id; stack.push(p + w); }
    }
    comps.push({ id, area, cx: sx / area, cy: sy / area, minX, maxX, minY, maxY });
  }
  return { labels, comps };
}

// ---------- Geometrie ----------

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export function convexHull(points) {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function lineIntersect(a, b, c, d) {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return { x: a.x + t * r.x, y: a.y + t * r.y, t };
}

/**
 * Kleinstes umschließendes Viereck einer konvexen Hülle (Näherung): wiederholt die Kante entfernen,
 * deren Wegfall (Verlängern der Nachbarkanten bis zum Schnittpunkt) am wenigsten Fläche hinzufügt.
 * Abgeschrägte/abgerundete Feldecken verschwinden so, übrig bleiben die 4 Seiten des Felds.
 */
export function enclosingQuad(hull) {
  let P = hull.slice();
  while (P.length > 4) {
    const n = P.length;
    let best = null;
    for (let i = 0; i < n; i++) {
      const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n], d = P[(i + 2) % n];
      const X = lineIntersect(a, b, d, c); // Gerade a->b und Gerade d->c
      if (!X) continue;
      // X muss jenseits von b (auf a->b verlängert) und jenseits von c (auf d->c verlängert) liegen
      if (X.t < 1 - 1e-9) continue;
      const u = lineIntersect(d, c, a, b); if (!u || u.t < 1 - 1e-9) continue;
      const area = Math.abs(cross(b, X, c)) / 2;
      if (!best || area < best.area) best = { i, area, X: { x: X.x, y: X.y } };
    }
    if (!best) return null;
    const { i } = best, j = (i + 1) % n;
    const next = [];
    for (let k = 0; k < n; k++) { if (k === i) next.push(best.X); else if (k !== j) next.push(P[k]); }
    P = next;
  }
  return P.length === 4 ? P : null;
}

/** Randpunkte einer Fläche: je Zeile links/rechts außen und je Spalte oben/unten außen. */
function boundaryPoints(labels, c, w) {
  const pts = [];
  for (let y = c.minY; y <= c.maxY; y++) {
    let l = -1, r = -1;
    for (let x = c.minX; x <= c.maxX; x++) if (labels[y * w + x] === c.id) { if (l < 0) l = x; r = x; }
    if (l >= 0) pts.push({ x: l, y: y + 0.5 }, { x: r + 1, y: y + 0.5 });
  }
  for (let x = c.minX; x <= c.maxX; x++) {
    let t = -1, b = -1;
    for (let y = c.minY; y <= c.maxY; y++) if (labels[y * w + x] === c.id) { if (t < 0) t = y; b = y; }
    if (t >= 0) pts.push({ x: x + 0.5, y: t }, { x: x + 0.5, y: b + 1 });
  }
  return pts;
}

/** Gerade durch Punkte (kleinste senkrechte Abstände). Rückgabe: Punkt + Richtung. */
function fitLine(pts) {
  let mx = 0, my = 0; for (const p of pts) { mx += p.x; my += p.y; } mx /= pts.length; my /= pts.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(a), y: Math.sin(a) } };
}
const lineDist = (L, q) => Math.abs((q.x - L.p.x) * L.d.y - (q.y - L.p.y) * L.d.x);

/**
 * Ecken verfeinern: Jede Seite robust (RANSAC) an die echten Randpunkte anpassen. Ausreißer wie
 * eine Hand am Tischrand oder ein Stück Bande in Feldfarbe ziehen die Seite so nicht mehr schief.
 */
function refineQuad(quad, pts, w) {
  const band = Math.max(6, w * 0.05), tol = Math.max(1.2, w / 300);
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const a = quad[k], b = quad[(k + 1) % 4], len = Math.hypot(b.x - a.x, b.y - a.y);
    const side = { p: a, d: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
    const cand = pts.filter((q) => {
      const t = ((q.x - a.x) * side.d.x + (q.y - a.y) * side.d.y) / len;
      return t > 0.08 && t < 0.92 && lineDist(side, q) < band;
    });
    if (cand.length < 10) return null;
    let bestIn = null;
    for (let it = 0; it < 60; it++) {
      const p1 = cand[(it * 7919) % cand.length], p2 = cand[(it * 104729 + cand.length >> 1) % cand.length];
      const dl = Math.hypot(p2.x - p1.x, p2.y - p1.y); if (dl < len * 0.2) continue;
      const L = { p: p1, d: { x: (p2.x - p1.x) / dl, y: (p2.y - p1.y) / dl } };
      const inl = cand.filter((q) => lineDist(L, q) < tol);
      if (!bestIn || inl.length > bestIn.length) bestIn = inl;
    }
    if (!bestIn || bestIn.length < 10) return null;
    lines.push(fitLine(bestIn));
  }
  const out = [];
  for (let k = 0; k < 4; k++) {
    const L1 = lines[(k + 3) % 4], L2 = lines[k];
    const X = lineIntersect(L1.p, { x: L1.p.x + L1.d.x, y: L1.p.y + L1.d.y }, L2.p, { x: L2.p.x + L2.d.x, y: L2.p.y + L2.d.y });
    if (!X || Math.hypot(X.x - quad[k].x, X.y - quad[k].y) > w * 0.15) return null;
    out.push({ x: X.x, y: X.y });
  }
  return out;
}

const polyArea = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a.x * b.y - b.x * a.y; } return Math.abs(s) / 2; };

// ---------- Entzerrte Draufsicht ----------

/**
 * Entzerrte Draufsicht des Tischs in cm-Raster (s Pixel pro cm, m cm Rand rundherum).
 * Liefert zu jedem Rasterpunkt den Bild-Index (oder -1 außerhalb des Bilds).
 */
function rectify(corners, T, F, s = 2, m = 7) {
  const Hinv = computeHomography([{ x: 0, y: 0 }, { x: T.length, y: 0 }, { x: T.length, y: T.width }, { x: 0, y: T.width }], corners);
  const RW = Math.ceil((T.length + 2 * m) * s), RH = Math.ceil((T.width + 2 * m) * s);
  const idx = new Int32Array(RW * RH);
  for (let j = 0; j < RH; j++) for (let i = 0; i < RW; i++) {
    const p = applyHomography(Hinv, { x: i / s - m, y: j / s - m });
    const x = Math.round(p.x), y = Math.round(p.y);
    idx[j * RW + i] = x >= 0 && y >= 0 && x < F.w && y < F.h ? y * F.w + x : -1;
  }
  return { idx, RW, RH, s, m, X: (i) => i / s - m, I: (x) => Math.round((x + m) * s), Y: (j) => j / s - m, J: (y) => Math.round((y + m) * s) };
}

/** Anteil Nicht-Feld-Pixel je Spalte (x in cm) über die Feldbreite: Stangen = klare Spitzen. */
function rodProfile(R, field, T) {
  const prof = new Float32Array(R.RW);
  const j0 = R.J(3), j1 = R.J(T.width - 3);
  for (let i = 0; i < R.RW; i++) {
    let non = 0, cnt = 0;
    for (let j = j0; j <= j1; j++) { const k = R.idx[j * R.RW + i]; if (k < 0) continue; cnt++; if (!field[k]) non++; }
    prof[i] = cnt ? non / cnt : 0;
  }
  // leicht glätten (±0,5 cm)
  const r = Math.max(1, Math.round(R.s * 0.5)), sm = new Float32Array(R.RW);
  for (let i = 0; i < R.RW; i++) { let s = 0, c = 0; for (let k = i - r; k <= i + r; k++) if (k >= 0 && k < R.RW) { s += prof[k]; c++; } sm[i] = s / c; }
  return sm;
}

function median(arr) { const a = Array.from(arr).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; }

function findRods(R, prof, T, search = 5) {
  const inner = []; for (let i = R.I(2); i <= R.I(T.length - 2); i++) inner.push(prof[i]);
  const base = median(inner);
  const peaks = T.rods.map((rx) => {
    let best = -1, bi = R.I(rx);
    for (let i = R.I(rx - search); i <= R.I(rx + search); i++) if (i >= 0 && i < R.RW && prof[i] > best) { best = prof[i]; bi = i; }
    // Schwerpunkt um das Maximum -> sub-Pixel-genau
    let sw = 0, sx = 0;
    for (let i = bi - 2; i <= bi + 2; i++) if (i >= 0 && i < R.RW) { const wv = Math.max(0, prof[i] - base); sw += wv; sx += wv * R.X(i); }
    return { x: sw ? sx / sw : R.X(bi), strength: best - base };
  });
  const score = peaks.reduce((s, p) => s + p.strength, 0) / peaks.length;
  return { peaks, score, base };
}

/** Toröffnung an einem Ende: dunkelste Lücke (Torbreite) knapp hinter der Torlinie. */
function findGoal(R, F, T, end) {
  const xs = end === 'A' ? [-4, -0.8] : [T.length + 0.8, T.length + 4];
  const lum = new Float32Array(R.RH), cnt = new Float32Array(R.RH);
  for (let j = 0; j < R.RH; j++) for (let i = R.I(xs[0]); i <= R.I(xs[1]); i++) {
    const k = R.idx[j * R.RW + i]; if (k < 0) continue; lum[j] += F.v[k]; cnt[j]++;
  }
  const yAt = (y) => { const j = R.J(y); return cnt[j] ? lum[j] / cnt[j] : null; };
  const half = T.goalWidth / 2, W = T.width;
  let best = null;
  for (let c = W / 2 - 8; c <= W / 2 + 8; c += 0.5) {
    let si = 0, ni = 0, so = 0, no = 0;
    for (let y = 1; y <= W - 1; y += 1 / R.s) {
      const v = yAt(y); if (v === null) continue;
      if (Math.abs(y - c) <= half - 1) { si += v; ni++; } else if (Math.abs(y - c) >= half + 1) { so += v; no++; }
    }
    if (!ni || !no) continue;
    const contrast = so / no - si / ni;
    if (!best || contrast > best.contrast) best = { center: c, contrast };
  }
  return best || { center: W / 2, contrast: 0 };
}

/** Mittlere Farbe der Figuren an den Stangen einer Team-Gruppe. */
function teamColor(R, F, field, T, rods, idxs) {
  let r = 0, g = 0, b = 0, n = 0;
  for (const ri of idxs) {
    const rx = rods[ri];
    for (let i = R.I(rx - 2.5); i <= R.I(rx + 2.5); i++) for (let j = R.J(1); j <= R.J(T.width - 1); j++) {
      const k = R.idx[j * R.RW + i]; if (k < 0 || field[k]) continue;
      r += F.data[k * 4]; g += F.data[k * 4 + 1]; b += F.data[k * 4 + 2]; n++;
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n, n } : null;
}
const colDist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
const lumOf = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

/** Ball: kompakter, runder Fleck auf dem Feld, nicht an einer Stange (dort sitzen die Figurenköpfe). */
function findBall(R, F, field, T, rods) {
  const { RW, RH } = R;
  const mask = new Uint8Array(RW * RH);
  for (let j = R.J(0.5); j <= R.J(T.width - 0.5); j++) for (let i = R.I(0.5); i <= R.I(T.length - 0.5); i++) {
    const x = R.X(i); if (rods.some((rx) => Math.abs(rx - x) < 3.3)) continue;
    const k = R.idx[j * RW + i]; if (k >= 0 && !field[k]) mask[j * RW + i] = 1;
  }
  const { labels, comps } = components(mask, RW, RH);
  const exp = Math.PI * 1.75 * 1.75 * R.s * R.s;
  let best = null;
  for (const c of comps) {
    if (c.area < exp * 0.35 || c.area > exp * 2.5) continue;
    const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
    if (Math.max(bw, bh) / Math.min(bw, bh) > 1.7) continue;
    const fill = c.area / (bw * bh);
    if (fill < 0.5) continue;
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = c.minY; j <= c.maxY; j++) for (let i = c.minX; i <= c.maxX; i++) {
      if (labels[j * RW + i] !== c.id) continue;
      const k = R.idx[j * RW + i]; r += F.data[k * 4]; g += F.data[k * 4 + 1]; b += F.data[k * 4 + 2]; n++;
    }
    const hsv = rgbToHsv(r / n, g / n, b / n);
    const score = fill + hsv.s + (hsv.v > 0.6 ? 0.2 : 0);
    if (!best || score > best.score) best = { score, hsv, table: { x: R.X(c.cx), y: R.Y(c.cy) } };
  }
  return best;
}

// ---------- Hauptfunktion ----------

/**
 * @param img  {data,width,height} Kamerabild (am besten ~480 px breit, Mittel aus mehreren Frames)
 * @param T    Tischmaße {length,width,goalWidth,rods}
 * @param prev vorige Kalibrierung (optional): {corners, teamColors} – hilft bei der Seitenzuordnung
 * @returns {{ok:false, reason:string} | {ok:true, corners, rods, goalCenter, teamColors, ball, quality, warnings, swappedBy}}
 *          corners normiert (0..1) in der Reihenfolge Schwarz-links, Weiß-links, Weiß-rechts, Schwarz-rechts
 */
export function autoCalibrate(img, T, prev = null) {
  const F = features(img), { w, h } = F;
  const model = fieldModel(F);
  if (!(model.share > 0.08)) return { ok: false, reason: 'Kein Spielfeld in der Bildmitte gefunden. Tisch mittig ins Bild nehmen.' };
  const dist = fieldDistance(F, model);
  const th = Math.min(3.5, Math.max(1.5, otsu(dist)));
  const field = new Uint8Array(F.n);
  for (let i = 0; i < F.n; i++) field[i] = dist[i] < th ? 1 : 0;

  // Lücken (Stangen, Figuren, Linien) schließen, größte zentrale Fläche nehmen
  const r = Math.max(3, Math.round(w / 70));
  const closed = morph(morph(field, w, h, r, 'max'), w, h, r, 'min');
  const { labels, comps } = components(closed, w, h);
  let best = null;
  for (const c of comps) {
    const dc = Math.hypot((c.cx - w / 2) / w, (c.cy - h / 2) / h);
    const score = c.area * (1 - dc);
    if (!best || score > best.score) best = { ...c, score };
  }
  if (!best || best.area < w * h * 0.06) return { ok: false, reason: 'Spielfeld zu klein oder nicht erkennbar. Kamera näher/höher, ganzer Tisch im Bild?' };

  let raw = 0;
  for (let i = 0; i < F.n; i++) if (labels[i] === best.id && field[i]) raw++;
  const coverage = raw / best.area;
  if (coverage < 0.5) return { ok: false, reason: 'Keine einheitliche Spielfläche gefunden. Ist der Tisch gut beleuchtet und mittig im Bild?' };

  // Rand der Fläche (pro Zeile links/rechts außen) -> konvexe Hülle -> Viereck
  const pts = [];
  for (let y = best.minY; y <= best.maxY; y++) {
    let l = -1, rr = -1;
    for (let x = best.minX; x <= best.maxX; x++) if (labels[y * w + x] === best.id) { if (l < 0) l = x; rr = x; }
    if (l >= 0) pts.push({ x: l, y }, { x: l, y: y + 1 }, { x: rr + 1, y }, { x: rr + 1, y: y + 1 });
  }
  const hull = convexHull(pts);
  const rough = enclosingQuad(hull);
  if (!rough) return { ok: false, reason: 'Konnte keine vier Tischecken bestimmen.' };
  const quad = refineQuad(rough, boundaryPoints(labels, best, w), w) || rough;
  const hullArea = polyArea(hull), quadArea = polyArea(quad);

  // Welche Seite ist die Längsseite? Beide Möglichkeiten entzerren und Stangen suchen.
  const hyps = [0, 1].map((o) => {
    const c = [0, 1, 2, 3].map((k) => quad[(k + o) % 4]);
    const R = rectify(c, T, F);
    const prof = rodProfile(R, field, T);
    const rods = findRods(R, prof, T);
    const gA = findGoal(R, F, T, 'A'), gB = findGoal(R, F, T, 'B');
    const sideLen = (Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) + Math.hypot(c[3].x - c[2].x, c[3].y - c[2].y)) / 2;
    const sideWid = (Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y) + Math.hypot(c[0].x - c[3].x, c[0].y - c[3].y)) / 2;
    const aspect = sideLen / sideWid;
    const score = rods.score + 0.002 * Math.min(gA.contrast, gB.contrast) + (aspect > 1 ? 0.03 : 0);
    return { c, R, rods, gA, gB, score, aspect };
  });
  hyps.sort((a, b) => b.score - a.score);
  const H0 = hyps[0];
  const warnings = [];
  if (H0.rods.score < 0.06) return { ok: false, reason: 'Keine Stangen erkannt. Ist wirklich der ganze Kickertisch im Bild?' };
  if (H0.rods.score < 0.15) warnings.push('Stangen kaum sichtbar – Stangen-Positionen sind geschätzt');

  // Stangen-Positionen: Spitzen + Symmetrie (Tisch ist spiegelsymmetrisch; das mittelt die
  // Verschiebung heraus, die bei schräger Kamera durch die Höhe der Stangen entsteht)
  const L = T.length, nR = T.rods.length;
  let rods = T.rods.slice();
  if (H0.rods.score >= 0.15) {
    const p = H0.rods.peaks.map((q) => q.x);
    rods = p.map((x, i) => (x + (L - p[nR - 1 - i])) / 2);
    const ok = rods.every((x, i) => Math.abs(x - T.rods[i]) <= 6 && (i === 0 || x - rods[i - 1] > 6));
    if (!ok) { rods = T.rods.slice(); warnings.push('Stangen-Abstände ungewöhnlich – Standardwerte verwendet'); }
  }
  rods = rods.map((x) => Math.round(x * 10) / 10);

  // Welches Ende gehört Schwarz (Team A)?
  const colA = teamColor(H0.R, F, field, T, rods, TEAM_A_RODS);
  const colB = teamColor(H0.R, F, field, T, rods, TEAM_B_RODS);
  let flip = false, swappedBy = 'farbe';
  const distinct = colA && colB && colDist(colA, colB) > 40;
  if (distinct && prev?.teamColors?.A && prev?.teamColors?.B) {
    const same = colDist(colA, prev.teamColors.A) + colDist(colB, prev.teamColors.B);
    const swapped = colDist(colA, prev.teamColors.B) + colDist(colB, prev.teamColors.A);
    flip = swapped < same; swappedBy = 'gelernte Teamfarben';
  } else if (distinct && Math.abs(lumOf(colA) - lumOf(colB)) > 30) {
    flip = lumOf(colA) > lumOf(colB); swappedBy = 'dunkle Figuren = Schwarz';
  } else if (prev?.corners?.length === 4) {
    const P = prev.corners.map((q) => ({ x: q.x * w, y: q.y * h }));
    const d = (cs) => cs.reduce((s, q, i) => s + Math.hypot(q.x - P[i].x, q.y - P[i].y), 0);
    const c = H0.c;
    flip = d([c[1], c[0], c[3], c[2]]) < d(c); swappedBy = 'wie letzte Kalibrierung';
  } else {
    swappedBy = 'geraten'; warnings.push('Teamseiten nicht sicher erkannt – bei Bedarf „Seiten tauschen“');
  }

  let corners = H0.c, goalCenter = { A: H0.gA, B: H0.gB }, teamColors = colA && colB ? { A: colA, B: colB } : null;
  if (flip) {
    corners = [H0.c[1], H0.c[0], H0.c[3], H0.c[2]];
    rods = rods.map((x) => Math.round((L - x) * 10) / 10).reverse();
    goalCenter = { A: H0.gB, B: H0.gA };
    if (teamColors) teamColors = { A: colB, B: colA };
  }
  const gc = (g) => (g.contrast > 15 ? Math.round(g.center * 10) / 10 : T.width / 2);
  const goals = { A: gc(goalCenter.A), B: gc(goalCenter.B) };
  if (goalCenter.A.contrast <= 15 || goalCenter.B.contrast <= 15) warnings.push('Tor nicht deutlich sichtbar – Tormitte angenommen');

  // Ball (optional) – mit der finalen Ausrichtung suchen
  const Rf = rectify(corners, T, F);
  const ball = findBall(Rf, F, field, T, rods);

  // Plausibilität
  const margin = 2;
  if (corners.some((q) => q.x < margin || q.y < margin || q.x > w - margin || q.y > h - margin)) warnings.push('Tisch reicht bis an den Bildrand – ganzen Tisch ins Bild nehmen');
  if (quadArea < w * h * 0.12) warnings.push('Tisch ist klein im Bild – Kamera näher ran für genauere Erkennung');
  const sides = [0, 1, 2, 3].map((k) => Math.hypot(corners[(k + 1) % 4].x - corners[k].x, corners[(k + 1) % 4].y - corners[k].y));
  const tilt = Math.max(sides[0] / sides[2], sides[2] / sides[0], sides[1] / sides[3], sides[3] / sides[1]);
  if (tilt > 1.6) warnings.push('Kamera sehr schräg – möglichst steiler von oben filmen');

  const quality = Math.max(0, Math.min(1, H0.rods.score * 1.5)) * Math.min(1, hullArea / quadArea / 0.95);
  return {
    ok: true,
    corners: corners.map((q) => ({ x: q.x / w, y: q.y / h })),
    rods, goalCenter: goals, teamColors,
    ball: ball ? { h: ball.hsv.h, s: ball.hsv.s, v: ball.hsv.v, at: ball.table } : null,
    quality: Math.round(quality * 100) / 100,
    tilt: Math.round(tilt * 100) / 100,
    swappedBy, warnings,
  };
}

/** Kalibrierung spiegeln (Schwarz <-> Weiß), falls die Seiten falsch zugeordnet wurden. */
export function swapSides(calib, T) {
  const c = calib.corners;
  return {
    ...calib,
    corners: [c[1], c[0], c[3], c[2]],
    rods: calib.rods ? calib.rods.map((x) => Math.round((T.length - x) * 10) / 10).reverse() : calib.rods,
    goalCenter: calib.goalCenter ? { A: calib.goalCenter.B, B: calib.goalCenter.A } : calib.goalCenter,
    teamColors: calib.teamColors ? { A: calib.teamColors.B, B: calib.teamColors.A } : calib.teamColors,
  };
}
