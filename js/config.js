// Wird in ⚙️ Mehr ganz unten angezeigt. Bei jeder Änderung hochzählen (zusammen mit CACHE in sw.js).
export const APP_VERSION = '0.6 (Sprachsteuerung und 1 gegen 2)';

// Standard-Einstellungen. Alles hier kann in der App unter "Einstellungen" überschrieben werden.

export const DEFAULT_TABLE = {
  length: 120,      // cm, Innenmaß Spielfeld (Torlinie bis Torlinie)
  width: 68,        // cm
  goalWidth: 20,    // cm, Breite der Toröffnung
  // Stangen-Positionen in cm ab Tor A. Standard: 8 Stangen, gleichmäßig verteilt.
  rods: [7.5, 22.5, 37.5, 52.5, 67.5, 82.5, 97.5, 112.5],
};

// Welche Stange gehört zu welchem Team und welcher Position (von Tor A aus gesehen).
// pos: 'D' = Abwehr-Spieler (Torwart + 2er), 'O' = Angriffs-Spieler (5er + 3er)
export const ROD_LAYOUT = [
  { team: 'A', rod: 'Torwart', pos: 'D' },
  { team: 'A', rod: 'Abwehr',  pos: 'D' },
  { team: 'B', rod: 'Sturm',   pos: 'O' },
  { team: 'A', rod: 'Mittelfeld', pos: 'O' },
  { team: 'B', rod: 'Mittelfeld', pos: 'O' },
  { team: 'A', rod: 'Sturm',   pos: 'O' },
  { team: 'B', rod: 'Abwehr',  pos: 'D' },
  { team: 'B', rod: 'Torwart', pos: 'D' },
];

export const DEFAULT_DETECTION = {
  // Ballfarbe in HSV (h 0-360, s/v 0-1); wird per Antippen im Bild kalibriert.
  ball: { h: 30, s: 0.6, v: 0.8 },
  hueTol: 18, satMin: 0.35, valMin: 0.35,
  procWidth: 320,          // Verarbeitungsauflösung (Breite in px)
  minBlob: 6, maxBlob: 900, // Ball-Fläche in Pixeln bei procWidth
  goalLostMs: 700,         // so lange muss der Ball verschwunden sein, damit ein Tor zählt
  goalZone: 14,            // cm vor der Torlinie, in denen der Ball zuletzt gesehen sein muss
  goalMouthMargin: 3,      // cm Toleranz neben der Toröffnung
  goalCooldownMs: 2500,    // nach einem Tor so lange keine weiteren Tore
  rodReach: 5,             // cm: Ballkontakt nur in diesem Abstand zu einer Stange
  kickMinSpeed: 40,        // cm/s: Mindesttempo nach einem Schuss
  kickAngle: 25,           // Grad Richtungsänderung für "Kontakt"
  kickSpeedGain: 1.6,      // oder so viel schneller als vorher
  wallMargin: 4,           // cm Abstand zur Bande für Bandenkontakt
  targetScore: 10,         // Spiel endet automatisch bei so vielen Toren
};

// Sondertore. Schwellen sind bewusst als Einstellung gedacht, damit ihr eure eigenen
// Hausregeln abbilden könnt (z.B. was bei euch genau ein "Gurkentor" ist).
export const DEFAULT_SPECIALS = {
  hammerKmh: 30,       // "Hammer": Schuss schneller als X km/h
  snailKmh: 6,         // "Schnecke": langsamer als X km/h
  blitzSec: 4,         // "Blitztor": Tor innerhalb X s nach Wiederanstoß
  gurkeWindowMs: 1500, // "Gurkentor": im letzten Zeitfenster mind. N Kontakte/Abpraller beider Teams
  gurkeMinTouches: 4,
  directMs: 350,       // "Direktabnahme": Pass vom Mitspieler und Schuss innerhalb X ms
};

export const SPECIAL_LABELS = {
  eigentor:   { label: 'Eigentor', icon: '🙈', desc: 'Letzter Kontakt vom eigenen Team' },
  gurke:      { label: 'Gurkentor', icon: '🥒', desc: 'Chaotisches Tor nach mehreren Abprallern beider Teams' },
  hammer:     { label: 'Hammer', icon: '🚀', desc: 'Besonders harter Schuss' },
  schnecke:   { label: 'Schnecke', icon: '🐌', desc: 'Tor im Schritttempo' },
  torwart:    { label: 'Torwart-Tor', icon: '🧤', desc: 'Direkt von der Torwart-Stange über das ganze Feld' },
  bande:      { label: 'Bandentor', icon: '↩️', desc: 'Nach dem Schuss noch über die Bande' },
  blitz:      { label: 'Blitztor', icon: '⚡', desc: 'Kurz nach dem Anstoß' },
  direkt:     { label: 'Direktabnahme', icon: '🎯', desc: 'Pass vom Mitspieler, sofort verwandelt ("Kopfball" des Kickers)' },
};

// Gemeinsame Firebase Realtime Database der Kickerrunde (nur die Adresse, kein Geheimnis:
// geschützt wird über den nicht erratbaren Gruppencode im Einladungslink).
export const SYNC_DB_URL = 'https://kickerlegends-781d0-default-rtdb.europe-west1.firebasedatabase.app';
