# ⚽ Kicker-Stats

Statistik-App für eure wöchentliche Kicker-Runde. Ein Handy (oder eine Webcam) hängt über dem Tisch,
die App erkennt **automatisch** Tore, Torschützen, Gegentore, Schussgeschwindigkeit und Sondertore
und speichert alles in einer Datenbank. Während des Spiels muss niemand etwas eintippen.

Die App ist eine **Web-App (PWA)**: Sie läuft im Browser, lässt sich auf Android über
„Zum Startbildschirm hinzufügen“ wie eine normale App installieren und funktioniert danach auch offline.
Die Bildverarbeitung läuft komplett auf dem Gerät, es werden keine Videos gespeichert oder hochgeladen.

## Was wird erfasst?

| Kennzahl | Wie |
|---|---|
| Tore pro Spieler, Vorlagen | Letzter (bzw. vorletzter) Ballkontakt vor dem Tor → Stange → Spieler |
| Gegentore pro Spieler | Zählen beim Abwehrspieler (Torwart + 2er) des Teams, das das Tor kassiert |
| Schussgeschwindigkeit | Ballweg zwischen zwei Kamerabildern, umgerechnet über die Tischmaße (km/h) |
| Siege, Siegquote, Serien, Zu-Null-Siege | Spielende automatisch bei 10 Toren (1 Tor Vorsprung reicht, 10:9 gewinnt) |
| Best-of-3-Runden | Rundensiege je Spieler, 2:0 / 2:1, Rundensiege Schwarz/Weiß, Ergebnis jedes Spiels der Runde |
| Rangliste + Punkteverlauf | Punktesystem nach dem Prinzip der FIFA-Weltrangliste, siehe unten |
| Ballkontakte, Ballgewinne, Torwart-Paraden, Spielzeit | Pro Spieler in jedem Spiel gespeichert (`playerStats`, seit Version 0.5) |
| Beste Duos | Siegquote jeder Paarung |
| Woher fallen die Tore | Tore nach Stange (Sturm, Mittelfeld, Abwehr, Torwart) |
| Rekorde | Härtester Schuss, schnellstes Tor nach Anstoß, höchster Sieg, … |
| Auszeichnungen | Torschützenkönig, Die Mauer, Härtester Schuss, Gurkenkönig, Vorlagengeber, Eigentor-Spezialist |

### Rangliste (Startansicht)

Jeder startet mit 1000 Punkten. Nach jedem Spiel kommt dazu (`js/ranking.js`):

- **Ergebnis:** 40 × (W − We). W ist 1 bei Sieg und 0 bei Niederlage, We die Siegerwartung wie bei der FIFA:
  1 / (10^(−Punktevorsprung / 600) + 1). Bei gleich starken Teams also +20 / −20, ein Sieg gegen Stärkere bringt mehr.
- **Tore:** 1 Punkt pro eigenem Tor, auch bei Niederlagen. Eigentore und Tore ohne erkannten Schützen („+ Tor“) zählen nicht.
- **Abstand:** nur bei Siegen, 1 Punkt pro Tor Vorsprung.

Die Teamstärke ist der Durchschnitt der Mitspieler. Wer allein gegen zwei spielt, gilt als 100 Punkte schwächer.
Die Rangliste wird immer aus allen gespeicherten Spielen berechnet, ältere Spiele zählen also mit.

### Sondertore

| | Name | Regel (Schwellen unter ⚙️ „Mehr“ einstellbar) |
|---|---|---|
| 🥒 | Gurkentor | Chaos-Tor: viele Kontakte beider Teams plus Bande im letzten 1,5 s |
| 🙈 | Eigentor | Letzter Kontakt kam vom verteidigenden Team |
| 🚀 | Hammer | Schuss ≥ 30 km/h |
| 🐌 | Schnecke | Schuss < 6 km/h |
| 🧤 | Torwart-Tor | Direkt von der Torwart-Stange |
| ↩️ | Bandentor | Nach dem Schuss noch über die Bande |
| ⚡ | Blitztor | Innerhalb von 4 s nach dem Anstoß |
| 🎯 | Direktabnahme | Pass vom Mitspieler und sofort verwandelt. Das ist die Kicker-Version vom „Kopfball“ (echte Kopfbälle gibt es mit Kickerfiguren nicht) |

Wenn „Gurkentor“ bei euch etwas anderes bedeutet: Die Regeln stehen in `js/engine.js` (`_registerGoal`)
und lassen sich leicht anpassen.

## Schnellstart

1. **App öffnen.** Die Kamera funktioniert im Browser nur über HTTPS. Am einfachsten:
   GitHub Pages aktivieren (Repo → Settings → Pages → Branch `main`, Ordner `/`) und die Seite auf dem Handy in Chrome öffnen.
   Lokal zum Ausprobieren: `npm start` und `http://localhost:8080` öffnen.
2. **Installieren:** In Chrome auf Android ⋮ → „Zum Startbildschirm hinzufügen“.
3. **Spieler anlegen** (Tab Spiel): Tobi, Olli, Kay und Basti sind schon angelegt, weitere könnt ihr ergänzen.
4. **Handy über den Tisch hängen:** ganzer Tisch inkl. beider Tore im Bild. Senkrecht von oben ist ideal,
   **leicht schräg geht auch** (die App rechnet die Perspektive heraus). Eine günstige Handy-Halterung mit
   Schwanenhals oder ein Stativ mit Querarm reicht. Gleichmäßiges Licht hilft sehr.
5. **Tisch-Erkennung** (automatisch): 📷 Live → Kamera starten. Die App sucht den Tisch von selbst und zeigt danach
   Feldrand, Stangen und Tore als Linien im Bild. Erkannt werden:
   - die 4 Feldecken (auch perspektivisch verzerrt, wenn die Kamera schräg steht),
   - alle 8 Stangen (genaue Position, Versatz durch die Schräge wird herausgemittelt),
   - beide Toröffnungen,
   - welches Tor zu **Schwarz** gehört (dunklere Figuren = Schwarz; bei bunten Figuren einmal „⇄ Seiten tauschen“, danach merkt sich die App die Farben),
   - der Ball, wenn er auf dem Feld liegt (seine Farbe wird gelernt).

   Wurde das Handy bewegt: **🎯 Tisch neu erkennen** tippen. Unter „Tisch-Erkennung korrigieren“ gibt es
   „Seiten tauschen“, „Ball antippen“ und als Notlösung „Ecken selbst antippen“ (die alte manuelle Kalibrierung).
6. **Modus wählen** (Tab ⚽ Spiel): bei jedem Spielstart **Einzelspiel**, **Best of 3** oder **1 gegen 2**. Oder per Sprache, siehe unten.
7. **Spielen.** Die App zählt mit, sagt Tore per Sprachausgabe an und speichert das Spiel bei 10 Toren.

## Spielregeln

- Zwei Teams: **Schwarz** und **Weiß**, je 2 Spieler. **Hinten** spielt Tor + Abwehr, **vorne** spielt Mittelfeld + Sturm.
- Ein Spiel gewinnt, wer zuerst **10 Tore** hat. 1 Tor Vorsprung reicht (10:9 gewinnt).
- **Best of 3:** Die Teams bleiben auf ihrer Seite. Nach jedem Spiel tauschen die beiden Mitspieler vorne und hinten.
  Wer zuerst 2 Spiele gewinnt, gewinnt die Runde. Jedes Spiel wird einzeln gespeichert (mit der jeweiligen Aufstellung,
  damit Tore immer dem richtigen Spieler zählen) und gehört über eine Runden-Kennung zu seiner Runde.
- **1 gegen 2:** ebenfalls Best of 3. Einer spielt allein mit allen Stangen seiner Seite, das Zweierteam tauscht nach jedem Spiel
  vorne und hinten. Danach startet keine neue Paarung von selbst.
- Nach einem Einzelspiel bzw. einer Best-of-3-Runde startet nach 20 s automatisch die nächste Paarung (alle 3 möglichen Teams reihum), wenn das Häkchen gesetzt ist.
- Ältere Spiele (vor Schwarz/Weiß) zählen als Einzelspiele. Intern heißen die Teams weiterhin A (= Schwarz, früher Blau) und B (= Weiß, früher Rot),
  deshalb brauchen gespeicherte Spiele keine Umwandlung.

Ohne Tisch zum Ausprobieren: ⚙️ Mehr → **Demo-Daten erzeugen** (simulierte Best-of-3-Runden und Einzelspiele) und dann 📊 Statistik ansehen.
Unter 📷 Live → **Video testen** könnt ihr auch ein aufgenommenes Video eures Tisches durch die Erkennung schicken.

## Sprachsteuerung

Handy hinlegen und **„Neues Spiel“** sagen. Die App fragt nach Spielmodus, Seite und wer hinten und vorne spielt, liest die
Aufstellung vor und startet nach „Ja“. Antworten gehen einzeln („Tobi“) oder am Stück („Tobi hinten, Olli vorne“).
Jederzeit möglich: „Zurück“, „Wiederholen“, „Abbrechen“. Jede Frage lässt sich auch antippen.

- **Einschalten:** Knopf 🎙️ unten rechts. Beim ersten Mal lädt die App rund 50 MB Spracherkennung (am besten im WLAN).
- **Nach jedem Öffnen der App** einmal auf den Bildschirm tippen, vorher geben Browser Mikrofon und Ton nicht frei.
  Die App muss offen und der Bildschirm an bleiben.
- **Datenschutz:** Die Erkennung ([Vosk](https://alphacephei.com/vosk/), Apache 2.0, Ordner `vendor/vosk/`) läuft auf dem Handy.
  Es wird kein Ton gespeichert oder verschickt.
- **Namen:** Erkannt werden Namen aus dem deutschen Wörterbuch der Erkennung sowie Tobi, Olli, Kay (gesprochen „Kai“) und Basti.
  Bei anderen Namen „Nummer fünf“ sagen (Reihenfolge der Spielerliste) oder antippen.
- Während die App spricht oder ein Tor-Sound läuft, hört sie nicht zu.
- Code: `js/voice-dialog.js` (Fragen und Antworten, getestet), `js/voice.js` (Mikrofon, Erkennung, Ansagen), `js/voice-ui.js` (Oberfläche).

## Tor-Sounds

Bei jedem Tor spielt die App zufällig einen von **50 witzigen Sounds** (Trillerpfeife, Zuschauerjubel, Fanfare, Vuvuzela,
Kuh, Pupser, …; jeder höchstens 3 Sekunden), erst wenn alle 50 einmal dran waren, wiederholt sich einer.
Erreicht ein Spieler **100, 200, 300 … Karriere-Tore**, gibt es stattdessen eine besondere Fanfare
(jeder 1000er bekommt den Pokal-Gong) und eine Ansage. Danach folgt wie gewohnt die Sprachansage.

- Ein/aus, Lautstärke und alle Sounds zum Probehören: ⚙️ Mehr → **Sounds**.
- Die Sounds werden live im Gerät erzeugt (Web Audio, `js/sound-library.js`). Es gibt keine Audiodateien,
  also keine Lizenzfragen und nichts zum Herunterladen; alles eigene Synthese, frei nutzbar.
- iPhone/iPad: Safari erlaubt Ton erst nach einer Berührung. Das passiert automatisch beim ersten Tippen
  (z. B. auf „Kamera starten“). Ab iOS 17 spielt die App auch bei eingeschaltetem Stummschalter.
- Karriere-Tore zählen alle gespeicherten, beendeten Spiele plus das laufende Spiel (ohne Eigentore).

## Wie die Erkennung funktioniert

```
Kamerabild ─► Ball per Farbe finden ─► Pixel → Tisch-cm (Homographie aus den 4 Ecken)
           ─► MatchEngine: Richtungswechsel an einer Stange = Ballkontakt (Stange → Team → Spieler)
                           Ball verschwindet ≥ 0,7 s in/vor der Toröffnung = Tor
                           schnellstes Bahnsegment nach dem letzten Kontakt = Schusstempo
           ─► Spiel in IndexedDB speichern ─► Statistik
```

- `js/tracker.js`: Ballerkennung per Farbe (HSV) und Fleck-Suche, ohne externe Bibliotheken
- `js/geometry.js`: Umrechnung Kamerabild ↔ Tischkoordinaten
- `js/engine.js`: Kontakte, Tore, Schützen, Tempo, Sondertore (reine Logik, mit Node getestet)
- `js/ranking.js`: Punkte und Rangliste
- `js/stats.js`: alle Kennzahlen, Rekorde, Auszeichnungen
- `js/home.js`, `js/effects.js`: Startansicht mit Rangliste, Tor-Einblendung
- `js/players.js`: Standardspieler
- `js/dashboard.js`: Dashboard (Tabellen, Balken, Punkteverlauf als SVG)
- `js/db.js`: Datenbank (IndexedDB) mit JSON-Export/-Import
- `js/sim.js`: Simulator für künstliche Ballbahnen (Tests + Demo-Daten)
- `js/autocalib.js`: automatische Tisch-Erkennung (Feld, Ecken, Stangen, Tore, Teamseiten, Ball)
- `js/app.js`: Oberfläche, Kamera, Kalibrierung

Tests: `npm test`. Der Test „Trefferquote“ schickt 300 simulierte Tore durch die Erkennung
(aktuell: Schütze 299/300 korrekt, Tempo im Schnitt 0,4 km/h daneben). Das sind **saubere Simulationsdaten**:
Am echten Tisch wird es schlechter sein, siehe unten.

## Ehrliche Grenzen (Stand MVP)

- **Wer hat geschossen?** Die Kamera sieht den Ball, nicht die Hände. Der Schütze wird aus der Stange abgeleitet,
  an der der Ball zuletzt die Richtung geändert hat, und aus der Aufstellung (Abwehr = Torwart + 2er, Sturm = 5er + 3er).
  Deshalb braucht es vor jedem Spiel die Aufstellung. Mit der automatischen Rotation ist das ohne Eingabe erledigt,
  solange ihr in der vorgeschlagenen Reihenfolge spielt.
- **Harte Schüsse:** Bei 30 fps legt ein 40-km/h-Ball ~37 cm pro Bild zurück und wird unscharf. Die App fordert 60 fps an,
  viele Handys liefern das. Sehr harte Schüsse werden ggf. nur über die Hochrechnung als Tor erkannt und im Tempo unterschätzt.
- **Verdeckter Ball:** Wenn der Ball länger als 0,7 s unter einer Figur direkt vor dem Tor liegt, könnte das als Tor gelten.
  Dafür gibt es unter „Korrektur“ den Knopf „Letztes Tor zurücknehmen“ (und „+ Tor“, falls eins verpasst wurde).
- **Ballfarbe:** Ein Ball, der sich farblich klar vom Spielfeld abhebt (z.B. orange/gelb auf grün), funktioniert am besten.
  Ein weißer Ball geht auch, ist aber anfälliger für Reflexionen und weiße Linien.
- **Daten teilen:** Die Daten liegen im Browser des Geräts an der Kamera. Zum Teilen gibt es Export/Import (JSON).

## Nächste Schritte zum Verfeinern

1. **Mit echtem Video tunen:** Ein paar Spiele mit dem Handy filmen, unter „Video testen“ abspielen und die Schwellen
   (Farbtoleranz, Torzone, „Ball weg für Tor“) anpassen. Gute Testvideos am besten im Repo unter `samples/` ablegen.
2. **Tor-Sensoren als Absicherung:** Zwei Lichtschranken (ESP32 + IR-Sensor, ca. 15 €) in den Torkanälen
   machen die Torerkennung praktisch fehlerfrei. Die Kamera liefert dann „nur“ noch Schütze und Tempo.
3. **Gemeinsame Datenbank:** Kleines Backend (z.B. Supabase oder ein Node-Server mit SQLite), damit alle vier
   die Statistik auf dem eigenen Handy sehen.
4. **Spieler automatisch erkennen:** Wer wo steht, über farbige Armbänder oder Gesichtserkennung von einer zweiten Kamera.
   Dann entfällt sogar die Aufstellung.
5. **Bessere Ballerkennung:** OpenCV.js oder ein kleines ML-Modell (z.B. YOLO-nano via TensorFlow.js) statt Farbschwelle,
   robuster bei schlechtem Licht.
6. **Highlights:** Die letzten Sekunden vor jedem Tor als kurzes Video-Replay speichern („Tor des Abends“).
7. **Saison-Ansicht:** Statistik pro Monat/Saison, Head-to-Head-Vergleich zweier Spieler.

## Gemeinsame Statistik für alle Spieler

Jedes Handy speichert die Daten lokal (funktioniert auch offline). Verbindet ihr euch zu einer **Gruppe**,
werden Spieler und Spiele über eine kostenlose Firebase Realtime Database geteilt: Was ein Handy aufzeichnet,
sehen alle anderen sofort. Hochgeladen werden nur Ergebnisse und Statistiken, nie Kamerabilder oder Videos.

### Einmalig einrichten (macht eine Person, ca. 5 Minuten)

1. Auf <https://console.firebase.google.com> mit einem Google-Konto anmelden → **Projekt hinzufügen** (Name z. B. `kicker`, Google Analytics kann aus).
2. Links **Build → Realtime Database → Datenbank erstellen**, Standort **Belgien (europe-west1)**, „Im gesperrten Modus starten“.
3. Reiter **Regeln**: den Inhalt von [`database.rules.json`](database.rules.json) einfügen → **Veröffentlichen**.
4. Oben im Reiter **Daten** die Adresse kopieren (z. B. `https://kicker-1234-default-rtdb.europe-west1.firebasedatabase.app`).
5. In der App unter **⚙️ Mehr → Gemeinsam spielen → Neue Gruppe erstellen** die Adresse einfügen.
6. **📤 Teilen** schickt den Einladungslink an die anderen (z. B. per WhatsApp).

Der Gruppencode im Link ist geheim und nicht erratbar; wer den Link hat, kann mitlesen und Spiele eintragen.
Der kostenlose Spark-Tarif reicht für eine Kickerrunde bei Weitem (1 GB Speicher, 10 GB Download pro Monat).

### App installieren

Die App muss über **HTTPS** erreichbar sein (z. B. GitHub Pages), sonst gehen Kamera und Installation nicht.

- **Android (Chrome):** Link öffnen → ⚙️ Mehr → „App installieren“ (oder Menü ⋮ → „App installieren“).
- **iPhone (Safari):** Link öffnen → Teilen-Symbol → „Zum Home-Bildschirm“. Danach die App vom Home-Bildschirm
  öffnen und unter ⚙️ Mehr den Einladungslink einfügen (iOS trennt den Speicher der installierten App von Safari).

## Schrift

Chakra Petch (`fonts/`), SIL Open Font License 1.1, siehe `fonts/OFL.txt`.
