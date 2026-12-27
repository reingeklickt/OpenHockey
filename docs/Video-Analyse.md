# Automatische Erkennung im Video (#55, Video III)

Ein eigener Dienst sucht in jeder Sekunde eines Videos die Personen im Bild. Der Trainerstab sieht, wann wie viele Personen im Bild sind, springt dorthin und lässt sie im Standbild einzeichnen. **Standard aus**, doppelt: Der Betreiber richtet den Dienst ein, danach erlaubt ihn der Verein unter **Video → Einstellungen**.

## Was sie kann und was nicht

- Gezählt werden alle Personen im Bild, auch Schiedsrichter, Betreuer und Zuschauer.
- Keine Namen, Gesichter oder Rückennummern, keine Zuordnung zu Spielern, keine Verfolgung von Bild zu Bild und keine Werte je Person. Das ist eine bewusste Grenze: Alles davon wäre eine Auswertung einzelner Kinder und braucht zuerst eine eigene rechtliche Prüfung (#49).
- Der **Puck** wird mit dem mitgelieferten Modell nicht erkannt. Dafür braucht es ein eigenes Modell (unten).
- Verdeckte und sehr kleine Personen fehlen oft. Geprüft ist die Erkennung bisher mit einem freien Testvideo von Fußgängern, nicht mit einem echten Eishockeyspiel.

## Lizenzen (geprüft am 26.12.2026)

| Teil | Lizenz | Entscheidung |
|---|---|---|
| YOLOX-s, Programm und Gewichte (Megvii) | Apache-2.0 | mitgeliefert (Docker lädt sie beim Bauen, Prüfsumme fest) |
| Trainingsdaten dazu (COCO) | Beschriftungen CC BY 4.0, Fotos unter den Lizenzen ihrer Urheber | liefern wir nicht aus; genutzt werden nur die veröffentlichten Gewichte |
| onnxruntime | MIT | mitgeliefert |
| Freier Eishockey-Datensatz mit Puck (HockeyAI) | Beschriftung MIT, die Bilder sind aber Ausschnitte aus Fernsehübertragungen einer Profiliga | **nicht verwendet**: Ob die Rechte an den Bildern mit übertragen sind, geht aus der Veröffentlichung nicht hervor |

Wer den Puck erkennen will, trainiert mit eigenem Material: Einwilligung aller Gefilmten für das Training, Aufnahmen aus der eigenen Halle, Ergebnis unter einer freien Lizenz.

## Einrichten (Betreiber)

Eine Grafikkarte ist nicht nötig. Gemessen mit den voreingestellten zwei Prozessorkernen: 0,15 Sekunden je Bild, eine Stunde Video also rund 10 Minuten, und unter 300 MB Arbeitsspeicher.

1. [Prüfliste Video](datenschutz/Pruefliste-Video.md) durchgehen und die Datenschutzhinweise ergänzen.
2. In `.env`:
   ```bash
   COMPOSE_PROFILES=video,video-analysis   # mit dem mitgelieferten TLS-Proxy: tls,video,video-analysis
   VIDEO_ANALYSIS_URL=http://video-analysis:8095
   VIDEO_ANALYSIS_SECRET=<Ausgabe von: openssl rand -hex 32>
   VIDEO_ANALYSIS_THREADS=2
   ```
3. `docker compose up -d --build`, dann `docker compose logs video-analysis`: „Analyse-Dienst läuft: YOLOX-s, 640x640, person“.
4. Der Admin des Vereins erlaubt die Erkennung unter **Video → Einstellungen**. Trainer starten sie danach am einzelnen Video.

**Anderer Rechner:** Der Dienst darf überall laufen, zum Beispiel auf einem Rechner mit Grafikkarte. Dann `VIDEO_ANALYSIS_URL=https://…` setzen (unverschlüsselt geht nur im Compose-Netz). Gehört der Rechner nicht dem Verein, ist sein Betreiber Auftragsverarbeiter, denn er bekommt Bilder von Kindern.

`PROVIDERS` und die `MODEL_…`-Werte unten wirken nicht über `.env`. Sie gehören in `docker-compose.override.yml` beim Dienst `video-analysis` unter `environment:`. Eine eigene Modelldatei dort zusätzlich als Volume einbinden; `MODEL_FILE` nennt den Pfad im Container.

**Grafikkarte:** `onnxruntime-node` unterstützt CUDA unter Linux. Dafür im Dockerfile das Installationsskript zulassen, dem Container die Karte geben und `PROVIDERS=cuda,cpu` setzen. Das ist nicht getestet.

**Eigenes Modell:** `MODEL_FILE`, `MODEL_NAME`, `MODEL_LICENSE` und `MODEL_LABELS` setzen. Erwartet wird der ONNX-Export von YOLOX. `MODEL_LABELS` nennt die Klassen in der Reihenfolge des Modells, erlaubt sind `person`, `player`, `goaltender`, `referee`, `puck`; ein leerer Eintrag verwirft die Klasse (z. B. `goaltender,player,,referee,puck`).

## Schnittstelle des Dienstes, Fassung 1

Der Video-Dienst `video-worker` holt die Bilder mit FFmpeg aus dem umgewandelten Video und fragt den Analyse-Dienst Bild für Bild (`apps/api/src/adapters/video-analysis.ts`). Jeder Dienst mit diesen zwei Adressen passt. Beide verlangen `Authorization: Bearer <Geheimnis>`.

- `GET /v1/model` → `{ "api": 1, "name": "…", "license": "…", "width": 640, "height": 640, "labels": ["person"] }`
- `POST /v1/detect` mit einem Bild im Format PPM (P6), höchstens so groß wie oben → `{ "detections": [{ "label": "person", "score": 0.9, "box": [links, oben, breite, höhe] }] }`, alles relativ zum Bild von 0 bis 1.

Er erfährt weder Verein noch Team, Namen oder die Stelle im Video, speichert nichts und protokolliert keine Inhalte.

## Speichern und Löschen

OpenHockey speichert je Video höchstens ein Ergebnis (`video_analyses`): Boxen je Sekunde, Modell und wer es angefordert hat. Es fällt mit dem Video, wenn der Trainerstab es löscht oder wenn der Verein die Erkennung ausschaltet. Eine laufende Erkennung bricht dann ab. Sehen kann es nur, wer im Team `video:view` hat, auch wenn das Video geteilt ist.
