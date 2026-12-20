-- init.sql - Datenbankschema fuer die Mail-Verarbeitung
-- Wird von PostgreSQL nur beim ERSTEN Start mit leerem Volume ausgefuehrt.

-- Eingehende Mails
CREATE TABLE IF NOT EXISTS mails (
    id            SERIAL PRIMARY KEY,
    message_id    TEXT UNIQUE NOT NULL,          -- eindeutige Mail-ID (verhindert Doppelverarbeitung)
    absender      TEXT,
    betreff       TEXT,
    text          TEXT,
    empfangen_am  TIMESTAMPTZ,
    status        TEXT NOT NULL DEFAULT 'neu',   -- neu | verarbeitet | fehler
    erstellt_am   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ergebnisse der lokalen KI (pro Mail, Modell und Prompt-Version)
CREATE TABLE IF NOT EXISTS extraktionen (
    id               SERIAL PRIMARY KEY,
    mail_id          INT NOT NULL REFERENCES mails(id) ON DELETE CASCADE,
    modell           TEXT NOT NULL,              -- z.B. llama3.1:8b
    prompt_version   TEXT,
    kategorie        TEXT,
    zusammenfassung  TEXT,
    felder           JSONB,                      -- extrahierte Felder als JSON
    rohantwort       TEXT,                       -- unveraenderte Modellantwort
    dauer_ms         INT,
    review_status    TEXT NOT NULL DEFAULT 'offen',  -- ok | offen | geprüft
    review_korrektur JSONB,
    review_grund     TEXT,                       -- Fehlercodes/Hinweise, z.B. zusammenfassung_betreff, datum_ersetzt
    erstellt_am      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_extraktionen_mail   ON extraktionen (mail_id);
CREATE INDEX IF NOT EXISTS idx_extraktionen_modell ON extraktionen (modell);
