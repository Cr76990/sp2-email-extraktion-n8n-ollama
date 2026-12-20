// Validierung (v18) – n8n-Code-Node nach dem Ollama-Aufruf
// Aufgabe: Modellantwort (JSON) prüfen, verbindliche Vorgaben der Vorverarbeitung durchsetzen, Zusammenfassung normalisieren
// und review_status ('ok' oder 'offen') samt Gründen als Codes in review_grund setzen.

// Konfiguration
// true: weicht das Modell bei Datum, Dringlichkeit oder Kontakt von der Vorgabe ab, wird die Vorgabe eingesetzt und in review_grund vermerkt (Status bleibt 'ok');
// false: jede Abweichung setzt den Status auf 'offen'
const AUTO_KORREKTUR = true;
// true: Zusatzfelder für die Auswertung ausgeben (testset, json_gueltig, json_fehler, modell_abweichung); die Datenbank braucht dafür passende Spalten
const ZUSATZFELDER = true;
// Eingaben
// Mail mit Modellname und Prompt-Version aus dem Node "Modell festlegen"
const mail = $('Modell festlegen').item.json;
// Vorgaben (Datum, Dringlichkeit, Kontakt) und Empfängername aus dem Node "Vorverarbeitung"
const vor = $('Vorverarbeitung').item.json;
// Rohantwort des Modells (leer, wenn keine vorhanden)
const roh = $json?.message?.content ?? '';
// Gesamtdauer des Ollama-Aufrufs in Millisekunden (Ollama liefert Nanosekunden)
const dauer = $json?.total_duration ? Math.round($json.total_duration / 1e6) : 0;

// Erlaubte Kategorien
const KAT = ['Anfrage', 'Beschwerde', 'Bestellung', 'Termin', 'Sonstiges'];
// Erlaubte Dringlichkeitsstufen
const DRI = ['niedrig', 'mittel', 'hoch'];
// Zulässige Wortzahl der Zusammenfassung (Toleranz um das Prompt-Ziel von 15 bis 30 Wörtern)
const MIN_WOERTER = 8, MAX_WOERTER = 40;
// Hilfsfunktion: Text mit Leerzeichen -> Menge einzelner Wörter
const set = s => new Set(s.split(' '));

// normalisiere: bringt die Zusammenfassung in eine einheitliche Form, ohne sie zu kürzen
function normalisiere(a) {
  // Liste -> ein Text (Elemente mit Leerzeichen verbunden), sonst direkt als Text
  const t = (Array.isArray(a) ? a.join(' ') : String(a))
    // Mehrfache Leerzeichen und Zeilenumbrüche -> ein Leerzeichen
    .replace(/\s+/g, ' ')
    // Ränder trimmen
    .trim()
    // Führende Anführungszeichen, Aufzählungszeichen, Sternchen, Bindestriche und Leerzeichen entfernen
    .replace(/^["„“'•*\-\s]+/, '');
  // Text ohne Satzzeichen, Anführungszeichen und Leerzeichen am Ende
  const s = t.replace(/[.!?;:,\s"”“']+$/, '');
  // Leer bleibt leer; sonst Text + ursprüngliches Schlusszeichen (. ! ?), ohne Schlusszeichen ein Punkt
  return s ? s + (/[.!?]$/.test(t) ? t.slice(-1) : '.') : '';
}

// Hilfsfunktionen
// norm: Text vereinheitlichen (Kleinschreibung, nur Buchstaben, Ziffern und einfache Leerzeichen)
const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
// Stoppwörter, die beim Vergleich von Zusammenfassung und Betreff ignoriert werden
const STOP = set('der die das den dem des ein eine einer eines einem einen und oder zu zur zum für von mit im in am an auf über bitte absender re aw wg fwd the a of to for with and or is are bis nach dass sich wird hat ist sind informiert meldet erinnert nennt teilt');
// kern: Wörter des normalisierten Textes ohne Stoppwörter
const kern = s => norm(s).split(' ').filter(w => w && !STOP.has(w));
// woerter: alle Wörter mit mindestens zwei Buchstaben, kleingeschrieben
const woerter = s => (String(s).match(/\p{L}{2,}/gu) ?? []).map(w => w.toLowerCase());
// kk: Text ohne Leerzeichen, für den Vergleich von Kontakten
const kk = s => norm(s).replace(/ /g, '');

// kalender: true, wenn der Text das Format JJJJ-MM-TT hat und das Datum wirklich existiert
const kalender = s => {
  // Format prüfen
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  // Falsches Format -> ungültig
  if (!m) return false;
  // Datum bilden (ungültige Tage rollen in den Folgemonat über)
  const t = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  // Gültig, wenn Monat und Tag nach dem Bilden unverändert sind
  return t.getUTCMonth() === m[2] - 1 && t.getUTCDate() === +m[3];
};

// Betreff + Mailtext, normalisiert, mit Leerzeichen an den Rändern (für die Wortsuche)
const volltext = ' ' + norm(mail.betreff + ' ' + mail.text) + ' ';
// Nur die Ziffern des Mailtextes (für die Prüfung von Telefonnummern)
const ziffernText = String(mail.text ?? '').replace(/\D/g, '');
// belegt: Kontakt ist durch die Mail belegt, wenn alle seine Wörter im Volltext vorkommen
// und eine enthaltene Zifferfolge von mindestens 6 Ziffern im Mailtext steht
const belegt = k => woerter(k).every(w => volltext.includes(' ' + w + ' '))
  && (k.replace(/\D/g, '').length < 6 || ziffernText.includes(k.replace(/\D/g, '')));
// istEmpfaenger: true, wenn der Kontakt nur aus Wörtern des Empfängernamens (Anrede) besteht
const istEmpfaenger = k => {
  // Wörter des Kontakts und des Empfängernamens
  const w = woerter(k), e = norm(vor.empfaenger_name).split(' ');
  // Empfängername vorhanden und alle Kontaktwörter darin enthalten
  return !!vor.empfaenger_name && w.length > 0 && w.every(x => e.includes(x));
};

// Betreffvergleich: Synonyme (de/en) auf gemeinsame Begriffe abbilden
// Je Eintrag: [Muster mit mehreren Schreibweisen, Ersatzbegriff], z. B. "expenses|ausgaben|spesen" -> "ausgabe"
const SYN = [
  ['ausgabenmeldung(?:en)?|spesenabrechnung(?:en)?|ausgabenabrechnung(?:en)?', 'ausgabe bericht einreichung'],
  ['monatlich(?:e|en|er|es)?|monthly', 'monatlich'],
  ['expenses?|ausgaben?|spesen', 'ausgabe'],
  ['reports?|berichte?', 'bericht'],
  ['submissions?|submit(?:s|ted|ting)?|einreich\\w*|meldungen?|abgaben?', 'einreichung'],
  ['reminders?|erinnerungen?|erinnert', 'erinnerung'],
  ['orders?|bestellungen?|bestellt', 'bestellung'],
  ['meetings?|besprechungen?|sitzungen?', 'meeting'],
  ['appointments?|termine?', 'termin'],
  ['complaints?|beschwerden?', 'beschwerde'],
  ['invoices?|rechnungen?', 'rechnung']
// Muster in Regex mit Wortgrenzen umwandeln; der Ersatzbegriff wird mit Leerzeichen umgeben
].map(([p, r]) => [new RegExp('\\b(?:' + p + ')\\b', 'g'), ' ' + r + ' ']);

// sem: Begriffsmenge eines Textes: Synonyme ersetzen, in Wörter zerlegen, nur Wörter mit mehr als 2 Buchstaben ohne Stoppwörter behalten
const sem = s => new Set(SYN.reduce((t, [re, r]) => t.replace(re, r), norm(s)).split(' ').filter(w => w.length > 2 && !STOP.has(w)));

// nurBetreffInhalt: true, wenn die Zusammenfassung nur den Betreff wiederholt
function nurBetreffInhalt(z, b) {
  // Begriffsmengen von Zusammenfassung (z) und Betreff (b)
  const sz = sem(z), sb = sem(b);
  // Normalisiert identisch -> Wiederholung
  if (norm(z) === norm(b)) return true;
  // Eine Menge leer -> kein Vergleich möglich, keine Wiederholung
  if (!sz.size || !sb.size) return false;
  // Wiederholung, wenn mindestens 75 % der Betreffbegriffe in der Zusammenfassung stehen und sie weniger als 2 neue Begriffe enthält
  return [...sb].filter(w => sz.has(w)).length / sb.size >= 0.75 && [...sz].filter(w => !sb.has(w)).length < 2;
}

// Modellantwort auswerten
// Geparste Modellantwort
let d = null;
// JSON einlesen; bei ungültigem JSON bleibt d = null
try { d = JSON.parse(roh); } catch (e) {}

// hat: Antwort ist ein JSON-Objekt (kein Array, kein Text)
const hat = !!d && typeof d === 'object' && !Array.isArray(d);
// Fehlercodes; Startwert gilt, wenn kein gültiges JSON vorliegt
let fehler = ['kein_gueltiges_json'];
// Hinweise, die den Status nicht ändern (z. B. ersetzte Vorgaben)
const hinweise = [];

// Formale Prüfung der rohen Modellantwort (vor jeder Normalisierung oder Ersetzung)
// Gefundene formale Fehler
const jsonFehler = [];
// Kein JSON
if (d === null) jsonFehler.push('kein_json');
// JSON, aber kein Objekt
else if (!hat) jsonFehler.push('kein_objekt');
else {
  // Pflichtfelder und erlaubter Datentyp je Feld
  const TYP = { kategorie: v => typeof v === 'string', anliegen: v => typeof v === 'string', datum: v => v === null || typeof v === 'string',
                dringlichkeit: v => typeof v === 'string', kontakt: v => v === null || typeof v === 'string' };
  // Jedes Pflichtfeld prüfen:
  for (const [f, ok] of Object.entries(TYP)) {
    // Feld fehlt
    if (!(f in d)) jsonFehler.push('pflichtfeld_fehlt:' + f);
    // Falscher Datentyp
    else if (!ok(d[f])) jsonFehler.push('datentyp:' + f);
  }
  // datum oder kontakt als Text "null" statt echtem JSON-null
  for (const f of ['datum', 'kontakt']) if (typeof d[f] === 'string' && /^\s*null\s*$/i.test(d[f])) jsonFehler.push('null_als_text:' + f);
  // Felder, die nicht zum Schema gehören
  for (const f of Object.keys(d)) if (!(f in TYP)) jsonFehler.push('unbekanntes_feld:' + f);
}

// Fehlerart der Modellwerte gegenüber der Vorgabe: fehlend (Vorgabe vorhanden, Modell null), halluziniert (Vorgabe null, Modell nennt Wert), falsch (beide vorhanden, aber verschieden)
// Gefundene Abweichungen
const abweichung = [];
// Nur bei gültigem JSON-Objekt
if (hat) {
  // Datum, Dringlichkeit und Kontakt jeweils gegen die Vorgabe der Vorverarbeitung prüfen
  for (const [feld, soll] of [['datum', vor.datum_vorgabe], ['dringlichkeit', vor.dringlichkeit_vorgabe], ['kontakt', vor.kontakt_vorgabe]]) {
    // ist = Modellwert, vorgabe = Sollwert (jeweils null, falls leer)
    const ist = d[feld] ?? null, vorgabe = soll ?? null;
    // Übereinstimmung (beim Kontakt auch bei anderer Schreibweise) -> keine Abweichung
    if (ist === vorgabe || (feld === 'kontakt' && typeof ist === 'string' && vorgabe !== null && kk(ist) === kk(vorgabe))) continue;
    // Abweichung als "feld:art" vermerken
    abweichung.push(feld + ':' + (ist === null ? 'fehlend' : vorgabe === null ? 'halluziniert' : 'falsch'));
  }
}

// Prüfung und Korrektur bei gültigem JSON-Objekt
if (hat) {
  // Zusammenfassung normalisieren (Liste oder Text)
  if (typeof d.anliegen === 'string' || Array.isArray(d.anliegen)) d.anliegen = normalisiere(d.anliegen);

  // Automatische Korrektur: Modellwerte für Datum, Dringlichkeit und Kontakt durch die Vorgaben ersetzen
  // Nur wenn AUTO_KORREKTUR eingeschaltet ist
  if (AUTO_KORREKTUR) {
    // Jeweils Feld, Vorgabe und Hinweiscode
    for (const [feld, soll, code] of [['datum', vor.datum_vorgabe, 'datum_ersetzt'], ['dringlichkeit', vor.dringlichkeit_vorgabe, 'dringlichkeit_ersetzt'], ['kontakt', vor.kontakt_vorgabe, 'kontakt_ersetzt']]) {
      // ist = Modellwert, vorgabe = Sollwert
      const ist = d[feld] ?? null, vorgabe = soll ?? null;
      // Weicht das Modell ab (beim Kontakt nicht nur in der Schreibweise), Hinweis mit dem Modellwert in review_grund vermerken
      if (ist !== vorgabe && !(feld === 'kontakt' && typeof ist === 'string' && vorgabe !== null && kk(ist) === kk(vorgabe))) hinweise.push(`${code} (Modell: ${JSON.stringify(ist)})`);
      // Vorgabe einsetzen
      d[feld] = vorgabe;
    }
  }

  // Datum nach der Korrektur
  const dat = d.datum ?? null;
  // Kontakt nach der Korrektur
  const k = d.kontakt ?? null;

  // Harte Prüfungen; jeder Eintrag liefert einen Fehlercode oder false
  fehler = [
    // Kategorie: fehlt oder nicht in der erlaubten Liste
    !d.kategorie ? 'kategorie_fehlt' : !KAT.includes(d.kategorie) && 'kategorie_ungueltig',

    // Datum: kein gültiges Kalenderdatum
    // sonst Abweichung von der Vorgabe: fehlt (Modell null), unbelegt (keine Vorgabe) oder abweichend
    dat != null && !kalender(String(dat)) ? 'datum_ungueltig'
      : dat !== vor.datum_vorgabe && (dat == null ? 'datum_fehlt' : vor.datum_vorgabe == null ? 'datum_unbelegt' : 'datum_abweichung'),

    // Dringlichkeit: ungültiger Wert
    // sonst Abweichung von der Vorgabe
    !DRI.includes(d.dringlichkeit) ? 'dringlichkeit_ungueltig'
      : d.dringlichkeit !== vor.dringlichkeit_vorgabe && 'dringlichkeit_abweichung',

    // Kontakt: kein Wert, aber Vorgabe vorhanden -> fehlt
    // sonst: Wert ist kein Text -> Typfehler
    k == null ? vor.kontakt_vorgabe != null && 'kontakt_fehlt'
      : typeof k !== 'string' ? 'kontakt_typ'
      // nicht in der Mail belegt (erfunden)
      : !belegt(k) ? 'kontakt_unbelegt'
      // entspricht dem Empfänger aus der Anrede
      : istEmpfaenger(k) ? 'kontakt_empfaenger'
      // weicht von der Vorgabe ab
      : kk(k) !== kk(vor.kontakt_vorgabe) && 'kontakt_abweichung',

    // Zusammenfassung: leer (nach Entfernen der Stoppwörter)
    typeof d.anliegen !== 'string' || !kern(d.anliegen).length ? 'zusammenfassung_leer'
      // enthält einen bekannten Vorlagensatz statt Mail-Inhalt
      : /meldet eine bei ihm aufgetretene störung.*verlangt ursachenklärung.*technischen ansprechpartner/is.test(d.anliegen) ? 'zusammenfassung_vorlageninhalt'
      // wiederholt nur den Betreff
      : nurBetreffInhalt(d.anliegen, mail.betreff) ? 'zusammenfassung_betreff'
      // zu lang (mehr als MAX_WOERTER Wörter)
      : d.anliegen.split(' ').length > MAX_WOERTER ? 'zusammenfassung_lang'
      // zu kurz (weniger als MIN_WOERTER Wörter)
      : d.anliegen.split(' ').length < MIN_WOERTER && 'zusammenfassung_kurz'
  // Leere Einträge (false) entfernen
  ].filter(Boolean);
}

// Ausgabe des Nodes
return {
  json: {
    // Mail-Daten
    message_id: mail.message_id,
    absender: mail.absender,
    betreff: mail.betreff,
    text: mail.text,
    empfangen_am: mail.empfangen_am,
    modell: mail.modell,
    prompt_version: mail.prompt_version,
    // Zusatzfelder für die Auswertung (nur bei ZUSATZFELDER = true): Testset, gültiges JSON, formale Fehler, Fehlerart gegenüber der Vorgabe
    ...(ZUSATZFELDER ? { testset: mail.testset ?? vor.testset ?? '', json_gueltig: d !== null && hat, json_fehler: jsonFehler.join('; '), modell_abweichung: abweichung.join('; ') } : {}),

    // Modellvorschlag (bleibt auch bei Status 'offen' erhalten)
    // Kategorie des Modells
    kategorie: hat ? String(d.kategorie ?? '') : '',
    // Zusammenfassung (normalisiert)
    zusammenfassung: hat && typeof d.anliegen === 'string' ? d.anliegen : '',
    // Alle Felder als JSON-Text (nach der Korrektur)
    felder: JSON.stringify(hat ? { anliegen: d.anliegen ?? null, datum: d.datum ?? null, dringlichkeit: d.dringlichkeit ?? null, kontakt: d.kontakt ?? null } : {}),

    // Rohantwort des Modells
    rohantwort: roh,
    // Dauer in Millisekunden
    dauer_ms: dauer,
    // Status: 'offen' bei mindestens einem Fehler, sonst 'ok'
    review_status: fehler.length ? 'offen' : 'ok',
    // Gründe: Fehlercodes und Hinweise
    review_grund: [...fehler, ...hinweise].join('; ')
  }
};