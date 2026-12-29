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

1. **Hören:** Alle hören denselben Song.
2. **Tippen:** Alle tippen gleichzeitig auf den Platz in der Kartenreihe, an den der Song gehört. Dafür sind 30 Sekunden Zeit. Haben alle getippt, wird sofort aufgedeckt.
3. **Punkte:** Danach sieht jeder das Jahr und die Punkte. Der Song kommt in die Reihe, und es geht weiter.

| Tipp | Punkte |
| --- | --- |
| Richtiger Platz | 100 |
| Schnell und richtig | bis zu 50 extra |
| Einen Platz daneben (ab 3 Karten in der Reihe) | 40 |
| Letzter Song | alles doppelt |

Nach 10 Songs gewinnt, wer die meisten Punkte hat. Unter „Mehr Einstellungen“ gehen auch 5 oder 15 Songs. Die Reihe zeigt höchstens 4 Karten.

**Musik:** Sie läuft immer nur auf dem Gerät des Hosts, also dem Gerät, das das Spiel gestartet hat. Ist der Host länger als eine Minute weg, übernimmt jemand anderes, bis er zurückkommt.

**Andere Spielarten:** „Nacheinander“ (jeder sammelt eigene Karten) und „Nacheinander mit Chips“ stehen ebenfalls unter „Mehr Einstellungen“.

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
