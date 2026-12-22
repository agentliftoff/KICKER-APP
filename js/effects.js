// Tor-Einblendung über den ganzen Bildschirm. Blockiert keine Eingaben und verschwindet von selbst.

const COLORS = ['var(--ball)', 'var(--p1)', 'var(--p2)', 'var(--p3)', 'var(--p4)'];
let timer;

/** team: 'A' | 'B' (Farbe des Balkens), title: große Zeile, sub: kleine Zeile, big: Jubiläumstor */
export function goalSplash({ team, title, sub = '', big = false }) {
  const el = document.querySelector('#splash');
  clearTimeout(timer);
  el.replaceChildren();
  el.className = `splash team-${team.toLowerCase()}`;
  const bar = document.createElement('div'); bar.className = 'splash-bar';
  for (const [cls, text] of [['splash-title', title], ['splash-sub', sub]]) {
    if (!text) continue;
    const d = document.createElement('div'); d.className = cls; d.textContent = text; bar.append(d);
  }
  el.append(bar);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (let i = 0; i < (big ? 70 : 28); i++) {
      const s = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 25 + Math.random() * 45;
      s.style.cssText = `--x:${Math.cos(a) * d}vmax;--y:${Math.sin(a) * d}vmax;--r:${Math.random() * 720}deg;background:${COLORS[i % COLORS.length]}`;
      el.append(s);
    }
  }
  timer = setTimeout(() => el.classList.add('hidden'), big ? 3000 : 1800);
}
