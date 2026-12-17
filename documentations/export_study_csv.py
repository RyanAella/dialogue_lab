#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
export_study_csv.py - Datenblatt-Export fuer die Allyship-Studie.

Liest alle study_*.json Session-Dateien aus einem Ordner (z.B. ein
Download von kite2.site: dialogue_logs/) und erzeugt eine CSV im
Wide-Format: 1 Person (Session) pro Zeile, pro Situation Spalten
fuer Antwort, Typ, Score (C1-C4/Total) und Feedback.

Nur Python-Standardbibliothek (json/csv/glob), keine Pakete noetig.

Aufruf:
    python export_study_csv.py <ordner_mit_study_jsons> [-o ausgabe.csv]
                              [--exclude-test] [--latest-per-vp]

Optionen:
    -o, --output       Ziel-CSV (Standard: study_export.csv im aktuellen Ordner)
    --exclude-test     Sessionen mit vp_id beginnend mit TEST_ weglassen
    --latest-per-vp    Pro vp_id nur die juengste Session behalten
                       (Standard: eine Zeile pro Session-Datei)

Bedingungs-Mapping (Version 01/02/03) siehe CONDITION_MAP unten.
"""

import argparse
import csv
import glob
import json
import os
import sys

# Version-Codes fuer die Studie (bei Bedarf hier anpassen)
CONDITION_MAP = {
    "study": "01",
    "study-nofeedback": "02",
    "practice": "03",
    # Unbekannte Bedingungen landen als Klartext in der Spalte
}

MAX_POSITIONS = 12  # max. Situationen/Fragen pro Session (6 Szenarien bzw. Quiz)


def load_sessions(folder):
    files = sorted(glob.glob(os.path.join(folder, "study_*.json")))
    sessions = []
    for path in files:
        try:
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError) as err:
            print("WARNUNG: {} uebersprungen ({})".format(os.path.basename(path), err),
                  file=sys.stderr)
            continue
        if not isinstance(data, dict) or "records" not in data:
            continue
        data["_source_file"] = os.path.basename(path)
        sessions.append(data)
    return sessions


def score_fields(record):
    """Score-Spalten aus einem Record (vom score_worker.php geschrieben)."""
    def get(key):
        value = record.get(key)
        return "" if value is None else value
    return {
        "typ": get("reaktionstyp"),
        "c1": get("c1"),
        "c2": get("c2"),
        "c3": get("c3"),
        "c4": get("c4"),
        "score": get("score"),
    }


def session_sort_key(session):
    return str(session.get("started_at") or session.get("_source_file") or "")


def build_rows(sessions, exclude_test, latest_per_vp):
    if exclude_test:
        sessions = [s for s in sessions
                    if not str(s.get("vp_id") or "").upper().startswith("TEST_")]
    if latest_per_vp:
        latest = {}
        for s in sorted(sessions, key=session_sort_key):
            latest[str(s.get("vp_id") or s.get("_source_file"))] = s
        sessions = list(latest.values())
    sessions.sort(key=session_sort_key)

    rows = []
    for s in sessions:
        condition = str(s.get("condition") or "")
        row = {
            "vp_id": s.get("vp_id") or "",
            "session_id": s.get("session_id") or "",
            "version": CONDITION_MAP.get(condition, condition or ""),
            "condition_fallback": "ja" if s.get("condition_fallback") else "nein",
            "started_at": s.get("started_at") or "",
            "completed_at": s.get("completed_at") or "",
            "completion_code": s.get("completion_code") or "",
        }
        records = s.get("records") or []
        for pos, rec in enumerate(records[:MAX_POSITIONS], start=1):
            prefix = "s{}".format(pos)
            row[prefix + "_situation"] = rec.get("situation_id") or ""
            row[prefix + "_kategorie"] = rec.get("category") or ""
            row[prefix + "_antwort"] = rec.get("response") or ""
            for key, value in score_fields(rec).items():
                row[prefix + "_" + key] = value
            row[prefix + "_feedback"] = rec.get("evaluation") or ""
            row[prefix + "_zeitstempel"] = rec.get("timestamp") or ""
        # Leerspalten auffuellen, damit alle Zeilen gleich lang sind
        for pos in range(len(records) + 1, MAX_POSITIONS + 1):
            prefix = "s{}".format(pos)
            for suffix in ("situation", "kategorie", "antwort", "typ", "c1", "c2",
                           "c3", "c4", "score", "feedback", "zeitstempel"):
                row[prefix + "_" + suffix] = ""
        row["anzahl_antworten"] = len(records)
        rows.append(row)
    return rows


def main():
    parser = argparse.ArgumentParser(description="Allyship-Studie -> Wide-CSV")
    parser.add_argument("folder", help="Ordner mit study_*.json Dateien")
    parser.add_argument("-o", "--output", default="study_export.csv")
    parser.add_argument("--exclude-test", action="store_true")
    parser.add_argument("--latest-per-vp", action="store_true")
    args = parser.parse_args()

    if not os.path.isdir(args.folder):
        parser.error("Ordner nicht gefunden: " + args.folder)

    sessions = load_sessions(args.folder)
    if not sessions:
        print("Keine lesbaren study_*.json Dateien in {} gefunden.".format(args.folder),
              file=sys.stderr)
        return 1

    rows = build_rows(sessions, args.exclude_test, args.latest_per_vp)

    fieldnames = list(rows[0].keys())
    with open(args.output, "w", newline="", encoding="utf-8-sig") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames, delimiter=";")
        writer.writeheader()
        writer.writerows(rows)

    print("{} Sessionen, {} Zeilen -> {}".format(
        len(sessions), len(rows), args.output))
    return 0


if __name__ == "__main__":
    sys.exit(main())
