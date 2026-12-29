# Zeitrille

Ein Musikspiel für den Browser: Ein Song läuft, und du legst ihn an die richtige Stelle in deinem Zeitstrahl. Jeder spielt am eigenen Handy oder Computer, verbunden über einen Raumcode. Allein geht es auch.

Zeitrille ist ein eigenständiges Spiel mit eigenem Namen, eigener Gestaltung und eigener Songliste. Es gehört nicht zu Hitster oder Jumbo.

## Starten

Du brauchst [Node.js](https://nodejs.org) ab Version 20. Weitere Pakete sind nicht nötig.

```bash
npm start
```

- Auf diesem Computer: <http://localhost:3000>
- Im selben WLAN: Die passende Adresse steht beim Start im Terminal. Öffne auch selbst diese Adresse, dann funktioniert der Einladungslink für alle.

## Übers Internet spielen

Das Spiel braucht einen Anbieter, der dauerhaft laufende Node-Server unterstützt, zum Beispiel Render, Railway, Fly.io oder einen eigenen Server. Reines Webspace-Hosting und serverlose Funktionen reichen nicht, weil die Räume im Arbeitsspeicher liegen.

1. Ordner in ein Git-Repository hochladen.
2. Beim Anbieter einen „Web Service“ daraus anlegen.
3. Startbefehl: `npm start`. Den Port übernimmt das Spiel aus der Variable `PORT`.
4. Nur **eine** Instanz laufen lassen. Bei einem Neustart gehen offene Räume verloren.

## Regeln

1. Jeder startet mit einer Karte und 2 Chips. Reihum läuft für eine Person ein unbekannter Song.
2. Wer dran ist, wählt eine Lücke im eigenen Zeitstrahl. Liegt der Song richtig, bleibt die Karte.
3. Vor dem Aufdecken haben die anderen 20 Sekunden, um für 1 Chip auf eine andere Lücke zu setzen. Lag die Person am Zug falsch und die andere richtig, wandert die Karte zu ihr. Der Chip ist in jedem Fall weg.
4. Wer am Zug Titel **und** Interpret nennt, bekommt 1 Chip (höchstens 5). Kleine Tippfehler zählen nicht.
5. 1 Chip tauscht den Song. 3 Chips legen ihn sicher richtig.
6. Wer zuerst 10 Karten hat, gewinnt. Der Host kann auch 5, 7 oder 15 einstellen.

Es zählt das Jahr der ersten Veröffentlichung. Bei gleichen Jahren sind beide Seiten richtig.

## Songs ändern

Die Liste steht in `data/songs.txt`, eine Zeile pro Song:

```text
Jahr|Interpret|Titel|de
```

Das `de` am Ende markiert deutschsprachige Songs, sonst fällt es weg. Danach die Hörproben für neue Songs suchen und den Server neu starten:

```bash
npm run songs
```

Songs ohne passende Hörprobe kommen im Spiel nicht vor.

## Musik und Rechte

Die 30-Sekunden-Hörproben kommen aus der öffentlichen Such-Schnittstelle von Apple. Sie liegen nur während eines Zuges im Arbeitsspeicher und werden nicht als Dateien gespeichert. Nach dem Aufdecken führt ein Link zu Apple Music. Für private Runden ist das unkompliziert. Wer das Spiel öffentlich oder kommerziell anbieten will, sollte vorher Apples Nutzungsbedingungen und die Musikrechte klären.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `game.js` | Spielregeln, ohne Netzwerk |
| `server.js` | Räume, Live-Updates per Server-Sent Events, Hörproben |
| `lib.js` | Songliste lesen, Titel vergleichen, Suche bei Apple |
| `public/` | Oberfläche (HTML, CSS, JavaScript ohne Framework) |
| `data/songs.txt` | Songliste |
| `data/previews.json` | Gefundene Hörproben, automatisch erzeugt |
| `scripts/fetch-previews.js` | Abgleich mit Apple |
| `test/` | Tests, Start mit `npm test` |

Der laufende Song bleibt bis zum Aufdecken auf dem Server. Auch in den Entwicklerwerkzeugen des Browsers sind Titel und Jahr vorher nicht zu sehen.
