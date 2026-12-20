// Ballerkennung per Farbe: findet im Bild den Fleck, der der kalibrierten Ballfarbe
// am besten entspricht. Funktioniert auf jedem {data,width,height} (ImageData) -> testbar.

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** Mittlere HSV-Farbe in einem kleinen Bereich um (x,y) – fürs Kalibrieren per Antippen. */
export function sampleColor(img, x, y, r = 3) {
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let j = Math.max(0, y - r); j <= Math.min(img.height - 1, y + r); j++)
    for (let i = Math.max(0, x - r); i <= Math.min(img.width - 1, x + r); i++) {
      const k = (j * img.width + i) * 4;
      sr += img.data[k]; sg += img.data[k + 1]; sb += img.data[k + 2]; n++;
    }
  return rgbToHsv(sr / n, sg / n, sb / n);
}

export class BallTracker {
  constructor(det) { this.setConfig(det); this.mask = null; this.labels = null; this.roi = null; this.last = null; }

  setConfig(det) { this.det = det; }

  /** Optionale Maske: nur Pixel innerhalb des Tischs (Uint8Array, 1 = innerhalb). */
  setRoi(roi) { this.roi = roi; }

  /** Erwartete Ballfläche in Pixeln (aus der Tisch-Erkennung): Flecken in Ballgröße werden bevorzugt. */
  setExpectedArea(a) { this.expectedArea = a || null; }

  /**
   * @returns {{x:number,y:number,area:number}|null}  Ballmittelpunkt in Pixeln (Verarbeitungsauflösung)
   */
  detect(img) {
    const { width: w, height: h, data } = img;
    const n = w * h;
    if (!this.mask || this.mask.length !== n) { this.mask = new Uint8Array(n); this.labels = new Int32Array(n); }
    const mask = this.mask, labels = this.labels, roi = this.roi;
    const { ball, hueTol, satMin, valMin, minBlob, maxBlob } = this.det;
    const lowSat = ball.s < 0.25; // weißer/heller Ball: über Helligkeit statt Farbton
    for (let i = 0, k = 0; i < n; i++, k += 4) {
      if (roi && !roi[i]) { mask[i] = 0; continue; }
      const c = rgbToHsv(data[k], data[k + 1], data[k + 2]);
      mask[i] = lowSat
        ? (c.s < 0.25 && c.v > Math.max(valMin, ball.v - 0.2) ? 1 : 0)
        : (c.s >= satMin && c.v >= valMin && hueDist(c.h, ball.h) <= hueTol ? 1 : 0);
    }
    // Zusammenhängende Flecken finden (4er-Nachbarschaft, iterativ)
    labels.fill(0);
    const stack = [];
    let label = 0, best = null;
    for (let i = 0; i < n; i++) {
      if (!mask[i] || labels[i]) continue;
      label++;
      let area = 0, sx = 0, sy = 0;
      stack.push(i); labels[i] = label;
      while (stack.length) {
        const p = stack.pop();
        const px = p % w, py = (p - px) / w;
        area++; sx += px; sy += py;
        if (px > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = label; stack.push(p - 1); }
        if (px < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = label; stack.push(p + 1); }
        if (py > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = label; stack.push(p - w); }
        if (py < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = label; stack.push(p + w); }
      }
      if (area < minBlob || area > maxBlob) continue;
      const cand = { x: sx / area, y: sy / area, area };
      // Bewertung: groß ist gut, nah an der letzten Position ist besser
      const dist = this.last ? Math.hypot(cand.x - this.last.x, cand.y - this.last.y) : 0;
      cand.score = this.expectedArea
        ? 100 - Math.abs(Math.log(area / this.expectedArea)) * 40 - dist * 0.5
        : area - dist * 0.5;
      if (!best || cand.score > best.score) best = cand;
    }
    this.last = best;
    return best ? { x: best.x, y: best.y, area: best.area } : null;
  }
}
