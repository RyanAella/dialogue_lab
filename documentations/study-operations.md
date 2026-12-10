# Studie „Allyship & Bystander-Intervention" – Betriebsanleitung

Diese Anleitung richtet sich an alle, die an der Studie arbeiten – auch ohne
Programmierkenntnisse. Sie beschreibt, was während der Erhebung automatisch
passiert, was Testleitende beachten müssen, wie Änderungen am Studienmaterial
zu behandeln sind, wie die Daten am Ende übergeben werden und was bei Störungen
zu tun ist.

(Die einmalige technische Einrichtung auf dem Server ist nicht Teil dieser
Anleitung; sie wird von Rebecca durchgeführt.)

Inhalt:
- [Teil 1: Während der Erhebung – was passiert, was ist zu tun?](#teil-1)
- [Teil 2: Änderungen am Studienmaterial (Situationen, Prompts, Texte)](#teil-2)
- [Teil 3: Auswertung und Datenübergabe](#teil-3)
- [Teil 4: Bei Störungen](#teil-4)

---

## Teil 1: Während der Erhebung – was passiert, was ist zu tun? {#teil-1}

### Das Wichtigste zuerst: Es ist nichts manuell zu tun.

- Die App speichert jede Antwort eines Teilnehmers sofort automatisch auf dem
  Server. Stürzt der Browser ab oder schließt jemand den Tab, geht nichts
  verloren.
- Eine automatische Bewertungsroutine („Worker") läuft stündlich auf dem
  Server. Sie findet alle noch nicht bewerteten Antworten, lässt sie von der
  KI bewerten und schreibt die Bewertung (den „Score") direkt in dieselbe
  Datendatei.
- Niemand muss etwas starten, klicken oder hochladen. Die Bewertung einer
  Antwort erscheint spätestens etwa eine Stunde nach der Teilnahme.

### Der tägliche Blick (empfohlen, dauert 1 Minute)

1. Auf dem Server die Datei `dialogue_logs/score_worker.log` öffnen
   (eine einfache Textdatei, mit jedem Editor lesbar – z.B. auch über das
   Datei-Panel des Hosters im Browser).
2. Die letzte Zeile sieht etwa so aus:

   ```
   [2026-12-10T14:00:03+01:00] RUN: scored=12 failed=0 sessions=5
   ```

3. **`failed=0` ist der Normalfall** – dann ist alles gut.
4. Steht dort `failed=1` oder mehr, ist das erst einmal kein Grund zur Panik:
   Einzelne Fehlversuche werden automatisch wiederholt. Taucht der Fehler
   aber über mehrere Tage immer wieder auf oder wächst die Zahl: siehe
   Teil 4 und Rebecca informieren.

### Was Testleitende bewusst NICHT tun

- **Keine manuellen Bewertungen starten** – übernimmt der Worker vollständig.
- **Nichts am Studienmaterial ändern**, solange Teilnehmer erfasst werden:
  Situationen, Fragen, Texte und Bewertungsregeln sind das Messinstrument.
  Werden sie mitten in der Erhebung geändert, sind spätere Teilnehmer mit
  früheren nicht mehr vergleichbar. (Details siehe Teil 2.)
- **Keine Dateien auf den Server hochladen** während der Erhebung.

---

## Teil 2: Änderungen am Studienmaterial (Situationen, Prompts, Texte) {#teil-2}

### Die Grundregel: Erst einfrieren, dann niemals mehr ändern

Das Studienmaterial (Situationen, Quizfragen, Prompts, Bildschirmtexte) ist
ein **Messinstrument** – wie ein Fragebogen, der mitten in der Befragung nicht
umformuliert wird. Vor Studienbeginn wird daher ein „Schnappschuss"
dokumentiert (im Projekt-Jargon: ein „Release-Tag"). Ab diesem Zeitpunkt gilt:

> **Während Teilnehmer erfasst werden: keine Änderungen. Punkt.**

Muss etwas geändert werden (z.B. weil ein Fehler entdeckt wird), bedeutet das
immer eine bewusste Entscheidung der Studienleitung – mit dokumentiertem
Datum, damit hinterher klar ist, welche Daten mit welcher Version erhoben
wurden.

### Wenn vor oder nach der Erhebung etwas geändert werden soll

Der Ablauf ist immer derselbe und wird von Rebecca durchgeführt:

1. **Ändern im Projekt** (Situationen oder Bewertungsregeln im Projektordner).
2. **Veröffentlichen** (im Projekt: "git push") – alles Weitere läuft automatisch: die Teilnehmer-Seite und die Bewertungsregeln werden gemeinsam veröffentlicht, und der Server-Worker lädt die Bewertungsregeln bei jedem seiner Läufe frisch von der veröffentlichten Seite. Eine separate Kopie auf dem Server, die gepflegt werden müsste, gibt es nicht.
3. **Datum dokumentieren** (Version mit Datum markieren), damit die
   Datenauswertung weiß, welche Version wann galt.

**Für Testleitende heißt das:** Wenn du einen Fehler im Studienmaterial
entdeckst (Tippfehler, unklare Situation, auffällige Bewertung), melde ihn an
Rebecca – ändere nichts selbst.

### Nach der Erhebung: Bewertung nachträglich ändern (Re-Scoring)

Sollen die Bewertungsregeln **nach** Abschluss der Erhebung angepasst werden
(z.B. weil die endgültige Score-Berechnung erst jetzt festgelegt wird), ist das
unkritisch – alle Rohdaten liegen ja vor, und die Bewertung kann mit der
neuen Regel neu durchgeführt werden. Rebecca übernimmt das; es kann nichts
„kaputtgehen", sofern vorher eine Datensicherung der Server-Daten gemacht wird.

---

## Teil 3: Auswertung und Datenübergabe {#teil-3}

### Wo die Daten liegen

Alle Daten einer Teilnehmerin/eines Teilnehmers liegen in einer eigenen Datei
auf dem Server: `dialogue_logs/study_<Kennung>.json`. Jede Datei enthält:

- die Kennung der Person (Vp-Nummer) und die Gruppenzuordnung (Bedingung),
- die Reihenfolge, in der die Situationen gezeigt wurden,
- pro Situation: die gestellte Situation, die Antwort der Person, das
  KI-Feedback (falls ihre Gruppe Feedback bekommt), den Zeitpunkt,
- und nach der automatischen Bewertung: die Bewertung (Score, Typ der
  Reaktion, Einzelkriterien C1–C4).

### Was Julie für ihren Datensatz bekommt

Pro Person werden zwei Werte besonders markiert: die Bewertung der **ersten**
und der **zuletzt bearbeiteten** Situation. Bei Teilnehmern, die vorzeitig
abgebrochen haben, ist „zuletzt" die tatsächlich zuletzt bearbeitete
Situation; zusätzlich zeigt ein Kennzeichen, ob die Session vollständig war.
Julie kann die Daten entweder direkt aus den Dateien erhalten oder als
fertige Tabellendateien (CSV, in Excel öffenbar).

### Was die Bewertungsfelder bedeuten (Kurzreferenz)

- `reaktionstyp`: **A** = die diskriminierende Person wurde direkt
  angesprochen, **B** = die betroffene Person erhielt Unterstützung,
  **C** = beides, **D** = keine erkennbare Reaktion, **E** = nicht
  auswertbar.
- `score`: Punktwert der Antwort. Bei B, D und E ist er 0; bei C zählt nur
  der Teil, der sich an die diskriminierende Person richtet.
- **Wichtig:** Die Umrechnung der Einzelkriterien in den Punktwert ist
  vorläufig und muss vor dem Berichten von Ergebnissen mit der Studienleitung
  endgültig festgelegt werden.

---

## Teil 4: Bei Störungen {#teil-4}

| Was du siehst | Was es bedeutet | Was zu tun ist |
|---|---|---|
| Log-Zeile mit `failed=0` | Alles normal | Nichts |
| Log-Zeile mit `failed=1` oder mehr, einmalig | Einzelne Bewertung schlug fehl | Nichts – wird automatisch wiederholt; nächsten Tag nachsehen |
| `failed` wächst über Tage | Bewertungsaufruf schlägt dauerhaft fehl (z.B. Konto/Guthaben) | Rebecca informieren |
| Log-Zeile `ERROR: scoring prompt could not be loaded` | Bewertungsdateien auf der veröffentlichten Seite nicht erreichbar | Rebecca informieren |
| Log bleibt leer / wächst nicht | Der stündliche Aufruf kommt nicht an | Rebecca informieren (Wecker-Service prüfen) |
| Session-Datei enthält `condition: "unknown"` | Älteres Server-Setup vor Beginn der Erhebung | Nur bei Daten relevant, die vor dem Studienstart gespeichert wurden; Rebecca informieren |
| Teilnehmer meldet Probleme im Browser | Meist lokale Ursache (Internet, Gerät) | Session ggf. neu starten lassen; wenn es an der App liegt: Rebecca informieren |

**Bei allem anderen:** Rebecca informieren und die letzten Zeilen aus
`dialogue_logs/score_worker.log` als Text beilegen.

---

*Stand: 10.12.2026 · Projekt: dialogue_lab · Fragen an: Rebecca*
