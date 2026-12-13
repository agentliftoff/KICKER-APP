// Geometrie: Homographie zwischen Kamerabild (Pixel) und Tischkoordinaten (cm).
// Tischkoordinaten: x entlang der Spielfeldlänge (0 = Tor Team A, L = Tor Team B),
// y quer (0 .. W). Ursprung = Ecke an Tor A, die im Setup zuerst angetippt wird.

/** Löst A·x = b per Gauß-Elimination mit Pivotsuche. */
export function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('Singuläres Gleichungssystem (Ecken auf einer Linie?)');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Homographie H (3x3, zeilenweise als Array mit 9 Werten), die src[i] -> dst[i] abbildet.
 * src/dst: je 4 Punkte {x, y}.
 */
export function computeHomography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  return [...h, 1];
}

export function applyHomography(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

/** Homographie Bild->Tisch aus den 4 angetippten Ecken (Reihenfolge: A-links, B-links, B-rechts, A-rechts). */
export function tableHomography(corners, table) {
  const dst = [
    { x: 0, y: 0 }, { x: table.length, y: 0 },
    { x: table.length, y: table.width }, { x: 0, y: table.width },
  ];
  return computeHomography(corners, dst);
}

/** Punkt-in-Polygon (Ray Casting). */
export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
