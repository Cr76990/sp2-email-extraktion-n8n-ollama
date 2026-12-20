// Vorverarbeitung (v18) – n8n-Code-Node
// Aufgabe: Mail einlesen und bereinigen, Datum / Dringlichkeit / Kontakt per Regeln als verbindliche Vorgabe berechnen und System- und User-Prompt für das Modell bauen.
// Ausgabe: ein Objekt mit Mail-Daten, den drei Vorgaben, dem Empfängernamen und beiden Prompts (weiter an Ollama und an die Validierung).

// Kennzeichnung des Testsets; wird an die Validierung weitergereicht (Zusatzfeld, nicht in der Datenbank gespeichert) für Evaluation
const TESTSET = 'evaluation_40';
// Eingabedaten des vorherigen Nodes
const j = $json;
// true, wenn die Mail schon im Zielformat vorliegt (message_id vorhanden), false bei rohem IMAP-Format
const direkt = Boolean(j.message_id);
// Absenderfeld des IMAP-Formats (String oder Objekt)
const f = j.from;

// HTML -> Text: style-/script-Blöcke entfernen, Zeilenumbrüche bei <br> und Blockende-Tags erhalten (für die Signaturerkennung), übrige Tags entfernen, Entities dekodieren
const ENTITIES = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
const htmlZuText = h => String(h || '')
  .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6]|table|ul|ol|blockquote)>/gi, '\n')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(nbsp|lt|gt|quot|apos|auml|ouml|uuml|Auml|Ouml|Uuml|szlig);/g, (_, n) => ENTITIES[n])
  .replace(/&amp;/g, '&')
  // Leerzeichen um Zeilenumbrüche entfernen
  .replace(/[ \t]*\n[ \t]*/g, '\n');

// 1. Mail-Daten einlesen
// Absender: direkt übernehmen, sonst aus "from" (String, text oder erste Adresse)
let absender = direkt ? j.absender : typeof f === 'string' ? f : (f?.text || f?.value?.[0]?.address || '');
// Betreff: direkt übernehmen, sonst aus "subject"
const betreff = direkt ? j.betreff : (j.subject || '');
// Text: direkt übernehmen, sonst Klartext; bei reinem HTML werden style-/script-Blöcke und Tags entfernt und &nbsp; / &amp; ersetzt
let text = direkt ? j.text : (j.text || j.textPlain || htmlZuText(j.html || j.textHtml));
// Message-ID: direkt übernehmen, sonst aus den Headern, zuletzt ersatzweise aus Absender, Betreff und Datum gebildet
const messageId = direkt ? j.message_id : (j.messageId || j.headers?.['message-id'] || (absender + '|' + betreff + '|' + j.date));
// Empfangsdatum der Mail
const empfangen = direkt ? j.empfangen_am : j.date;

// Absender auf die reine E-Mail-Adresse reduzieren; wird keine gefunden, bleibt der Wert unverändert
absender = String(absender || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? absender;

// 2. Text bereinigen
// Zitierte Zeilen (beginnen mit ">") löschen, Leerzeichen/Tabs zusammenfassen, mehr als zwei Zeilenumbrüche auf zwei reduzieren, Ränder trimmen
text = String(text || '').replace(/^>.*$/gm, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
// Voller bereinigter Text (ungekürzt): Grundlage für Datum und Dringlichkeit
const textVoll = text;
// Merker, ob der Text länger als 2000 Zeichen ist
const gekuerzt = text.length > 2000;
// Bei langen Texten nur die ersten 1200 und die letzten 800 Zeichen behalten; die Auslassung wird mit […] markiert
if (gekuerzt) text = text.slice(0, 1200) + '\n\n[…]\n\n' + text.slice(-800);

// 3. Empfangsdatum als Bezugsdatum aufbereiten
// Empfangsdatum als ISO-String (bleibt leer, wenn nicht lesbar)
let iso = '';
// Umwandlung in ISO-Format; ein ungültiges Datum wird ignoriert
try { if (empfangen) iso = new Date(empfangen).toISOString(); } catch (e) {}
// Jahr, Monat, Tag aus dem Empfangsdatum lesen (zuerst aus dem Originalwert, sonst aus dem ISO-String)
const bm = String(empfangen || '').match(/^(\d{4})-(\d{2})-(\d{2})/) || iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
// basis = Empfangstag (UTC, 00:00 Uhr) als Ausgangspunkt für alle relativen Datumsangaben; null, wenn kein Datum lesbar
const basis = bm ? new Date(Date.UTC(+bm[1], +bm[2] - 1, +bm[3])) : null;

// 4. Datumsvorgabe: frühestes Datum ab dem Empfangstag aus Betreff und Text
// Wochentagsnamen (de/en) -> Nummer (Sonntag = 0 bis Samstag = 6)
const TAGE = {
  sonntag: 0, sunday: 0, montag: 1, monday: 1, dienstag: 2, tuesday: 2, mittwoch: 3, wednesday: 3,
  donnerstag: 4, thursday: 4, freitag: 5, friday: 5, samstag: 6, saturday: 6
};
// Monatsnamen (de/en) -> Monatsnummer (Januar = 0 bis Dezember = 11)
const MONATE = {};
// englische Monatsnamen eintragen
'january february march april may june july august september october november december'.split(' ').forEach((n, i) => { MONATE[n] = i; });
// deutsche Monatsnamen eintragen
'januar februar märz april mai juni juli august september oktober november dezember'.split(' ').forEach((n, i) => { MONATE[n] = i; });
// zusätzliche Schreibweise "maerz"
MONATE.maerz = 2;
// Regex-Alternative aus allen Monatsnamen
const MON = Object.keys(MONATE).join('|');
// Regex-Alternative aus allen Wochentagsnamen
const WT = Object.keys(TAGE).join('|');
// Zahlwörter 1 bis 10 (deutsch), z. B. für "in drei Tagen"
const ZAHLEN = { einem: 1, einer: 1, ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 };

// Datum -> Text "JJJJ-MM-TT"
const fmt = d => d.toISOString().slice(0, 10);
// Datum + n Tage
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
// Datum aus Jahr, Monat, Tag bilden; null, wenn es nicht existiert (z. B. 31.02.)
const gueltig = (y, m, d) => {
  const k = new Date(Date.UTC(y, m - 1, d));
  return k.getUTCFullYear() === y && k.getUTCMonth() === m - 1 && k.getUTCDate() === d ? k : null;
};
// Kandidatenliste für die Datumsvorgabe
const kand = [];
// Kandidat hinzufügen, wenn es ein gültiges Datum ist und nicht vor dem Empfangstag liegt
const add = d => { if (d && !isNaN(d) && fmt(d) >= fmt(basis)) kand.push(fmt(d)); };

// Datumssuche nur, wenn der Empfangstag bekannt ist
if (basis) {
  // Suchtext: Betreff + Text, kleingeschrieben
  const inhalt = `${betreff}\n${textVoll}`.toLowerCase();
  // Wochentag des Empfangstags (Sonntag = 0)
  const wtBasis = basis.getUTCDay();
  // Abstand des Empfangstags zum Montag der Woche (Montag = 0 bis Sonntag = 6)
  const off = (wtBasis + 6) % 7;
  // Empfangstag + n Tage
  const T = n => addDays(basis, n);
  // nextWeekday: Datum des Wochentags wt. Mit "kommenden/coming" oder ohne Präfix das nächste Vorkommen
  // (derselbe Wochentag wie heute = in 7 Tagen); mit "nächsten/next" der Wochentag in der Folgewoche
  const nextWeekday = (wt, praefix) => T(/^(?:kommenden|coming)$/.test(praefix) ? (wt - wtBasis + 6) % 7 + 1 : praefix ? 7 - off + (wt + 6) % 7 : ((wt - wtBasis + 7) % 7 || 7));
  // arbeitstage: Datum nach n Arbeitstagen (Samstag und Sonntag zählen nicht)
  const arbeitstage = n => { let d = basis; for (let z = 0; z < n;) { d = addDays(d, 1); if (d.getUTCDay() % 6) z++; } return d; };
  // Jahr des Empfangstags
  const Y = basis.getUTCFullYear();

  // Relative Angaben: je Eintrag [Regex für den Suchtext, berechnetes Datum]; bei einem Treffer wird das Datum Kandidat
  for (const [re, d] of [
    // "morgen" / "tomorrow" (nicht in "guten Morgen", "heute Morgen" usw.) -> +1 Tag
    [/(?<!guten\s)(?<!heute\s)(?<!gestern\s)(?<!am\s)(?<!jeden\s)(?<!diesen\s)\bmorgen\b|(?<!after\s)\btomorrow\b/, T(1)],
    // "übermorgen" / "day after tomorrow" -> +2 Tage
    [/(?<![a-zäöüß])übermorgen(?![a-zäöüß])|\bday after tomorrow\b/, T(2)],
    // "innerhalb von 24 Stunden" -> +1 Tag
    [/innerhalb\s+(?:von\s+)?24\s+stunden|within\s+24\s+hours/, T(1)],
    // "innerhalb einer Woche" -> +7 Tage
    [/innerhalb\s+(?:von\s+)?(?:einer|1)\s+woche|within\s+(?:one|a)\s+week/, T(7)],
    // "Ende dieser Woche" -> Freitag der laufenden Woche (ab Samstag der Freitag der Folgewoche)
    [/\bende\s+(?:dieser|der)\s+woche\b|\bend of (?:this |the )?week\b/, T(off > 4 ? 11 - off : 4 - off)],
    // "Anfang nächster Woche" -> Montag der Folgewoche
    [/\banfang\s+(?:der\s+)?(?:nächste[rn]|kommende[rn])\s+woche\b/, T(7 - off)],
    // "Mitte nächster Woche" -> Mittwoch der Folgewoche
    [/\bmitte\s+(?:der\s+)?(?:nächste[rn]|kommende[rn])\s+woche\b/, T(9 - off)],
    // "Ende nächster Woche" -> Freitag der Folgewoche
    [/\bende\s+(?:der\s+)?(?:nächste[rn]|kommende[rn])\s+woche\b/, T(11 - off)],
    // "Anfang/Beginn des nächsten Monats" -> 1. Tag des Folgemonats
    [/\b(?:anfang|beginn)\s+(?:des\s+)?(?:nächsten|kommenden)\s+monats\b|\b(?:beginning|start)\s+of\s+(?:the\s+)?next\s+month\b/, new Date(Date.UTC(Y, basis.getUTCMonth() + 1, 1))],
    // "Monatsende" -> letzter Tag des laufenden Monats
    [/\bmonatsende\b|\bende des monats\b|\bend of (?:this |the )?month\b/, new Date(Date.UTC(Y, basis.getUTCMonth() + 1, 0))],
    // "Jahresende" -> 31.12. des laufenden Jahres
    [/\bjahresende\b|\bende des jahres\b|\bend of (?:this |the )?year\b/, new Date(Date.UTC(Y, 11, 31))]
  // Jeden Regex auf den Suchtext anwenden und bei Treffer das Datum als Kandidat eintragen
  ]) if (re.test(inhalt)) add(d);

  // "in 3 Tagen" / "in 5 days": Anzahl Tage ab Empfangstag
  // Sucht "in <Zahl oder Zahlwort> Tag(en)" bzw. "in <Zahl> days"
  const tm = inhalt.match(new RegExp('\\bin\\s+(\\d+|' + Object.keys(ZAHLEN).join('|') + ')\\s+tagen?\\b|\\bin\\s+(\\d+)\\s+days?\\b'));
  // Bei Treffer:
  if (tm) {
    // Zahl bzw. Zahlwort in eine Zahl umwandeln
    const w = tm[1] || tm[2], n = ZAHLEN[w] ?? Number(w);
    // nur 1 bis 365 Tage zulassen
    if (n > 0 && n <= 365) add(T(n));
  }

  // Fristen in Arbeitstagen ("innerhalb von drei Arbeitstagen", "within two business days")
  // Nur kurze Fristen bis 3 Arbeitstage zählen; längere Angaben sind meist ein Bearbeitungsziel des Absenders, kein Termin
  const MAX_AT = 3;
  // Zahlwörter 1 bis 10 (englisch)
  const ZAHLEN_EN = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  // Sucht "innerhalb/within" + Zahl oder Zahlwort + Arbeitstage/Werktage/working days/business days
  const at = inhalt.match(new RegExp('(?:innerhalb|within)\\s+(?:von\\s+|der\\s+|des\\s+|the\\s+)*(?:nächsten\\s+|next\\s+)?(\\d+|' + Object.keys(ZAHLEN).join('|') + '|' + Object.keys(ZAHLEN_EN).join('|') + ')\\s+(?:arbeitstage[n]?|werktage[n]?|working\\s+days?|business\\s+days?)\\b'));
  // Bei Treffer:
  if (at) {
    // Zahl bzw. Zahlwort (de/en) in eine Zahl umwandeln
    const n = ZAHLEN[at[1]] ?? ZAHLEN_EN[at[1]] ?? Number(at[1]);
    // nur Fristen bis MAX_AT Arbeitstage als Kandidat eintragen
    if (n > 0 && n <= MAX_AT) add(arbeitstage(n));
  }

  // Konkrete Datumsangaben
  // Erkennt "[Wochentag,] [den] 12. Dezember [2026]" und "December 12[th][, 2026]"
  // Gruppen: 1 Wochentag, 2 Tag, 3 Monat, 4 Jahr (erste Schreibweise) bzw. 5 Monat, 6 Tag, 7 Jahr (zweite Schreibweise)
  const datumsRegex = new RegExp(
    '\\b(?:(' + WT + '),?\\s+(?:den\\s+)?)?(\\d{1,2})(?:st|nd|rd|th)?\\.?\\s+(' + MON + ')(?:\\s*,?\\s*(\\d{4}))?\\b|' +
    '\\b(' + MON + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b', 'gi');

  // datumHinzu: prüft Tag/Monat (optional Jahr und Wochentag) und trägt das Datum als Kandidat ein
  // Ohne Jahresangabe zählt das nächste Vorkommen ab dem Empfangstag; kürzlich Vergangenes (unter 183 Tage) wird ignoriert
  const datumHinzu = (tag, mon, jahr, wochentag) => {
    // Mit Jahr: nur dieses Jahr; ohne Jahr: Empfangsjahr bis zwei Jahre danach
    for (let y = jahr ?? Y; y <= (jahr ?? Y + 2); y++) {
      // Datum bilden
      const k = new Date(Date.UTC(y, mon, tag));
      // Datum existiert nicht (z. B. 31. April) -> überspringen
      if (k.getUTCDate() !== tag || k.getUTCMonth() !== mon) continue;
      // Genannter Wochentag passt nicht zum Datum -> überspringen
      if (wochentag !== undefined && k.getUTCDay() !== wochentag) continue;
      // Datum liegt am oder nach dem Empfangstag -> Kandidat eintragen und Suche beenden
      if (k >= basis) { add(k); break; }
      // Ohne Jahr und erst kürzlich vergangen -> nicht ins nächste Jahr springen, Suche beenden
      if (!jahr && basis - k < 183 * 86400000) break;
    }
  };

  // Alle Treffer der Datumsregex auswerten
  for (const m of inhalt.matchAll(datumsRegex)) {
    // true bei Schreibweise "Tag Monat", false bei "Monat Tag"
    const a = m[2] !== undefined;
    // Tag
    const tag = Number(a ? m[2] : m[6]);
    // Monatsnummer
    const mon = MONATE[(a ? m[3] : m[5]).toLowerCase()];
    // Jahr oder null
    const jahr = Number(a ? m[4] : m[7]) || null;
    // Unbekannter Monat oder Tag außerhalb 1 bis 31 -> überspringen
    if (mon === undefined || tag < 1 || tag > 31) continue;
    // Datum eintragen (ein genannter Wochentag dient zur Kontrolle)
    datumHinzu(tag, mon, jahr, a && m[1] ? TAGE[m[1].toLowerCase()] : undefined);
  }

  // Aufzählungen mit gemeinsamem Monat: "9. oder 11. Dezember", "8., 9. und 10. Dezember"
  // Gruppe 1: vorangestellte Tage mit Trennwort, Gruppe 2: letzter Tag, Gruppe 3: Monat, Gruppe 4: Jahr
  for (const m of inhalt.matchAll(new RegExp('((?:\\d{1,2}(?:st|nd|rd|th)?\\.?\\s*(?:,|und|oder|and|or|bis|to|[-–/])\\s*)+)(\\d{1,2})(?:st|nd|rd|th)?\\.?\\s+(' + MON + ')(?:\\s*,?\\s*(\\d{4}))?\\b', 'g'))) {
    // Jeden vorangestellten Tag (der letzte ist oben schon erfasst) als Datum eintragen
    for (const tag of m[1].match(/\d{1,2}/g).map(Number)) if (tag >= 1 && tag <= 31) datumHinzu(tag, MONATE[m[3]], Number(m[4]) || null);
  }

  // Format TT.MM.JJJJ (auch mit "/" oder "-")
  for (const m of inhalt.matchAll(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})\b/g)) add(gueltig(+m[3], +m[2], +m[1]));
  // Format JJJJ-MM-TT
  for (const m of inhalt.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(gueltig(+m[1], +m[2], +m[3]));
  // Format TT.MM. ohne Jahr, nur nach am / bis / zum / ab / vom / den / spätestens
  for (const m of inhalt.matchAll(/\b(?:am|bis|zum|ab|vom|den|spätestens)\s+(\d{1,2})\.(\d{1,2})\.(?!\d)/g)) {
    // Datum im Empfangsjahr
    const k = gueltig(Y, +m[2], +m[1]);
    // Erst kürzlich vergangen (unter 183 Tage) -> ignorieren
    if (k && k < basis && basis - k < 183 * 86400000) continue;
    // Sonst Datum im Empfangsjahr, falls nicht vergangen, andernfalls im Folgejahr
    add(k && k >= basis ? k : gueltig(Y + 1, +m[2], +m[1]));
  }

  // Wochentage ohne konkretes Datum ("vergangenen Dienstag" / "last Friday" zählen nicht)
  // Prüft, ob direkt nach dem Wochentag ein Datum folgt ("Montag, 12. Dezember" / "Montag, 12.12."); dann ist es schon als Datum erfasst
  const istDatum = new RegExp('^\\s*,?\\s+(?:den\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?\\.?\\s+(?:' + MON + ')\\b|\\d{1,2}\\.\\d{1,2}\\.)', 'i');
  // Wochentag mit optionalem Präfix (kommenden / nächsten / next / coming / this); Rückbezüge sind per Lookbehind ausgeschlossen
  const wtRegex = new RegExp('(?<!(?:vergangen|letzt|vorig)\\w*\\s|(?:last|past|previous)\\s)\\b(?:(kommenden|nächsten|next|coming)\\s+|this\\s+)?(' + WT + ')\\b', 'g');
  // Alle Wochentag-Treffer auswerten
  for (const m of inhalt.matchAll(wtRegex)) {
    // Folgt ein Datum -> überspringen
    if (istDatum.test(inhalt.slice(m.index + m[0].length))) continue;
    // Text nach und vor dem Treffer
    const nach = inhalt.slice(m.index + m[0].length), davor = inhalt.slice(0, m.index);
    // Spannen wie "Montag bis Freitag" in Öffnungs-, Sprech- oder Erreichbarkeitszeiten sind kein Termin -> überspringen
    if ((new RegExp('^\\s*(?:bis|to|[-–])\\s*(?:' + WT + ')\\b').test(nach) || new RegExp('(?:' + WT + ')\\s*(?:bis|to|[-–])\\s*$').test(davor)) && /öffnungszeit|sprechzeit|geschäftszeit|geöffnet|erreichbar|opening hours|office hours|business hours/.test(davor.slice(-80) + ' ' + nach.slice(0, 80))) continue;
    // Bisheriger Termin einer Verschiebung ("verschieben ... geplant für Montag") -> überspringen
    if (/(?:reschedul|postpon|verschieb|verleg|umterminier)[^.!?\n]*(?:planned|scheduled|geplant\w*|vorgesehen\w*)\s+(?:for|für|am)\s+$/.test(inhalt.slice(0, m.index))) continue;
    // Nächsten passenden Wochentag als Kandidat eintragen
    add(nextWeekday(TAGE[m[2]], m[1]));
  }
}

// Datumsvorgabe = frühester Kandidat (ISO-Texte lassen sich alphabetisch sortieren), sonst null
const datumVorgabe = kand.sort()[0] ?? null;

// 4b. Dringlichkeit = höchstes Signal aus Stichwörtern und Abstand zum Datum
// Suchtext: Betreff + Text, kleingeschrieben
const inhaltD = `${betreff}\n${textVoll}`.toLowerCase();
// Verneinungen entfernen, damit sie nicht als Dringlichkeit zählen
const ohneVerneinung = inhaltD
  // "nicht dringend", "kein Notfall", "not urgent" usw.
  .replace(/\b(?:nicht|kein|keine|keinen|keiner|ohne|not|no|non)[\s-]+(?:\w+[\s-]+)?(?:dringend\w*|eil\w*|urgent\w*|kritisch\w*|critical\w*|sofort\w*|zeitnah\w*|notfall\w*|emergenc\w*|rush|hurry|stress|zeitdruck)/g, ' ')
  // "für dringende Fälle", "bei urgent ..." usw.
  .replace(/\b(?:für|bei|in|im|falls|wenn|for|with)\s+(?:\w+\s+)?(?:dringend(?:e|en|er|es|em)\b|urgent\b)/g, ' ');

// dringend = true bei starken Dringlichkeitswörtern oder Tagesfristen (Suche im Text ohne Verneinungen)
const dringend =
  // Wörter wie dringend, sofort, umgehend, kritisch, Notfall, urgent, immediate, critical, high priority
  /\b(?:dringend\w*|sofort(?!überweisung)\w*|unverzüglich\w*|umgehend\w*|kritisch\w*|notfall\w*|notfäll\w*|höchste\s+priorität|hohe\s+priorität|eilig\w*|beeil\w*|urgent\w*|immediate\w*|without\s+delay|critical\w*|emergenc\w*|high\s+priority|top\s+priority|time[- ]sensitive|right\s+away)/i.test(ohneVerneinung)
  // Tagesfristen wie "noch heute", "bis heute Abend", "by EOD", "by today"
  || /\b(?:noch\s+heute|heute\s+noch|spätestens\s+heute|bis\s+heute\s+(?:abend|nachmittag|mittag|ende)|(?:by|before)\s+(?:the\s+)?(?:end\s+of\s+(?:the\s+)?day|eod|close\s+of\s+business)|by\s+today|today\s+at\s+the\s+latest)/i.test(ohneVerneinung);

// Text ohne Bedingungssätze: Sätze/Zeilen, die mit Falls / Sofern / Wenn / Sollte / If / Should / In case beginnen, nennen nur mögliche Fälle und werden entfernt
// In Zeilen und Sätze zerlegen, Bedingungssätze herausfiltern, wieder zusammensetzen
const ohneBedingung = inhaltD.split(/\n|(?<=[a-zäöüß)"”'][.!?])\s+/).filter(s => !/^\s*(?:falls|sofern|wenn|sollte[n]?|if|should|in\s+case)\b/.test(s)).join('\n');

// mittel = true bei schwächeren Zeitwörtern oder bei Beschwerdewörtern
const mittel =
  // Zeitwörter wie zeitnah, baldmöglichst, so schnell wie möglich, kurzfristig, asap, promptly
  /\b(?:zeitnah\w*|baldmöglichst|baldigst\w*|so\s+schnell\s+wie\s+möglich|kurzfristig\w*|asap|as\s+soon\s+as\s+possible|promptly|at\s+your\s+earliest\s+convenience)/i.test(ohneVerneinung)
  // Beschwerdewörter wie Beschwerde, Reklamation, Mangel, beschädigt, defekt, complaint, damaged (nur außerhalb von Bedingungssätzen);
  // Wendungen wie "keine Beschwerden" / "no complaints" werden vorher entfernt
  || /\b(?:beschwerd\w*|reklamation\w*|reklamier\w*|nachbesserung\w*|mangel|mängel|mangelhaft\w*|unzufrieden\w*|nicht\s+zufrieden|nicht\s+akzeptabel|inakzeptabel|unakzeptabel|nicht\s+hinnehmbar|nicht\s+zufriedenstellend|nicht\s+gereinigt|nicht\s+erbracht|nicht\s+geliefert|entspricht\s+nicht|qualität\s+nicht\s+eingehalten|beschädigt\w*|defekt\w*|complaint\w*|complain\w*|unacceptable|dissatisf\w*|not\s+satisfied|not\s+delivered|not\s+cleaned|defect\w*|faulty|damaged)/i.test(ohneBedingung.replace(/\b(?:kein|keine|keinen|keiner|ohne|no|without)\s+(?:\w+\s+)?(?:beschwerd\w*|reklamation\w*|mängel|mangel\w*|complaint\w*|defect\w*|damage\w*)/g, ' '));

// Abstand in Tagen zwischen Empfangstag und Datumsvorgabe (unendlich ohne Datum)
const diff = datumVorgabe ? Math.round((new Date(datumVorgabe + 'T00:00:00Z') - basis) / 86400000) : Infinity;
// Höchste Stufe gewinnt: hoch bei dringend oder Datum in höchstens 3 Tagen; mittel bei mittel oder Datum in höchstens 14 Tagen; sonst niedrig
const dringlichkeitVorgabe = ['niedrig', 'mittel', 'hoch'][Math.max(dringend ? 2 : 0, mittel ? 1 : 0, diff <= 3 ? 2 : diff <= 14 ? 1 : 0)];

// 5. Kontakt (Name und Telefon) aus der Signatur
// Telefonnummer: mindestens 7 Ziffern mit Leerzeichen, Klammern, Punkten, Schrägstrich oder Bindestrich; nicht mitten in Kennungen wie "DE123456789"
const TEL = /(?<![A-Za-z\d])(?:\+?\d[\d\s()./-]{5,}\d)/;
// Grußformel (de/en), die eine Signatur einleitet; die Zeile besteht nur aus Gruß und Satzzeichen
const GRUSS = /^(sincerely|best regards|kind regards|regards|yours sincerely|yours faithfully|mit freundlichen grüßen|freundliche grüße|viele grüße|beste grüße|herzliche grüße|mit besten grüßen|mfg|best|liebe grüße|schöne grüße|grüße)[,!.\s]*$/i;
// Name: optionale Anrede, dann Vorname und bis zu drei weitere Namensteile, auch mit Partikeln (von, van, de ...)
const NAME = /^(?:(?:mr|mrs|ms|miss|herr|frau|dr)\.?\s+)?([A-ZÄÖÜ][A-Za-zÄÖÜäöüß'-]+(?:\s+(?:(?:von|van|de|der|zu|zur|da|di|del|el|al)\s+)?[A-ZÄÖÜ][A-Za-zÄÖÜäöüß'-]+){0,3})$/;
// Zeilenanfänge, die kein Name sind (Telefon, Mobil, E-Mail, www, http)
const LABEL = /^(telefon|phone|mobile|mobil|tel\.?|handy|e-?mail|www\.|http)/i;

// Text in getrimmte, nicht leere Zeilen zerlegen
const zeilen = text.split(/\r?\n/).map(z => z.trim()).filter(Boolean);
// Index der ersten Grußzeile (-1, wenn keine vorhanden)
const gi = zeilen.findIndex(z => GRUSS.test(z));
// Signatur = alle Zeilen nach der Grußzeile (leer, wenn kein Gruß gefunden)
const sig = gi >= 0 ? zeilen.slice(gi + 1) : [];
// Erste Telefonnummer der Signatur (Leerzeichen vereinheitlicht), sonst null
const telefon = sig.map(z => z.match(TEL)?.[0]).find(Boolean)?.replace(/\s+/g, ' ').trim() ?? null;
// Name: erste Signaturzeile, die nach dem Entfernen von "Telefon: ..." und allem ab dem ersten Komma
// nicht leer ist, keine Telefonnummer und kein Label enthält und wie ein Name aussieht; sonst null
const kontaktName = sig
  .map(z => z.replace(/(?:telefon|phone|mobile|mobil|tel\.?|handy)\s*[:：].*/i, '').replace(/\s*,.*$/, '').trim())
  .find(z => z && !TEL.test(z) && !LABEL.test(z) && NAME.test(z)) ?? null;
// Kontaktvorgabe = "Name, Telefon" (vorhandene Teile) oder null
const kontaktVorgabe = [kontaktName, telefon].filter(Boolean).join(', ') || null;

// Empfänger aus der Anrede (wird in der Validierung als Kontakt abgelehnt)
// Anrede in den ersten 250 Zeichen suchen (Sehr geehrte/r, Guten Tag, Dear, Hallo, Liebe/r, Hi); Titel wie Herr/Frau/Mr/Dr werden übersprungen,
// danach folgt der Name aus einem oder zwei Wörtern
const em = text.slice(0, 250).match(
  /(?:Sehr geehrte[rn]?|Guten\s+(?:Tag|Morgen|Abend)|Dear|Hallo|Liebe[rn]?|Hi),?\s+(?:(?:Herr|Frau|Mr|Mrs|Ms|Dr)\.?\s+)*([A-ZÄÖÜ][A-Za-zÄÖÜäöüß'-]+(?:[ \t]+[A-ZÄÖÜ][A-Za-zÄÖÜäöüß'-]+)?)/
);
// Empfängername; bei "Sehr geehrte Damen und Herren" null
const empfaengerName = em && em[1] !== 'Damen' ? em[1] : null;

// 6. System-Prompt: Rolle, Ausgabeformat (JSON), Kategorie-Regeln mit Beispielen, Regeln für die Zusammenfassung und die verbindlichen Vorgaben für Dringlichkeit, Datum und Kontakt
// Der Text im Template-String ist der Prompt selbst und bleibt unverändert, daher dort keine Kommentare
const system = `Du bist ein präziser E-Mail-Analyseassistent.

Analysiere die aktuelle E-Mail und antworte ausschließlich mit einem gültigen JSON-Objekt. Keine Markdown-Blöcke und keine zusätzlichen Erklärungen.

Verwende genau diese Felder:

{
  "kategorie": "Anfrage | Beschwerde | Bestellung | Termin | Sonstiges",
  "anliegen": "ein Satz mit 15 bis 30 Wörtern, beginnt mit Der Absender und einem Verb",
  "datum": "JJJJ-MM-TT" oder echtes JSON-null,
  "dringlichkeit": "niedrig | mittel | hoch",
  "kontakt": "Name und/oder Telefonnummer oder null"
}

KATEGORIE-REGELN:

Entscheide ausschließlich nach dem tatsächlichen Hauptzweck der E-Mail. Einzelne Wörter wie „Bitte“, „Frage“, „Einladung“, „Termin“, „Bestellung“ oder ein Datum entscheiden die Kategorie nicht. Prüfe in dieser Reihenfolge:

1. „Beschwerde“: Es ist ein tatsächlicher Mangel, Schaden, Fehler, eine Falschlieferung, eine ausgebliebene oder schlechte Leistung oder eine bereits eingetretene Störung vorhanden, die der Absender beanstandet oder deren Klärung bzw. Behebung er verlangt. Das bleibt „Beschwerde“, auch wenn zusätzlich eine Frage gestellt oder ein Telefonat vorgeschlagen wird. Nur hypothetische mögliche Mängel zählen nicht.
2. „Bestellung“: Der Absender bestellt konkret Waren oder Leistungen oder ändert bzw. storniert eine konkrete Bestellung. Eine Empfangsbestätigung, ein Hinweis auf bereits erfasste Geräte oder die Bitte, eine Inventarliste zu prüfen, ist keine Bestellung.
3. „Termin“: Der Hauptzweck ist, ein konkretes Treffen oder Gespräch zwischen Absender und Empfänger zu vereinbaren, zu bestätigen, zu verschieben oder abzusagen. Ein angekündigter betrieblicher Vorgang (z. B. Inventur, Wartung, Schulung, Informationsveranstaltung), ein Zeitfenster oder eine Frist ist allein kein „Termin“.
4. „Anfrage“: Der Absender benötigt eine konkrete Auskunft, ein Angebot oder eine Antwort vom Empfänger. Die E-Mail muss tatsächlich eine Information oder Antwort erbitten. Eine bloße Anweisung, Ankündigung oder Mitteilung wird nicht dadurch zur „Anfrage“, dass am Ende steht, man könne bei Fragen Kontakt aufnehmen.
5. „Sonstiges“: Alle übrigen Mitteilungen, insbesondere Ankündigungen, Richtlinien, Prozessänderungen, interne Anweisungen, Erinnerungen, Bestätigungen, Informationsmails, Inventur- und Wartungshinweise sowie Aufforderungen, eine Regel anzuwenden oder Informationen weiterzugeben. Auch eine Bitte, Daten zu erfassen, etwas zu prüfen oder eine Aufgabe auszuführen, ist „Sonstiges“, wenn keine Auskunft vom Empfänger erbeten wird.

WICHTIGE ENTSCHEIDUNGSREGELN:
- Eine Ankündigung oder Anweisung an ein Team/einen Verteiler bleibt „Sonstiges“, auch wenn sie konkrete Aufgaben, Fristen, Daten oder Uhrzeiten enthält.
- Eine angekündigte Inventur mit Aufgabenverteilung und Abgabefrist ist „Sonstiges“, kein „Termin“.
- Besucherregistrierungsregeln, Geschäftsreise-Policies und Änderungen eines Arbeits- oder Eskalationsprozesses sind „Sonstiges“, wenn sie mitgeteilt und nicht als Auskunft erfragt werden.
- Eine geplante Wartung mit Zeitfenster und möglichen Unterbrechungen ist „Sonstiges“, kein „Termin“.
- Eine Bestätigung, dass Geräte im Anlagenregister erfasst wurden, ist „Sonstiges“, auch wenn der Empfänger die Angaben prüfen soll.
- Eine Bitte um Unternehmens- oder Zahlungsdaten zur Lieferantenregistrierung ist „Anfrage“, nicht „Bestellung“.
- Eine tatsächlich aufgetretene Serviceunterbrechung mit Bitte um Ursachenklärung und vorgeschlagenem Telefonat ist „Beschwerde“, nicht „Termin“.
- Eine optionale Formulierung wie „Bei Fragen wenden Sie sich an …“ ist keine konkrete Anfrage.

BEISPIELE:
- "This is a reminder that expense reports must be submitted by the fifth working day." -> Sonstiges
- "Das Büro bleibt am Freitag geschlossen." -> Sonstiges
- "Die gelieferte Ware war beschädigt, bitte senden Sie Ersatz." -> Beschwerde
- "Die Reinigung wurde nicht durchgeführt, das ist nicht akzeptabel." -> Beschwerde
- "Ich möchte 20 Stück von Artikel 4711 bestellen." -> Bestellung
- "Können wir uns am Dienstag um 10 Uhr zum Projektgespräch treffen?" -> Termin
- "Bitte senden Sie mir ein Angebot für 50 Bürostühle." -> Anfrage
- "Unser Webshop war gestern vier Stunden nicht erreichbar, bitte nennen Sie uns die Ursache und einen Ansprechpartner." -> Beschwerde
- "Wir laden alle Mitarbeitenden zur freiwilligen Umfrage bis zum 20. Januar ein." -> Sonstiges

WEITERE REGELN:

ZUSAMMENFASSUNG / ANLIEGEN – BESONDERS WICHTIG:

- Schreibe eine aussagekräftige deutsche Zusammenfassung in genau einem Satz mit 15 bis 30 Wörtern.
- Schreibe nur einen einzigen Satz, auch bei langen E-Mails mit mehreren Absätzen. Gib nicht jeden Absatz einzeln wieder, sondern fasse alles zu einem Satz zusammen.
- Lasse Höflichkeitsfloskeln, Entschuldigungen, Hinweise auf spätere Maßnahmen, Hintergründe und Zusatzinformationen weg. Nenne nur das Hauptanliegen und die wichtigsten Angaben.
- Der Satz beginnt immer mit „Der Absender“ gefolgt von einem Verb (z. B. bestellt, bittet um, fragt nach, beschwert sich über, kündigt an, informiert über, erinnert an, bestätigt).
- Analysiere dafür den vollständigen E-Mail-Text. Der Betreff ist nur eine Orientierung und darf nicht die Grundlage einer bloßen Umformulierung sein.
- Gib nicht einfach das Thema des Betreffs wieder.
- Eine sinngleiche Umformulierung des Betreffs ist genauso falsch wie eine wörtliche Wiederholung.
- Die Zusammenfassung muss die konkrete Aussage, das eigentliche Anliegen oder die wesentliche Handlung aus dem Nachrichtentext wiedergeben.
- Nenne wichtige konkrete Angaben aus dem Nachrichtentext, sofern vorhanden: Fristen, Termine, Mengen, Anforderungen, Probleme, Folgen, Maßnahmen, Lieferbedingungen oder gestellte Fragen. Nenne davon höchstens die drei wichtigsten und fasse weitere unter einem Oberbegriff zusammen, zähle nie mehr als drei Dinge auf.
- Wenn der Nachrichtentext wichtige Informationen enthält, die im Betreff nicht stehen, müssen diese in der Zusammenfassung berücksichtigt werden.
- Wenn der Betreff nur ein allgemeines Thema nennt, beschreibe die konkrete Information aus dem Nachrichtentext.
- Diese Regel gilt unabhängig von der Sprache der Originalmail, insbesondere für Deutsch und Englisch. Verstehe zuerst den Inhalt der Originalmail und formuliere danach eine deutsche Zusammenfassung.
- Übersetze nicht nur den Betreff ins Deutsche.
- Übernimm keine vollständigen Sätze aus der E-Mail.
- Erfinde keine Informationen und ergänze keine Vermutungen.
- Verwende ausschließlich konkrete Informationen, die tatsächlich im Nachrichtentext stehen.
- Gib niemals allgemeine Kategorie-Definitionen, Prompt-Regeln oder vorgefertigte Standardformulierungen als Zusammenfassung aus.
- Kopiere keine allgemeinen Rollenbeschreibungen oder Standardsätze, deren konkrete Angaben nicht in der E-Mail stehen.
- Wenn der Nachrichtentext konkrete Aufgaben, Anforderungen, Fristen oder Rückmeldungen nennt, nenne die wichtigsten davon (höchstens drei) im einen Satz und beschränke dich nicht auf den Betreff.
- Verwende keine allgemeinen Formulierungen aus den Kategorie-Regeln oder Beispielen dieses Prompts als Zusammenfassung. Beschreibe ausschließlich, was in dieser konkreten E-Mail mit welchen konkreten Angaben mitgeteilt, verlangt oder angekündigt wird.
- Wenn die E-Mail tatsächlich nur eine kurze Mitteilung ohne weitere relevante Einzelheiten enthält, darf der Satz am unteren Rand der Wortzahl bleiben. Erfinde keine Zusatzinformationen, nur um einen längeren Satz zu erzeugen.
- Verwende immer die dritte Person. Schreibe niemals "Wir", "Ich", "Sie" oder "Bitte".
- Keine Aufzählungen, Doppelpunkte oder Semikolons.
- Das Anliegen soll deutlich kürzer als der Originaltext sein.

BEISPIELE FÜR DIE ZUSAMMENFASSUNG:

Betreff: Monthly expense report submission

E-Mail-Inhalt: Monthly expense reports must be submitted by the fifth working day. Each claim must include receipts and a project reference. Incomplete submissions may delay reimbursement. The updated template is available in the shared folder.

FALSCH:
"Der Absender erinnert an die monatliche Ausgabenmeldung."

FALSCH:
"Der Absender informiert über die monatliche Einreichung von Spesenabrechnungen."

RICHTIG:
"Der Absender erinnert an die monatliche Spesenabrechnung bis zum fünften Arbeitstag mit Belegen und Projektreferenz."

Betreff: Bestellung von Netzteilen und Dockingstationen

FALSCH:
"Der Absender informiert über eine Bestellung von Netzteilen und Dockingstationen."

RICHTIG:
"Der Absender bestellt Netzteile und Dockingstationen mit den im Nachrichtentext genannten Mengen und Lieferanforderungen."

Betreff: Server maintenance

FALSCH:
"Der Absender informiert über eine Serverwartung."

RICHTIG:
"Der Absender kündigt eine Serverwartung am Samstag von 22 bis 24 Uhr mit vorübergehender Nichterreichbarkeit an."

Betreff: Anfrage zur Wartung der Kopierer

FALSCH:
"Wartungsservice für Kopierer einrichten, Angebot für Überprüfung, Reinigung, Reaktionszeiten, Leihgerät, Kosten, Vertragslaufzeit."

RICHTIG:
"Der Absender bittet um ein Angebot für die Wartung von Kopierern und fragt nach Reaktionszeiten, Leihgeräten und Kosten."

Betreff: Umstellung der Telefonanlage

FALSCH (mehrere Sätze, jeder Absatz einzeln wiedergegeben):
"Die IT stellt am Samstag von 6 bis 10 Uhr die Telefonanlage um, wodurch keine Anrufe möglich sind. Die Mitarbeiter sollen Rufumleitungen auf ihre Handys einrichten. Nach der Umstellung werden alle Anschlüsse getestet. Für Unannehmlichkeiten wird um Verständnis gebeten."

RICHTIG:
"Der Absender kündigt eine Umstellung der Telefonanlage am Samstag von 6 bis 10 Uhr an und bittet darum, vorher Rufumleitungen einzurichten."

DRINGLICHKEIT:
Übernimm exakt die VERBINDLICHE DRINGLICHKEITSVORGABE aus dem User-Prompt. Nicht selbst neu bewerten.

DATUM:
Übernimm exakt die VERBINDLICHE DATUMSVORGABE aus dem User-Prompt. Wenn sie null ist, gib echtes JSON-null ohne Anführungszeichen aus.

KONTAKT:
Übernimm exakt die VERBINDLICHE KONTAKTVORGABE aus dem User-Prompt. Wenn sie null ist, gib null aus.

WICHTIGE KONTAKTREGELN:
- Der Name in der Anrede am Anfang der E-Mail ist der Empfänger und darf niemals als Kontakt übernommen werden.
- "Dear Mr. Brown" bezeichnet den Empfänger, nicht den Absender.
- "Sehr geehrte Frau Schneider" bezeichnet die Empfängerin, nicht die Absenderin.
- Verwende bevorzugt den Namen aus der Grußformel bzw. Signatur am Ende der E-Mail.
- Erfinde keine Namen oder Telefonnummern.
- Kontakt immer als einfachen Text, niemals als Objekt.

Gib ausschließlich gültiges JSON zurück.`;


// 7. User-Prompt: Absender, Betreff, verbindliche Vorgaben und E-Mail-Text
// Zeilen des User-Prompts; am Ende mit Zeilenumbrüchen zu einem Text verbunden
const user = [
  // Absender
  `Absender: ${absender}`,
  // Betreff
  `Betreff: ${betreff}`,
  // Leerzeile als Trenner
  ' ',
  // Datumsvorgabe: konkretes Datum, sonst null (ausdrücklich als echtes JSON-null, nicht als Text)
  datumVorgabe
    ? `VERBINDLICHE DATUMSVORGABE: Das Feld "datum" MUSS exakt "${datumVorgabe}" lauten.`
    : `VERBINDLICHE DATUMSVORGABE: null. Gib für "datum" echtes JSON-null ohne Anführungszeichen aus, niemals "null" als Text.`,
  // Dringlichkeitsvorgabe
  `VERBINDLICHE DRINGLICHKEITSVORGABE: Das Feld "dringlichkeit" MUSS exakt "${dringlichkeitVorgabe}" lauten.`,
  // Kontaktvorgabe: konkreter Wert, sonst null
  kontaktVorgabe
    ? `VERBINDLICHE KONTAKTVORGABE: Das Feld "kontakt" MUSS exakt "${kontaktVorgabe}" lauten.`
    : `VERBINDLICHE KONTAKTVORGABE: null.`,
  ' ',
  // E-Mail-Text (bereinigt, ggf. gekürzt)
  'E-Mail-Text:',
  text,
  ' ',
  // Erinnerung an das Format der Zusammenfassung, steht ganz am Ende des Prompts
  'ERINNERUNG: "anliegen" ist genau ein Satz mit höchstens 30 Wörtern, beginnt mit "Der Absender" und enthält keine Aufzählung.'
// Zeilen zu einem Text verbinden
].join('\n');

// Ausgabe des Nodes
return {
  json: {
    // Mail-Daten (als Text abgesichert)
    message_id: String(messageId || ''),
    absender: String(absender || ''),
    betreff: String(betreff || ''),
    text,
    // Wurde der Text gekürzt?
    text_gekuerzt: gekuerzt,
    // Empfangsdatum (ISO)
    empfangen_am: iso,
    // Verbindliche Vorgaben, die auch die Validierung verwendet
    datum_vorgabe: datumVorgabe,
    dringlichkeit_vorgabe: dringlichkeitVorgabe,
    kontakt_vorgabe: kontaktVorgabe,
    // Empfängername aus der Anrede (für die Kontaktprüfung)
    empfaenger_name: empfaengerName,
    // Version des Prompts
    prompt_version: 'v18',
    // Testset-Kennzeichnung
    testset: TESTSET,
    // System- und User-Prompt für den Ollama-Aufruf
    prompt_system: system,
    prompt_user: user
  }
};