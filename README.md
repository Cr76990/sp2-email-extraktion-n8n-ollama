# Lokale E-Mail-Extraktion mit n8n, Ollama und PostgreSQL

Digitale Anlage zum Bericht **Scientific Project 2** (Hochschule RheinMain).

Das Projekt implementiert einen lokalen Prototyp zur automatisierten E-Mail-Extraktion. Verglichen werden die Sprachmodelle **Llama 3.1 8B** und **Mistral 7B**. Die extrahierten Informationen werden validiert und in PostgreSQL gespeichert. Auffällige Fälle können über einen separaten Review-Workflow manuell geprüft werden.

## Projektstruktur

- `Dateien/Umgebung/` – Docker-Konfiguration und Datenbankschema
- `Dateien/Workflow/` – n8n-Workflows, Vorverarbeitung, Validierung und Systemprompt
- `Dateien/Daten_Auswertung/` – Testdaten und Auswertungen (10 Entwicklungs- und 40 Evaluationsmails)
- `Dateien/Weitere_Screenshots/` – Screenshots der Haupt- und Review-Workflows

## Hinweise

- Die Testmails sind synthetisch und ohne Personenbezug.
- Aufbau, Durchführung und Ergebnisse sind im Projektbericht (Kapitel 4–8) dokumentiert.
- Zugangsdaten und Passwörter für externe Dienste sind nicht Bestandteil der Dokumentation.
