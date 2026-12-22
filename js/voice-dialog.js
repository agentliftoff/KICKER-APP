// Ablauf von "NEUES SPIEL" per Sprache: Fragen, erlaubte Wörter und Auswertung der Antworten.
// Reine Logik ohne Mikrofon und DOM -> mit Node testbar.
//
// Die Offline-Erkennung (js/voice.js) kennt nur Wörter aus ihrem Wörterbuch. Sie bekommt zu jeder Frage
// eine Liste erlaubter Wörter. Dazu gehören viele Alltagswörter als "Ablenker": Ohne sie würde
// jedes Gespräch am Tisch auf den nächstbesten Befehl gezogen.

import { TEAM } from './series.js';

const DISTRACTORS = `ich du er sie es wir ihr das der die den dem eine einen und oder aber auch nicht kein keine doch schon noch mal nur
so wie was wer wo wann warum hier da dort jetzt gleich heute gestern morgen immer nie wieder ist war sind hat habe haben hatte wird kann muss
soll will mach macht machen geht gehen komm kommt kommen gib gibt geben hol holen nimm lass schau guck sag sagt spielt spielen gespielt
ball bälle tore drin raus rein drüber daneben gut besser super geil geiles schön schlecht schade mist scheiße alter mann mensch leute jungs bier bitte danke
weiter fertig ende gewonnen verloren zu für mit ohne von vom aus auf an in im bei nach vor links rechts oben unten seite tisch stange figur schuss
pass bande halt warte moment klar neu neue neuer eigentlich vielleicht wirklich wahnsinn krass wow oh ah hey na also dann denn weil wenn dass mein
dein sein unser euer mich dich mir dir uns euch ihm ihn alle alles nichts etwas viel wenig mehr ganz sehr spät früh schnell langsam groß klein halbe
runde pause wetter arbeit auto haus musik lied laut leise kühlschrank glas flasche trinken essen pizza`.split(/\s+/);

const NUMBERS = ['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn'];

// Namen, die nicht im Wörterbuch stehen oder dort anders geschrieben sind -> so hört die Erkennung sie.
// ("Olli" fehlt im Wörterbuch; die Erkennung schreibt dafür zuverlässig "holly".)
const NAME_SOUNDS = [
  [['tobi', 'toby', 'tobias'], ['tobi', 'tobias']],
  [['olli', 'oli', 'olly', 'ollie', 'oliver'], ['holly', 'polly', 'olle', 'oliver']],
  [['kay', 'kai', 'cay', 'kaj'], ['kai', 'kay']],
  [['basti', 'bastian', 'sebastian'], ['basti', 'bastian', 'sebastian']],
];

export const WAKE_WORDS = [...DISTRACTORS, 'ja', 'nein', 'tor', 'spiel', 'neues', 'schwarz', 'weiß', 'hinten', 'vorne', ...NUMBERS, 'neues spiel', '[unk]'];

/** Nur wenn wirklich bloß "neues Spiel" gesagt wurde, nicht mitten in einem anderen Satz. */
export function isWake(text) {
  return /^(okay |so |also |hey |los |ja )?(neues spiel)( neues spiel)*( bitte| los)?$/.test(clean(text));
}

const clean = (t) => String(t ?? '').toLowerCase().replace(/\[unk\]/g, ' ').replace(/[^a-zäöüß ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Zu jedem Spieler die Wörter, an denen die Erkennung ihn erkennt. Jedes Wort gehört nur zu einem Spieler. */
export function nameWords(players) {
  const map = new Map();
  const own = players.map((p) => clean(p.name));
  players.forEach((p, i) => { if (own[i] && !map.has(own[i])) map.set(own[i], p.id); });
  players.forEach((p, i) => {
    const group = NAME_SOUNDS.find(([names]) => names.includes(own[i].split(' ')[0]));
    for (const w of group?.[1] ?? []) if (!map.has(w)) map.set(w, p.id);
  });
  return map;
}

const YES = ['ja', 'jawohl', 'genau', 'richtig', 'stimmt', 'passt', 'okay', 'los'];
const NO = ['nein', 'falsch'];
const COMMANDS = ['abbrechen', 'abbruch', 'zurück', 'wiederholen'];
const MODE_PHRASES = {
  single: ['einzel spiel', 'einzel', 'ein spiel'],
  bo3: ['best of three', 'best of drei', 'zwei gegen zwei'],
  solo3: ['eins gegen zwei', 'einer gegen zwei', 'ein gegen zwei', 'allein gegen zwei'],
};
export const MODE_SPOKEN = { single: 'Einzelspiel', bo3: 'Best of Three', solo3: 'Eins gegen Zwei' };
const SLOT_ORDER = [['A', 'D'], ['A', 'O'], ['B', 'D'], ['B', 'O']];
const POS = { D: 'hinten', O: 'vorne' };
const other = (t) => (t === 'A' ? 'B' : 'A');

export class SetupDialog {
  /** players: [{id, name}], running: Es läuft noch ein Spiel, das dafür abgebrochen werden müsste. */
  constructor({ players, running = false }) {
    this.players = players;
    this.words = nameWords(players);
    this.history = [];
    this.s = { discard: !running, mode: null, solo: null, side: null, slots: {} };
    this.ack = '';
    this.done = false;
    this.cancelled = false;
  }

  name(id) { return this.players.find((p) => p.id === id)?.name ?? '?'; }
  get _open() {
    const { mode, side, slots } = this.s;
    return SLOT_ORDER.filter(([t, p]) => !(mode === 'solo3' && t === side) && !slots[t + p]);
  }
  _free() {
    const used = new Set([...Object.values(this.s.slots), this.s.solo]);
    return this.players.filter((p) => !used.has(p.id));
  }

  get step() {
    const s = this.s;
    if (!s.discard) return 'discard';
    if (!s.mode) return 'mode';
    if (s.mode === 'solo3' && !s.solo) return 'solo';
    if (s.mode === 'solo3' && !s.side) return 'side';
    return this._open.length ? 'slot' : 'confirm';
  }

  get lineup() {
    const { mode, solo, side, slots } = this.s;
    const l = { A: { D: slots.AD, O: slots.AO }, B: { D: slots.BD, O: slots.BO } };
    if (mode === 'solo3' && side) l[side] = { D: solo, O: solo };
    return l;
  }
  get result() { return { mode: this.s.mode, lineup: this.lineup }; }

  /** Aktuelle Frage: { say, title, options: [{label, text}], words }. text ist die Antwort, die ein Tipp auf den Knopf gibt. */
  question() {
    const q = this._question();
    q.say = this.ack ? `${this.ack} ${q.say}` : q.say;
    q.words = [...new Set([...q.words, ...COMMANDS, ...DISTRACTORS.filter((w) => !q.words.includes(w)), '[unk]'])];
    return q;
  }

  _question() {
    const nameOptions = (list) => list.map((p) => { const text = `nummer ${NUMBERS[this.players.indexOf(p)] ?? ''}`; return { label: p.name, id: p.id, text }; });
    const nameList = [...this.words.keys(), ...this.players.slice(0, NUMBERS.length).map((_, i) => `nummer ${NUMBERS[i]}`)];
    const sides = ['schwarz', 'weiß'];
    const yesNo = [{ label: 'Ja', text: 'ja' }, { label: 'Nein', text: 'nein' }];
    switch (this.step) {
      case 'discard':
        return { say: 'Es läuft noch ein Spiel. Verwerfen und neu anfangen?', title: 'Laufendes Spiel verwerfen?', options: yesNo, words: [...YES, ...NO] };
      case 'mode':
        return {
          say: 'Welcher Modus? Einzelspiel, Best of Three oder Eins gegen Zwei?', title: 'Welcher Spielmodus?',
          options: [{ label: 'Einzelspiel', text: 'einzel spiel' }, { label: 'Best of 3', text: 'best of three' }, { label: '1 gegen 2', text: 'eins gegen zwei' }],
          words: Object.values(MODE_PHRASES).flat(),
        };
      case 'solo':
        return { say: 'Wer spielt allein?', title: 'Wer spielt allein?', options: nameOptions(this.players), words: [...nameList, ...sides] };
      case 'side':
        return {
          say: `Auf welcher Seite spielt ${this.name(this.s.solo)}? Schwarz oder Weiß?`, title: `Welche Seite spielt ${this.name(this.s.solo)}?`,
          options: [{ label: 'Schwarz', text: 'schwarz' }, { label: 'Weiß', text: 'weiß' }], words: sides,
        };
      case 'slot': {
        const [t, p] = this._open[0];
        const text = `Team ${TEAM[t]}: Wer spielt ${POS[p]}?`;
        return { say: text, title: text, options: nameOptions(this._free()), words: [...nameList, ...sides, 'hinten', 'vorne'] };
      }
      default:
        return { say: `${this.summary()} Stimmt das?`, title: 'Stimmt die Aufstellung?', options: yesNo, words: [...YES, ...NO] };
    }
  }

  summary() {
    const l = this.lineup;
    const team = (t) => (l[t].D === l[t].O ? `${TEAM[t]}: ${this.name(l[t].D)} allein.` : `${TEAM[t]}: ${this.name(l[t].D)} hinten, ${this.name(l[t].O)} vorne.`);
    return `${MODE_SPOKEN[this.s.mode]}. ${team('A')} ${team('B')}`;
  }

  /** Antwort auswerten. true = verstanden (Frage/Status hat sich geändert), false = nichts Passendes dabei. */
  hear(text) {
    const t = clean(text), words = t.split(' ');
    if (!t || this.done || this.cancelled) return false;
    if (words.includes('abbrechen') || words.includes('abbruch')) { this.cancelled = true; return true; }
    if (words.includes('wiederholen')) return true;
    if (words.includes('zurück')) {
      if (this.history.length) this.s = this.history.pop();
      this.ack = 'Okay, zurück.';
      return true;
    }
    const before = JSON.parse(JSON.stringify(this.s));
    this.ack = '';
    const handled = this[`_${this.step}`](t, words);
    if (handled && JSON.stringify(before) !== JSON.stringify(this.s)) this.history.push(before);
    return handled;
  }

  _yesNo(words) {
    if (words.some((w) => NO.includes(w))) return false;
    return words.some((w) => YES.includes(w)) ? true : null;
  }
  _discard(t, words) {
    const a = this._yesNo(words);
    if (a === null) return false;
    if (a) this.s.discard = true; else this.cancelled = true;
    return true;
  }
  _mode(t) {
    for (const m of ['solo3', 'bo3', 'single']) {
      // "of" geht im Lärm oft unter ("best haben drei"): das Wort "best" allein reicht
      if (!MODE_PHRASES[m].some((p) => ` ${t} `.includes(` ${p} `)) && !(m === 'bo3' && t.split(' ').includes('best'))) continue;
      const need = m === 'solo3' ? 3 : 4;
      if (this.players.length < need) { this.ack = `Dafür braucht es ${need} Spieler.`; return true; }
      this.s.mode = m;
      this.ack = `${MODE_SPOKEN[m]}.`;
      return true;
    }
    return false;
  }
  _solo(t) {
    const tok = this._tokens(t), who = tok.find((x) => x.id);
    if (!who) return false;
    this.s.solo = who.id;
    const side = tok.find((x) => x.team);
    if (side) this.s.side = side.team;
    this.ack = `${this.name(who.id)} spielt allein${side ? ` bei ${TEAM[side.team]}` : ''}.`;
    return true;
  }
  _side(t) {
    const side = this._tokens(t).find((x) => x.team);
    if (!side) return false;
    this.s.side = side.team;
    this.ack = '';
    return true;
  }

  /** "Tobi hinten, Olli vorne", "hinten Tobi vorne Olli", "Weiß Kay hinten" oder nur "Tobi". */
  _slot(t) {
    const tok = this._tokens(t);
    if (!tok.some((x) => x.id)) return false;
    const { mode, side, slots } = this.s;
    const posFirst = tok.find((x) => x.id || x.pos)?.pos;
    const teamFirst = tok[0].team || tok.filter((x) => x.id).length > 1;
    const lateTeam = teamFirst ? null : tok.find((x) => x.team)?.team;
    let team = lateTeam ?? this._open[0][0], pos = null;
    const said = [];
    tok.forEach((x, i) => {
      if (x.team && teamFirst) team = x.team;
      if (x.pos && posFirst) pos = x.pos;
      if (!x.id) return;
      if (!posFirst) { const next = tok.slice(i + 1).find((y) => y.id || y.pos); pos = next?.pos ?? null; }
      if (mode === 'solo3') team = other(side);
      if (x.id === this.s.solo) { said.push(`${this.name(x.id)} spielt schon allein.`); return; }
      const placed = Object.keys(slots).find((k) => slots[k] === x.id);
      if (placed && !pos) { said.push(`${this.name(x.id)} steht schon ${POS[placed[1]]} bei ${TEAM[placed[0]]}.`); return; }
      const open = this._open;
      const p = pos ?? (open.find(([tt]) => tt === team) ?? open[0])?.[1];
      const tt = pos || open.some(([a]) => a === team) ? team : open[0]?.[0];
      if (!p || !tt) return;
      if (placed) delete slots[placed];
      slots[tt + p] = x.id;
      said.push(`${this.name(x.id)} ${POS[p]}.`);
      pos = null;
    });
    // Bleibt nur ein Platz und nur ein Spieler übrig, ist die Frage überflüssig
    const open = this._open, free = this._free();
    if (open.length === 1 && free.length === 1) slots[open[0].join('')] = free[0].id;
    this.ack = open.length === 1 && free.length === 1 ? '' : said.join(' ');
    return true;
  }
  _confirm(t, words) {
    const a = this._yesNo(words);
    if (a === null) return false;
    if (a) { this.done = true; return true; }
    Object.assign(this.s, { solo: null, side: null, slots: {} });
    this.ack = 'Okay, nochmal die Aufstellung.';
    return true;
  }

  _tokens(t) {
    const out = [], words = t.split(' ');
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w === 'nummer') { const p = this.players[NUMBERS.indexOf(words[i + 1])]; if (p) { out.push({ id: p.id }); i++; } continue; }
      if (w === 'schwarz') out.push({ team: 'A' });
      else if (w === 'weiß') out.push({ team: 'B' });
      else if (w === 'hinten') out.push({ pos: 'D' });
      else if (w === 'vorne') out.push({ pos: 'O' });
      else if (this.words.has(w)) out.push({ id: this.words.get(w) });
      // Namen aus mehreren Wörtern
      else for (let n = 3; n > 1; n--) { const k = words.slice(i, i + n).join(' '); if (this.words.has(k)) { out.push({ id: this.words.get(k) }); i += n - 1; break; } }
    }
    return out;
  }
}
