# Lokale E-Mail-Extraktion mit n8n, Ollama und PostgreSQL

Digitale Anlage zum Bericht **Scientific Project 2** (Hochschule RheinMain). Ein lokaler Prototyp liest E-Mails aus einem Testpostfach, lässt ein Sprachmodell strukturierte Angaben extrahieren und speichert sie in PostgreSQL. Verglichen werden **Llama 3.1 8B** und **Mistral 7B**. Alles läuft lokal.

Extrahiert werden Kategorie, Zusammenfassung, Datum, Dringlichkeit und Kontakt. Eine Validierung prüft jede Antwort; auffällige Fälle werden in einem eigenen Review-Workflow von Hand geprüft.

Aufbau, Anleitung zum Nachbauen und Ergebnisse stehen im Bericht (Kapitel 4 bis 8).

## Inhalt

```
umgebung/
  docker-compose.yml                    Container-Stack
  init.sql                              Datenbankschema
workflow/
  Workflow.json                         n8n-Workflows (Haupt- und Review-Workflow)
  Vorverarbeitung_v18.js                Code-Node: baut den Prompt
  Validierung_v18.js                    Code-Node: prüft die Antwort
  systemprompt_v18.txt                  Systemprompt (v18)
auswertung/
  Auswertung_10_Mails.xlsx              10 Entwicklungsmails mit Ground Truth und Auswertung
  Auswertung_40_Mails.xlsx              40 Evaluationsmails mit Ground Truth und Auswertung
  mail_Extraktion_10_Mails.csv          Rohexport der 10 Entwicklungsmails
  mail_Extraktion_40_Mails.csv          Rohexport der 40 Evaluationsmails
```

## Testdaten

Die 50 Testmails sind synthetisch und ohne Personenbezug (10 für die Entwicklung, 40 für die Evaluation). Die Mailtexte stehen in der Spalte `originaltext` der CSV-Dateien, die Ground Truth im Blatt `Ground_Truth` der Excel-Dateien.

## Hinweise

- Das Repository enthält keine Zugangsdaten.
- Prompt und Code wurden nach Beginn der Evaluation inhaltlich nicht geändert, es wurden nur Kommentare angepasst.
