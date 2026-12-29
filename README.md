# Zeitrille

Ein Musikspiel für den Browser: Ein Song läuft, und du schätzt, wann er rauskam. Jeder spielt am eigenen Handy oder Computer, verbunden über einen Einladungslink oder Code. Allein geht es auch.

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

1. **Hören:** Wer dran ist, hört einen unbekannten Song.
2. **Schätzen:** Ist er älter oder neuer als die eigenen Karten? Auf den passenden Platz tippen.
3. **Aufdecken:** Richtig, dann gehört die Karte dir. Falsch, dann gibt es keine. Danach ist die nächste Person dran.

Wer zuerst 5 Karten hat, gewinnt. Unter „Mehr Einstellungen“ gehen auch 7, 10 oder 15.

**Wo spielt ihr?** Sitzt ihr zusammen, läuft die Musik nur auf dem Handy der Person, die dran ist. Seid ihr an verschiedenen Orten, läuft sie überall.

**Mit Chips (für Fortgeschrittene):** Jeder startet mit 2 Chips. Glaubst du, dass jemand falsch liegt, setzt du 1 Chip auf den richtigen Platz und bekommst die Karte, wenn du recht hast. Titel und Interpret richtig eintippen bringt 1 Chip (höchstens 5). 1 Chip tauscht den Song, 3 Chips sichern die Karte.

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
