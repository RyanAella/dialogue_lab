# Server-Download nach Anwendungsteil (`part`-Parameter)

Stand: 17.12.2026 · Ziel: `download_dialogues.php` auf kite2.site (Rebecca übernimmt; Vibe greift nicht auf `backend/` zu)

**Einsatzbereite Vorlage:** `documentations/download_dialogues.php.example`
(researcher token via GET, timing-safe, CORS-Allowlist, part-Filter, Ausgabe als
JSON-Bundle-Download). Der Code unten dient nur noch als Referenz fuer die
Filter-Logik; die Vorlage gibt ein einziges JSON-Bundle aus, das das
Forscher-Menue direkt als Download ausliefert bzw. per fetch einlesen kann.

## Hintergrund

Das Forscher-Menü (Frontend, `src/js/features/researcherMenu.js`) hat jetzt eine
Auswahl „Server-Daten herunterladen“ mit den Teilen Allyship-Studie, Simulation,
Transformation und Alle. Der Klick ruft auf:

```
download_dialogues.php?token=<Forscher-Token>&part=<allyship|simulation|transformation|all>
```

Bis der Server `part` auswertet, ignoriert PHP den Parameter einfach
(unbekannte GET-Parameter sind harmlos) und liefert wie bisher alles aus –
es bricht also nichts, wenn Frontend und Backend zu unterschiedlichen
Zeitpunkten live gehen.

## Erwartetes Verhalten (Vertrag)

| `part`            | gelieferte Dateien aus `dialogue_logs/`                       |
|-------------------|---------------------------------------------------------------|
| `allyship`        | nur `study_*.json` (Session-Dateien der Allyship-Studie)      |
| `simulation`      | Legacy-Dateien mit `metadata.mode == "SIMULATION"`            |
| `transformation`  | Legacy-Dateien mit `metadata.mode == "TRANSFORMATION"`         |
| `all` oder fehlend | alles (heutiges Verhalten, unverändert)                       |

## Vorschlag für die Implementierung

Nach der bestehenden Token-Prüfung, vor dem Einsammeln der Dateien:

```php
$part = $_GET['part'] ?? 'all';
$allowedParts = ['allyship', 'simulation', 'transformation', 'all'];
if (!in_array($part, $allowedParts, true)) {
    $part = 'all'; // unknown values fall back to the full export
}
```

Beim Einsammeln der Dateien filtern (Legacy-Dateien enthalten im JSON
`metadata.mode`; die Study-Dateien heißen `study_*.json` und haben
kein `metadata.mode` im Legacy-Format):

```php
foreach (glob($logsDir . '/*.json') as $file) {
    if ($part === 'allyship' && !str_starts_with(basename($file), 'study_')) {
        continue;
    }
    if ($part === 'simulation' || $part === 'transformation') {
        if (str_starts_with(basename($file), 'study_')) { continue; }
        $data = json_decode((string) file_get_contents($file), true);
        $mode = $data['metadata']['mode'] ?? '';
        if ($mode !== strtoupper($part)) { continue; }
    }
    // ... wie bisher in die Ausgabe/ZIP übernehmen
}
```

Vorteil des Fallbacks auf `all`: Ein Tippfehler im Frontend oder ein alter
Link kann nie zu einem leeren Export führen.

## Hinweise

- In den Legacy-Logs ist `metadata.mode` großgeschrieben
  (`"SIMULATION"`, `"TRANSFORMATION"`, siehe `EXERCISE_TYPES` in
  `src/js/core/config.js`); in den Dateinamen der ZIP-Exporte des
  Forscher-Menüs wird derselbe Wert kleingeschrieben – für den Filter hier
  zählt nur der Wert in den JSON-Dateien.
- Der Frontend-Download nutzt denselben Forscher-Token-Schutz wie bisher
  (Token via URL-Parameter). Es gibt keinen neuen Token und keine neue
  Datei; nur ein zusätzlicher, optionaler GET-Parameter.
- Smoke-Test nach dem Deploy:
  `curl "https://kite2.site/dialogue_lab/download_dialogues.php?token=…&part=allyship"`
  darf nur study-Dateien enthalten; ohne `part` muss das Ergebnis dem
  bisherigen Voll-Export entsprechen.
