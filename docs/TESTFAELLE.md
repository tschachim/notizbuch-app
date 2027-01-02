# End-to-End-Testfälle (User-Story-Tests)

Diese Testfälle prüft der Tester-Agent nach jedem Deploy gegen die
**live deployte App** (https://tschachim.github.io/notizbuch-app/) per
Browser-Bedienung. Regeln für den Tester stehen in seiner Agent-Definition;
die wichtigsten: **niemals Zugangsdaten eingeben**, im Konservativ-Modus
(siehe „Datentopf“ unten) **nur Notizbücher mit Präfix „QA-Test“
anlegen/ändern/löschen** und echte Nutzerdaten nur lesend ansehen,
am Ende aufräumen.

Markierungen:
- **[OFFEN]** – ohne Verbindung testbar (kein PAT/API-Key nötig).
- **[VERBUNDEN]** – braucht eine bestehende Verbindung zum Daten-Repo
  (Zugangsdaten müssen vom Nutzer bereits im Browser hinterlegt sein;
  sonst Testfall als ÜBERSPRUNGEN melden).
- **[API]** – löst zusätzlich bezahlte Modell-Aufrufe aus (sparsam nutzen:
  pro Lauf höchstens die angegebenen Prompts).
- **[MANUELL]** – NICHT durch den Tester-Agenten ausführbar (braucht einen
  echten, vom Nutzer lokal auf seinem Windows-Rechner installierten
  Bestandteil außerhalb der Browser-Sandbox, z. B. einen registrierten
  URL-Protokoll-Handler, und/oder einen browsereigenen Erlaubnis-Prompt,
  der sich nicht per Browser-Fernsteuerung bestätigen lässt, oder einen
  anderen Browser als den vom Tester bedienten Chromium, z. B. Firefox). Wird vom
  Tester immer als ÜBERSPRUNGEN gemeldet, nie als Fehlschlag – Verifikation
  bleibt dem Nutzer selbst überlassen.
- **[NUTZER]** (v7.57.1, DECISIONS #121) – braucht eine VOM NUTZER VORHER
  eingerichtete Mehr-Repo-Konstellation (z. B. zwei private „-qa“-Repos mit
  einem PAT für beide). Der Tester trägt dabei NIEMALS selbst einen
  Token/PAT ein (nur owner/repo im bereits verbundenen Dialog umstellen)
  und verbindet NIE auf ein Repo ohne „-qa“-Endung. Ist die Vorbedingung
  nicht erfüllt, gilt der Fall als ÜBERSPRUNGEN (nie als Fehlschlag).

Datentopf: Der Tester stellt vor dem ersten schreibenden Fall fest,
welches Daten-Repo verbunden ist (Einstellungs-Dialog, nur Repo-Name
lesen). Endet der Name auf „-qa“ (dediziertes QA-Repo, z. B.
notizbuch-data-qa), gilt der **QA-Modus**: alle Inhalte dort sind
Testdaten, Chat und Notizbücher dürfen frei genutzt werden (das
„QA-Test“-Präfix bleibt trotzdem Pflicht, damit das Aufräumen greift),
und C7 darf den Archivieren-Pfad vollständig ausführen. In jedem
anderen Fall – auch wenn der Repo-Name nicht zweifelsfrei gelesen
werden kann – gilt der **Konservativ-Modus** (echte Nutzerdaten):
alle Einschränkungen unten strikt einhalten.

**Hinweise QA-Chrome (verdecktes Fenster).** Gelten für Läufe im QA-Chrome
(Erweiterung „Claude in Chrome“), nicht für das Claude-Browser-Pane. Es sind
Umgebungs-Eigenheiten, KEINE App-Findings:
- **(a) Verdecktes Fenster, Renderer wecken.** Das QA-Chrome-Fenster ist
  meist verdeckt (`document.hidden === true`, `outerWidth`/`outerHeight` 0).
  Echte Tasten und Klicks kommen im aktiven Tab trotzdem an, aber erst,
  NACHDEM ein Screenshot oder `zoom` den Renderer geweckt hat – vor
  Tastatur-Fällen deshalb einmal `zoom` ausführen, sonst werden Eingaben
  still verworfen. Screenshots laufen oft in den Timeout, `zoom` klappt
  meist. Werte per javascript_tool bzw. read_page lesen, nicht vom Bild.
- **(b) `resize_window` wirkt nicht.** Im verdeckten Fenster bleibt
  `innerWidth` unverändert. Ersatz für die Responsive-Fälle (A3 samt
  360-px-Header-Probe, C8c, D24): die App in einem 356-px-iframe derselben
  Seite laden (per javascript_tool einen `<iframe>` mit `width: 356px` und
  der aktuellen Seiten-URL einfügen; gleiche Herkunft, die Prüfungen laufen
  über `iframe.contentDocument`/`contentWindow`) und dort prüfen. 356 px ist
  schmaler als die Soll-Breiten (360/375 px), die Probe ist damit eher
  strenger als zu lax. Den iframe danach wieder entfernen (zwei App-Instanzen
  teilen sich `localStorage` und Daten-Repo) und im iframe nichts
  schreiben, was nicht ohnehin zum Fall gehört.
- **(c) ProseMirror-Selektion.** Der Editor übernimmt Tastatur-
  Selektionsänderungen (End, ArrowLeft) im verdeckten Tab verzögert. Stabil:
  direkt auf den Text klicken, `zoom` ausführen, dann tippen; vor Enter
  `window.getSelection().isCollapsed` prüfen.
- **(d) Dauer.** Timer und GitHub-Schreibvorgänge (Speichern, Löschen,
  Archivieren) dauern im verdeckten Tab 20–90 s, der erste Seitenaufbau rund
  45 s. Warten nicht per `setTimeout` (im verdeckten Tab gedrosselt), sondern
  per MessageChannel-Hop (Bedingung in einer Schleife prüfen, dazwischen auf
  eine `MessageChannel`-Nachricht warten). Knappe Zeitgrenzen einzelner Fälle
  (z. B. E2: grüner Punkt binnen 10 s) sind hier nicht erfüllbar: gemessene
  Dauer im Bericht vermerken; ob es ein Umgebungseffekt oder ein echtes
  „Speichern hängt“ ist, entscheidet der Orchestrator. E2 und E2b verweisen
  ausdrücklich auf diesen Punkt (keine Doppelerwartung).
- **(e) Tab-Gruppe.** Den ERSTEN Tab der Gruppe nie schließen (sonst ist die
  Gruppe weg). `createIfEmpty` nur einmal zu Beginn des Laufs setzen, und
  erst NACH der Repo-Pflichtprüfung (siehe Datentopf oben).

---

## A. Grundgerüst & Erststart

**A1 [OFFEN] Erststart-Zustand.** App laden. Erwartet: Header mit Logo,
Versionsnummer (v-Format), Modell-Dropdown, Historie- und
Einstellungs-Knopf; Einstellungs-Dialog offen oder Hinweisbanner
„Nicht verbunden“; Chat zeigt die Willkommensnachricht; keine
Konsolen-Fehler beim Laden.

**A2 [OFFEN] Einstellungs-Dialog.** Dialog öffnen (Zahnrad). Erwartet:
Felder für GitHub-Owner, Repo, PAT, Anthropic-API-Key; Verbinden-Knopf;
Dialog lässt sich schließen, ohne dass etwas kaputtgeht. KEINE Werte
eintragen.

**A2b [OFFEN] URL-Vorbelegung Owner/Repo (v7.30).** NUR relevant, solange
die App noch UNVERBUNDEN ist (kein bestehendes `localStorage` – bei Bedarf
vorher in den Entwicklertools `localStorage.clear()` oder ein privates
Fenster nutzen). App-URL mit angehängtem `?owner=<Test-Owner>&repo=<Test-Repo>`
öffnen (beliebige Platzhalter-Werte reichen, es wird nichts wirklich
verbunden). Erwartet: Der Einstellungs-Dialog öffnet sich automatisch
(wie bei A1) UND die Felder „GitHub-Owner“/„Repo“ sind bereits mit den
Werten aus der URL vorausgefüllt; die Felder „PAT“ und „Anthropic-API-Key“
bleiben LEER. Die Felder lassen sich normal überschreiben. KEINE Werte
eintragen/verbinden – Dialog wieder schließen. Negativ-Probe: dieselbe URL
zusätzlich mit einem offensichtlich sensiblen Parameter öffnen, z. B.
`&pat=irgendwas` – Erwartet: In der Browser-Konsole erscheint eine Warnung
„Zugangsdaten gehören nie in URLs …“, das PAT-Feld im Dialog bleibt LEER
(der Parameter wird nie gelesen), und die Adresszeile zeigt den
`pat`-Parameter nach dem Laden nicht mehr an.

**A2c [OFFEN] Formular-Semantik für Passwortmanager (v7.43).** Prüft NUR,
dass die Zugangsdaten-Felder für einen Passwortmanager erkennbar sind –
**niemals echte oder auch nur testweise Zugangsdaten in ein
`type="password"`-Feld eintippen.** Einstellungs-Dialog öffnen. Per
Rechtsklick → „Untersuchen“ (DevTools-Elements-Panel) NUR inspizieren
(nicht ausfüllen):
- Das GitHub-Owner-Feld liegt innerhalb eines `<form id="settings-github-
  form">`, hat `name="github-owner"` und `autocomplete="username"`.
- Das Fine-grained-PAT-Feld liegt im SELBEN `<form>`, ist weiterhin
  `type="password"`, hat `name="github-pat"` und
  `autocomplete="current-password"`.
- Das Anthropic-API-Key-Feld liegt dagegen in einem EIGENEN, ZWEITEN
  `<form id="settings-anthropic-form">` (NICHT im selben Formular wie das
  GitHub-PAT), bleibt `type="password"`, hat `name="anthropic-api-key"`
  und `autocomplete="current-password"`.
- Beide `<form>`-Elemente haben KEIN `action`-Attribut und `method="post"`.

Danach in das NICHT sensible Feld „Daten-Repo (privat)“ einen beliebigen
Platzhaltertext eintippen (z. B. „test“) und darin Enter drücken. Erwartet:
Die Seite lädt NICHT neu, die Adresszeile ändert sich NICHT (insbesondere
erscheint KEIN Feldwert als Query-Parameter darin), der Dialog bleibt
offen – Enter hat das Formular also abgeschickt (JavaScript hat es
abgefangen), aber KEINE Browser-Navigation ausgelöst. Eingetragenen
Platzhaltertext wieder löschen/Dialog schließen, ohne zu speichern.

Zusatzcheck Link-Provider: „Provider hinzufügen“ klicken, Typ „Azure
DevOps“ (Default) belassen. Per Inspektion prüfen, dass das dortige PAT-
Feld `name="link-provider-azure-devops-pat"` trägt (NICHT `github-pat`) –
NICHTS eintragen. Typ auf „Confluence“ wechseln: das E-Mail-Feld hat
`autocomplete="username"`, das API-Token-Feld `type="password"` mit
`name="link-provider-confluence-pat"`. Danach „Abbrechen“ klicken (NICHT
Hinzufügen).

**A3 [OFFEN] Responsive-Umschaltung.** Fenster schmal machen (< 768 px).
Erwartet: Umschalter Chat/Wissensbasis erscheint; Abschnitts-Leiste rechts
verschwindet; im Dokument-Modus öffnet der Gliederungs-Knopf den Drawer
von rechts; Abschnitts-Tipp springt und schließt den Drawer; kein
horizontales Scrollen der Seite. Im verdeckten QA-Chrome wirkt
`resize_window` nicht: Ersatz ist ein 356-px-iframe (siehe „Hinweise
QA-Chrome“ (b) oben, gilt auch für die 360-px-Header-Probe unten).

Zusatzcheck **[VERBUNDEN] 360-px-Header-Probe (Regressionsschutz,
DECISIONS #117).** NUR mit bestehender Verbindung aussagekräftig – erst
dann zeigt der Header das Menü statt des kürzeren „Notizbuch“-Spans und
wird dadurch breiter. Fenster exakt auf 360×800 px stellen (z. B.
`resize_window 360x800`). Erwartet: Historie- und Einstellungen-Button
bleiben vollständig sichtbar, per Konsole prüfbar mit
`document.querySelector('header').scrollWidth === document.querySelector('header').clientWidth`
(muss `true` sein – sonst ragt der Einstellungen-Button über den Rand).
Ohne Verbindung zeigt der Header weiterhin den schmaleren „Notizbuch“-Span
statt des Menüs – die Probe liefe dort ins Leere (kein Regressionssignal);
in diesem Fall als ÜBERSPRUNGEN vermerken, statt sie unverbunden
auszuführen.
Außerdem (v7.62, DECISIONS #142): Mit dem Modell „Sonnet 5.6 · Standard“
zeigt die geschlossene Modell-Auswahl im Header bei 360 px „Sonnet 5.6“
vollständig (Screenshot/`zoom`; der Zusatz „· Standard“ darf abgeschnitten
sein).

**A4 [VERBUNDEN] Link-Provider verwalten.** Einstellungen-Dialog öffnen.
Erwartet: Abschnitt „Link-Provider“ unterhalb des Modell-Dropdowns, mit
Hinweistext, dass Zugangsdaten nur auf diesem Gerät bleiben, und einem
Knopf „Provider hinzufügen“. Klicken, Typ „Eigener Anbieter“ wählen
(bei diesem Typ gibt es KEINE Zugangsdaten-Felder, nur ein Emoji-Icon-
Feld), Name „QA-Test Provider“, URL-Präfix „https://qa-test.example/“,
Icon z. B. „🧪“ eintragen, „Hinzufügen“ klicken. Erwartet: Eintrag
erscheint in der Liste mit Emoji-Icon, Name und Präfix; KEIN Hinweistext
„Wird erst mit ‚Speichern & Verbinden‘ übernommen“ sichtbar (nur im
unverbundenen Zustand relevant, siehe Zusatzcheck unten).

Persistenz-Check (v7.13, behobenes E2E-Finding 🟡 „Provider gehen beim
Schließen per X verloren“): Dialog jetzt per **X-Knopf** (NICHT „Speichern
& Verbinden“) schließen, danach Einstellungen erneut öffnen. Erwartet:
„QA-Test Provider“ ist WEITERHIN in der Liste vorhanden (sofort
persistiert, unabhängig vom Verbinden-Formular) – KEIN stiller
Datenverlust mehr.

Danach „Bearbeiten“ am Eintrag klicken, Namen zu „QA-Test Provider
geändert“ ändern, übernehmen. Erwartet: Name in der Liste aktualisiert.
Dialog per X schließen und erneut öffnen: Erwartet, dass die Änderung
(„QA-Test Provider geändert“) ebenfalls erhalten bleibt. „Löschen“
klicken. Erwartet: Eintrag verschwindet wieder, KEINE neue Version/
Commit dadurch (Provider leben nur in `state.json`-fernem localStorage).
Dialog per X schließen und erneut öffnen: Erwartet, dass der Eintrag
weiterhin gelöscht bleibt (Löschen persistiert ebenso sofort).
⚠️ NIEMALS die PAT-/API-Token-Felder bei den Typen „Azure DevOps“/
„Confluence“ befüllen (Zugangsdaten-Regel) – bei Bedarf nur Name/
URL-Präfix zur Anzeigeprüfung der Formularfelder ausfüllen, danach ohne
Zugangsdaten wieder löschen oder Abbrechen klicken.
Zusatzcheck (Sicherheits-Fix): Typ „Confluence“ wählen – das
URL-Präfix-Feld ist hier bewusst LEER vorbelegt (kein Platzhalter mehr).
„Hinzufügen“ bleibt deaktiviert, solange das Präfix keinen echten Host
mit Punkt enthält (z. B. bei leerem Feld oder nur „https://“) – erst ein
Präfix wie „https://qa-test.atlassian.net/“ schaltet den Knopf frei.
Nicht speichern, danach Abbrechen/Feld wieder leeren.

Zusatzcheck (Randfall Erststart/unverbunden, v7.13, NUR wenn ohne aktive
Verbindung erreichbar, z. B. nach „Abmelden“ – danach den Test-Provider
und alle Testdaten wie gewohnt wiederherstellen/neu verbinden): Im
Einstellungen-Dialog OHNE bestehende Verbindung erscheint im
Link-Provider-Abschnitt ein Hinweistext „Wird erst mit ‚Speichern &
Verbinden‘ übernommen (noch keine bestehende Verbindung).“ – hier gilt
die Sofort-Persistenz von oben bewusst NICHT (kein owner/repo/pat/apiKey
vorhanden, in das sich die Provider-Liste einfügen ließe), der
Hinweistext macht das transparent statt es stillschweigend zu verlieren.

**A5 [VERBUNDEN] Globales Gedächtnis anzeigen/editieren (v7.16).**
Einstellungen-Dialog öffnen. Erwartet: Abschnitt „Globales Gedächtnis“
unterhalb des Link-Provider-Abschnitts, mit Hinweistext
(„notizbuchübergreifend … überlebt das Chat-Archivieren … keine
Zugangsdaten hier ablegen“), einer Textarea mit dem aktuellen
Gedächtnis-Inhalt (leer beim ersten Mal: Platzhalter „(noch leer)“) und
einem Zeichenzähler „X / 32000“ (v7.20, angehoben von 8000). In die Textarea „QA-Test: Gedächtnis
manuell editiert“ eintragen, „Gedächtnis speichern“ klicken. Erwartet:
Knopf zeigt kurz einen Ladezustand, danach kein Fehler-Banner. Dialog per
X schließen und erneut öffnen: Erwartet, dass der eingetragene Text
weiterhin in der Textarea steht (sofort persistiert, unabhängig vom
„Speichern & Verbinden“-Formular – wie bei den Link-Providern in A4).
Danach den QA-Testeintrag wieder aus der Textarea entfernen (oder auf den
Vorzustand zurücksetzen) und erneut „Gedächtnis speichern“ klicken, damit
kein Test-Rückstand bleibt.

## B. Notizbuch-Verwaltung

**B1 [VERBUNDEN] Notizbuch anlegen.** Dropdown → „⚙ Notizbücher
verwalten …“ → Name „QA-Test Automatisch“ anlegen. Erwartet: erscheint in
Liste und Dropdown, wird aktiv, Dokument zeigt „# QA-Test Automatisch“
mit Inbox-Abschnitt. Beobachtungspunkt (v7.22): der Inbox-Abschnitt zeigt
zunächst den Einladungstext „_Noch nichts erfasst. Die erste Notiz im
Chat legt hier los._“ – das ist so gewollt (Erststart-Hinweis); relevant
ist NUR, dass er nach der ersten echten Notiz wieder verschwindet (siehe
C1). Klarstellung (v7.22, Eintrag #64, kein Finding – siehe auch C1 und
DECISIONS #110/Finding 3): der Text verschwindet mit der ERSTEN echten
Änderung am gesamten Notizbuch, auch wenn sie in einem ANDEREN Kapitel/
Abschnitt als der Inbox landet – die Prüfung darf sich also nicht auf
einen Eintrag IN der Inbox selbst beschränken. Beobachtungspunkt (v7.27): Editor auf diesem frischen Notizbuch
öffnen (Stift-Knopf) – erwartet erscheint der Einladungstext dort NICHT
(weder als Text noch anklickbar/editierbar), die Inbox-Überschrift ist im
Editor einfach leer; Editor ohne jede Änderung per „Abbrechen“ ODER
„Speichern“ schließen – erwartet KEIN neuer Commit in der Historie
(No-op) UND die Dokument-Ansicht zeigt den Einladungstext danach
unverändert weiter (er wird nur im Editor nie sichtbar, in der
Leseansicht bleibt er wie gehabt bis zur ersten echten Notiz).

**B2 [VERBUNDEN] Umbenennen.** „QA-Test Automatisch“ im Admin-Dialog in
„QA-Test Umbenannt“ umbenennen. Erwartet: Name überall aktualisiert
(Dropdown, Dokumentkopf, H1); Inhalt unverändert.

**B3 [VERBUNDEN] Reihenfolge.** Das QA-Notizbuch mit den Pfeilen nach oben
schieben und Seite neu laden. Erwartet: Reihenfolge bleibt erhalten.

**B4 [VERBUNDEN] Icon.** Dem QA-Notizbuch ein Icon hochladen (beliebiges
kleines Bild, z. B. per Screenshot-Datei). Erwartet: Icon erscheint in der
Admin-Zeile und links oben im Header, solange das QA-Notizbuch aktiv ist;
„Icon entfernen“ stellt das Standard-Logo wieder her.

**B5 [VERBUNDEN] Löschen.** „QA-Test Umbenannt“ löschen (Bestätigung).
Erwartet: verschwindet aus Liste/Dropdown; aktives Notizbuch wechselt;
das letzte verbleibende Notizbuch ist nicht löschbar (Knopf gesperrt).

**B6 [VERBUNDEN] Icons im Notizbuch-Dropdown.** Notizbuch-Dropdown links
oben öffnen (mind. zwei Notizbücher vorhanden). Erwartet: die
aufklappende Liste zeigt vor jedem Namen ein kleines Icon (eigenes
Icon, z. B. aus B4, sofern eines gesetzt ist – sonst das Standard-Logo);
das aktive Notizbuch ist optisch markiert (Haken/Fettschrift); die
Einträge „＋ Neues Notizbuch …“ und „⚙ Notizbücher verwalten …“ öffnen
weiterhin den jeweils passenden Dialog; Escape und Klick außerhalb
schließen die Liste ohne Auswahl.

## C. Chat & Dokument

⚠️-Pillen nennen ab v7.53 Kandidaten („Kapitel: …“, „meintest du …“) statt
stillschweigend zu raten oder anzulegen (siehe DECISIONS #111, Stufe 2 von
Vorschlag A). ℹ️-Pillen können zusätzlich „ähnlich vorhanden“ oder
„Titelzeile – als Eingrenzung gewertet“ melden – keine Findings.
Ab v7.54 (DECISIONS #112, Verify-then-Commit-Gate) gilt zusätzlich: „⚠️
Änderung verworfen (nichts gespeichert)“ bedeutet, dass der GESAMTE Turn
(Notizbuch UND Gedächtnis) verworfen wurde – nichts davon ist gespeichert.
Der Override ist eine bewusste Nutzeraktion und nur nach geöffneter
Diff-Ansicht möglich (siehe C33).

**C1 [VERBUNDEN][API] Notiz eintragen.** Im QA-Notizbuch per Chat:
„Notiere: QA-Testeintrag Alpha am 2026-01-01“. Erwartet:
Bestätigungsantwort im Chat, Commit-Zeile unter der Antwort, Eintrag
erscheint rechts im Dokument (Datum im Format JJJJ-MM-TT). Beobachtungspunkt
(v7.22, nur relevant bei einem FRISCH angelegten Notizbuch, z. B. direkt im
Anschluss an B1): der Einladungstext „_Noch nichts erfasst. Die erste Notiz
im Chat legt hier los._“ ist nach diesem ersten Eintrag aus dem Inbox-
Abschnitt verschwunden – bei einem bereits länger genutzten QA-Notizbuch
ohne Platzhalter ist dieser Punkt gegenstandslos. Klarstellung (v7.22,
Eintrag #64, kein Finding – siehe DECISIONS #110/Finding 3): der
Einladungstext verschwindet mit der ERSTEN echten Änderung am gesamten
Notizbuch – auch wenn diese erste Änderung in einem ANDEREN Kapitel/
Abschnitt als der Inbox landet, nicht erst bei einem Eintrag IN der
Inbox selbst. Hinweis (v7.52): Legt das
Modell dabei einen neuen Abschnitt/ein neues Kapitel an, darf zusätzlich
eine ℹ️-Pille „Abschnitt … neu angelegt“ (blau/sky) erscheinen – das ist
KEIN Finding, siehe C26.

**C1b [VERBUNDEN][API] Chat-Turn mit Fable 5.2, Opus 5.6 und Haiku 5.5
(v7.62, DECISIONS #142).** VORHER den eingestellten Modellwert notieren. Im
QA-Notizbuch nacheinander im Modell-Dropdown „Fable 5.2 · maximale Tiefe“,
„Opus 5.6“ und „Haiku 5.5 · schnell“ wählen und je einmal eintragen:
„Notiere: QA-Testeintrag Fable am 2026-01-01“ (bzw. „Opus“, „Haiku“). Je
Turn 1–3 API-Aufrufe; ein Nachfass-Aufruf und ein Neustart danach sind normal,
KEIN Finding. Erwartet: jeder Turn verläuft wie C1 (Bestätigung, Commit-Zeile,
Eintrag im Dokument), kein Fehler im Chat oder in der Browser-Konsole. Am Ende
den VORHER notierten Wert wieder einstellen. 🔴 bei einer Fehlermeldung; 🟡
bei „(Hinweis: Es wurde nichts ins Notizbuch eingetragen.)“, bei
ungewöhnlich langer Dauer oder unerwarteter ⚠️/ℹ️-Pille. Ausnahme: Meldet
Opus 5.6 oder Fable 5.2 einen englischen Fehlertext zur Datenaufbewahrung
(„data retention“), ist das eine Einstellung im Anthropic-Konto (30 Tage
nötig), als Hinweis an den Nutzer melden, nicht als App-Fehler.
Konsolenmeldungen „[fallback] Serverseitige Fallbacks abgelehnt“ oder
„[cache] Diagnostics-Beta abgelehnt“ als 🟡 melden (der Turn soll trotzdem
gelingen); „[fallback] Serverseitiger Fallback aktiv — geantwortet hat
<Modell>“ ist nur ein Hinweis.

**C2 [VERBUNDEN][API] Frage ohne Speicherung.** „Was steht in diesem
Notizbuch?“ Erwartet: Antwort fasst Inhalt zusammen, KEIN neuer Commit,
Dokument unverändert.

**C3 [VERBUNDEN][API] Recherche mit Quellen (v7.62, DECISIONS #142).** Im
QA-Notizbuch, VORHER den Modellwert notieren. Beim ersten Lauf nach v7.62 mit
jedem der vier Modelle, danach genügt „Sonnet 5.6 · Standard“. Je Modell:
(a) reine Frage: „Wie hoch ist der Eiffelturm? Recherchiere, nichts
eintragen.“ Erwartet: die Chat-Antwort nennt die Höhe und die weiteren Fakten
selbst (nicht nur „Recherchiert“, „siehe oben“ oder eine Ankündigung), mit
hochgestellten Fußnoten-Zahlen an den Aussagen; Stichprobe: eine Fußnote
führt zu einer Seite, die zum Thema passt; kein neuer Commit.
(b) Speichern: „Wie hoch ist der Berliner Fernsehturm? Recherchiere und trage
es hier ein.“ Erwartet: die Antwort bestätigt den Eintrag UND nennt die
Ergebnisse in Kurzform mit Fußnoten; im Dokument steht ein Eintrag mit
klickbarer Fußnoten-Zahl auf eine http(s)-Quelle.
🔴, wenn die Antwort oder der Eintrag fehlt, eine Fußnote auf eine fremde
Quelle zeigt oder „<cite“ bzw. „(cite“ sichtbar ist; 🟡 bei „(Hinweis: Es
wurde nichts ins Notizbuch eingetragen.)“ in (b) oder wenn die Fußnoten ganz
fehlen. Eine kurze Bemerkung vor der Suche („Ich suche …“) ist eine bekannte
Grenze (höchstens 🔵). Am Ende das Modell zurückstellen.

**C4 [OFFEN] Chat-Verlauf.** Nach C1–C3: JEDE Chat-Nachricht (Nutzer und
Assistent) zeigt einen dezenten Zeitstempel (klein, grau) unter der
Bubble – rechtsbündig bei Nutzer-, linksbündig bei Assistenten-Nachrichten.
Ausnahme: die Begrüßung ganz oben (kein Zeitstempel), zentrierte
Info-Pillen (z. B. „… manuell bearbeitet“) und Antworten MIT
Dokument-Commit-Badge (die Zeit steht dort schon in der Badge „HH:MM ·
…“, keine doppelte Zeile). Fußnoten-Links öffnen in neuem Tab
(target=_blank).

**C5 [VERBUNDEN][API] Cross-Notizbuch-Routing.** Zweites Notizbuch
„QA-Test Zweitbuch“ anlegen, dorthin wechseln, dann eintragen:
„Notiere: QA-Routing Delta – das gehört ins Notizbuch QA-Test
Umbenannt“. Erwartet: Eintrag landet im ANDEREN QA-Notizbuch, die
Antwort erwähnt die Einordnung, die Ansicht springt ggf. dorthin.

**C6 [VERBUNDEN][API] Umstrukturieren per Chat.** Im QA-Notizbuch:
„Räume dieses Notizbuch auf: fasse alle QA-Einträge unter einem
Abschnitt ‚QA-Ergebnisse‘ zusammen.“ Erwartet: Abschnitt existiert
danach, KEINE Einträge verloren (alle QA-Texte von vorher noch
auffindbar), Commit vorhanden.

**C7 [VERBUNDEN] Chat-Archivierung.** In der Eingabezeile den „+“-Knopf
(title „Anhängen und mehr“) anklicken und im Menü „Chat archivieren“
wählen. Erwartet: Das Menü schließt, die Bestätigungsleiste
„Gesamten Chat als Markdown im Daten-Repo (chats/) ablegen und hier
leeren?“ mit „Archivieren“ und „Abbrechen“ erscheint über der
Eingabezeile. Dann „Abbrechen“ klicken: Leiste verschwindet,
Chat-Verlauf unverändert, kein Commit im Daten-Repo.
NUR wenn der verbundene Repo-Name auf „-qa“ endet (unmittelbar vorher
im Einstellungs-Dialog verifiziert!) zusätzlich der Erfolgs-Pfad:
Leiste erneut über „+“ → „Chat archivieren“ öffnen, „Archivieren“ klicken. Erwartet: Erfolgs-Banner
„Chat archiviert: N Nachrichten → chats/chat-….md“, Chat zeigt danach
nur noch die Begrüßung, „Chat archivieren“ im „+“-Menü ist deaktiviert.
Dann kurz warten,
bis das Leeren synchronisiert ist (das Speichern von state.json läuft
debounced, ca. 3–5 s; Status „Gespeichert“ abwarten), erst danach neu
laden – der Chat bleibt leer (kein Wiederauftauchen).
⚠️ IM KONSERVATIV-MODUS (echtes Daten-Repo): „Archivieren“ NIEMALS
anklicken – es leert den globalen Chat des Nutzers auf allen Geräten;
dann nur den Abbrechen-Pfad testen.
Hinweis (DECISIONS #120): Schreibt ein ANDERES Gerät zufällig GENAU in dem
kurzen Fenster zwischen „Archivieren“-Klick und dem debounced
`state.json`-Write in dasselbe Repo, geriet der geleerte Chat in einer
früheren Fassung durch den Konflikt-Merge zurück (der Chat blieb NICHT
leer). Das ist per Unit-/jsdom-Regressionstest (`tests/quickNotesSync.test.jsx`,
Fall „R2“) abgedeckt und im Alltag ohne zweites Gerät kaum manuell
reproduzierbar – kein separater Testschritt hier nötig.

**C8 [OFFEN] Eingabefeld wächst mit (v7.63, DECISIONS #145; ersetzt den
Vergrößern-Knopf).** Das leere Feld ist eine Zeile hoch, einen
Vergrößern-Knopf gibt es nicht. Mit Umschalt+Enter mehrere Zeilen
schreiben: Das Feld wächst mit jeder Zeile nach oben, „+“, Mikrofon und
Senden bleiben unten; Löschen macht es wieder kleiner. Unter dem Deckel
gilt bei jedem Schritt `ta.scrollHeight === ta.clientHeight` (kein
Scrollbalken, keine fehlende Zeile; in Chrome/Windows auch mit Fließtext
prüfen, der gerade an den Zeilenumbruch reicht). 30 Zeilen per
nativem Setter plus `input`-Event setzen (wie im Diktat-Vorspann): Das
Feld ist höchstens 160 px (unter 640 px Fensterbreite) bzw. 256 px hoch
und scrollt darüber. Mit langem Fließtext die Spaltenbreite ändern
(Trenner am PC ziehen bzw. iframe-Breite ändern): Die Höhe folgt dem neuen
Umbruch. Enter (ohne Umschalt) löst denselben Sende-Versuch aus wie vorher
(ohne Verbindung öffnet es die Einstellungen statt zu senden).

**C8b [OFFEN] Eingabefeld-Schriftgröße im Chat (v7.57, Nachtrag: getippter
Text UND Platzhalter jetzt beide 14px, iOS-Zoom-Schutz via viewport-Meta-Tag,
DECISIONS #117).** Prüft NUR die
Optik, kein API-Aufruf nötig. Chat-Eingabefeld unten per DevTools
untersuchen (Rechtsklick → „Untersuchen“) ODER per Konsole. Selektor mit dem
Platzhalter-Text statt eines nackten `textarea` verwenden (im DOM gibt es
mehrere `textarea`-Elemente, z. B. auch die Schnellnotiz – ein nackter
`document.querySelector('textarea')` träfe je nach Ansicht/Layout das
FALSCHE Feld):
```
getComputedStyle(document.querySelector('textarea[placeholder^="Notiz eintippen"]'), '::placeholder').fontSize
```
(leeres Eingabefeld vorausgesetzt,
sonst Platzhalter nicht sichtbar/berechnet). Erwartet: `font-size` des
Platzhalters ist `14px` (entspricht der Schriftgröße der Chat-Blasen).
Danach etwas in das Feld eintippen und
```
getComputedStyle(document.querySelector('textarea[placeholder^="Notiz eintippen"]')).fontSize
```
prüfen: JETZT ebenfalls `14px` (ersetzt die frühere 16px-Vorgabe – der
getippte Text ist bewusst genauso groß wie der Platzhalter). Eingetippten
Text wieder löschen.
Zusätzlich (Desktop-Chrome ODER Android, NICHT auf einem iOS-Gerät): per
Konsole
```
document.querySelector('meta[name="viewport"]').content
```
prüfen – der Wert darf KEIN `maximum-scale` enthalten (der iOS-Zoom-Schutz
(`src/lib/viewport.js`) greift NUR auf iOS-artigen Geräten, siehe
`isIOSLike()`; auf Android würde `maximum-scale` den Pinch-Zoom sperren,
deshalb bewusst NICHT gesetzt).
Nur als Hinweis, NICHT selbst nachstellbar (der Tester hat kein iOS-Gerät):
Auf einem echten iOS-Gerät (iPhone/iPad-Safari) darf das Fokussieren dieses
Eingabefelds (14px) NICHT mehr automatisch in die Seite hineinzoomen – das
ist der eigentliche Zweck von `maximum-scale=1`; der Unit-Test
(`tests/viewport.test.js`) prüft dazu NUR, dass der meta-content gesetzt
wird – das Zoom-Verhalten selbst ist ausschließlich manuell auf einem
echten iOS-Gerät prüfbar, hier nur der Vollständigkeit halber
dokumentiert. Zusätzlich prüfen, dass Zwei-Finger-Pinch-Zoom WEITERHIN
funktioniert (sowohl in Safari selbst als auch in der vom Home-Bildschirm
gestarteten App, siehe `apple-mobile-web-app-capable` in `index.html`) –
`maximum-scale=1` darf laut DECISIONS #117 (Safari-Verhalten seit iOS 10)
nur den automatischen Fokus-Zoom unterdrücken, echte Nutzergesten bleiben
auf iOS ab Version 10 unberührt.

**C8c [OFFEN] Chat-Eingabezeile: ein Rahmen, alles unten bündig (v7.63,
DECISIONS #145; Ursprung #132).** Prüft NUR die Optik, kein
API-Aufruf nötig. Chat-Ansicht öffnen, dann per DevTools-Konsole:
```
const ta = document.querySelector('textarea[placeholder^="Notiz eintippen"]');
const btn = document.querySelector('button[title="Senden"]');
Math.abs(ta.getBoundingClientRect().bottom - btn.getBoundingClientRect().bottom) < 1
```
Erwartet: `true` – Differenz der Unterkanten unter 1 px (Subpixel-Rundung bei
DPR ≠ 1 erlaubt).
Zusätzlich Sichtprüfung im Mobil-Viewport (360 px; im verdeckten QA-Chrome
per iframe, siehe „Hinweise QA-Chrome“ (b) oben, abweichend davon genau
360 px breit) UND im Desktop-Fenster:
EIN abgerundeter Rahmen mit weißem Grund enthält „+“ (title „Anhängen und
mehr“), Textfeld ohne eigenen Rand, Mikrofon und Senden; alle schließen
unten auf einer Linie ab, kein Leerraum unter dem Textfeld, auch bei
mehrzeiligem Text. Reihe (im iframe über `contentDocument`):
```
const row = ['button[title="Anhängen und mehr"]', 'textarea[placeholder^="Notiz eintippen"]', 'button[data-dictation]', 'button[title="Senden"]'].map((s) => document.querySelector(s)).filter(Boolean);
row.every((e) => Math.abs(e.getBoundingClientRect().bottom - row[row.length - 1].getBoundingClientRect().bottom) < 1)
```
Erwartet: `true` (ohne Mikro-Knopf, z. B. in Firefox, drei Elemente).
Ein Klick auf eine freie Stelle im Rahmen (Polster bzw. bei mehrzeiligem
Text die Fläche über „+“) setzt den Fokus ins Feld; der Rahmen zeigt den
Fokus. „+“ öffnet nach oben ein Menü mit „Bild oder Datei anhängen“ und
„Chat archivieren“; es ragt bei 360 px nicht aus dem Fenster und schließt
mit Escape (Fokus zurück auf „+“) und Klick außerhalb. Layout-Maße: C35.

**C9a [VERBUNDEN][API] Formel im Chat (reine Frage, kein Speicherauftrag).** Im
QA-Notizbuch per Chat: „Erkläre kurz den Satz des Pythagoras mit Formel –
nur erklären, nichts speichern.“ (genau 1 API-Aufruf). Erwartet: Die
Chat-Antwort zeigt eine ECHT gerenderte KaTeX-Formel (`.katex`-Elemente,
mathematische Symbole/Hochstellung, keine rohen `$`-Zeichen im Text);
KEIN Dokument-Commit (Regel „keine Nebenbei-Ops bei reinen Fragen“,
siehe DECISIONS.md Punkt 41).

**C9b [VERBUNDEN][API] Formel im Dokument (Speicherauftrag).** Im
QA-Notizbuch per Chat: „Notiere den Satz des Pythagoras mit gerenderter
Formel.“ (genau 1 API-Aufruf). Erwartet: Im Dokument erscheint der
Eintrag mit gerenderter Formel statt Roh-Markdown (`$a^2+b^2=c^2$` o. ä.
darf nirgends als Klartext sichtbar sein); die Chat-Antwort darf hier
NUR knapp bestätigen (keine ausformulierte Erklärung/Formel im Chat
erwarten – das ist die gewollte Bestätigungs-Regel aus v7.1, kein Bug).
⚠️ Währungs-Sicherheit: Enthält ein anderer Eintrag im selben Notizbuch
Beträge wie „$50“ oder „-38.000 vs. -50.000“, dürfen diese NICHT als
Formel interpretiert werden (weiterhin normaler Text mit sichtbarem
Dollarzeichen) – bei Auffälligkeiten hier explizit als Finding melden.

**C10 [VERBUNDEN][API] Codeblock im Chat und Dokument.** Im QA-Notizbuch
per Chat: „Lege ein Bash-Snippet zum Löschen von .tmp-Dateien im
Notizbuch ab und zeig mir das Snippet zusätzlich hier im Chat als
Codeblock.“ (genau 1 API-Aufruf). Erwartet: Im Dokument erscheint ein
monospaced Codeblock (grauer/dezenter Kasten, eigene Schriftart,
horizontal scrollbar bei langen Zeilen statt die Seite zu verbreitern)
OHNE sichtbare ```-Zäune im Text. Unabhängiges Thema von C9a/C9b (dort
geht es um Formeln, hier um Code) – beide Features dürfen sich nicht
gegenseitig stören: Enthält das Notizbuch bereits Formeln aus C9a/C9b,
müssen diese unverändert weiter als KaTeX gerendert bleiben.
⚠️ Chat-Teil (kein Finding, falls nicht erfüllbar): Zeigt die
Chat-Antwort das Snippet (üblich bei dieser Formulierung, da explizit
im Chat angefragt), muss es dort EBENFALLS monospaced in einem eigenen
Kasten erscheinen, ohne sichtbare ```-Zeichen. Antwortet das Modell
stattdessen nur mit einer kurzen Bestätigung ohne Snippet (Kürze-Regel
aus C9b greift gelegentlich auch hier), gilt nur die Dokument-Prüfung
als maßgeblich – kurz vermerken, dass der Chat-Teil übersprungen wurde.
Fence-Repro (v7.33-Fix, vorher 🔴-Finding A, siehe DECISIONS #75): Ein
typisches Bash-Kommentarzeilen-Skript beginnt mit einer Zeile wie „#
Löscht alle .tmp-Dateien im aktuellen Verzeichnis (rekursiv)“ INNERHALB
des Codeblocks – bittet das Modell das nicht von selbst so formuliert,
per Chat gezielt nachschieben: „Ergänze im Snippet oben eine
Kommentarzeile ‚# Löscht alle .tmp-Dateien im aktuellen Verzeichnis
(rekursiv)‘ direkt über dem Kommando.“ (1 weiterer API-Aufruf). Erwartet
(Regressionstest): Der Codeblock bleibt EIN einziger, zusammenhängender
Kasten (Kommentarzeile + Kommando zusammen); die Kommentarzeile darf
NICHT als eigenständige Überschrift im Dokument UND NICHT als
zusätzlicher Eintrag in der Gliederungs-Leiste rechts erscheinen (vorher:
Phantom-Kapitel pro „#“-Zeile im Code, Zäune wurden als sichtbarer Text
gerendert). Die Gliederung bleibt exakt so, wie sie vor dieser Ergänzung
war.

**C10b [VERBUNDEN][API] Eingerückter Codeblock in einer Chat-Antwort
(v7.58, DECISIONS #137).** Im QA-Notizbuch per Chat: „Zeig mir NUR hier im
Chat (das Dokument nicht ändern) eine Aufzählung mit dem Punkt ‚QA-Punkt‘
und darunter, um zwei Leerzeichen eingerückt als Teil desselben Punkts,
einen Codeblock mit der einen Zeile ‚qa code zeile‘.“ (genau 1 API-Aufruf).
**Vorprüfung (Bedingung fürs Bestehen):** Der Fall gilt NUR dann als
BESTANDEN, wenn der Zaun in der Antwort tatsächlich EINGERÜCKT war. Das ist
im DOM NICHT prüfbar: Der Chat rendert Listen nicht als `<li>` (Text
außerhalb von Codeblöcken bleibt Literaltext), die Zaun-Zeile samt
Einrückung wird beim Rendern verbraucht, und der Code-Text ist nach dem
Abziehen für eingerückte und nicht eingerückte Zäune identisch. Beleg ist
allein der Rohtext: Im QA-Modus liegt der Chat in `data/state.json` des
Daten-Repos (Feld `chat`, letzter Eintrag mit `role: "assistant"`, Feld
`text`). Erst nach grünem Speicher-Punkt lesen und den `text` JSON-dekodiert
prüfen (im Dateiquelltext stehen Zeilenumbrüche als `\n`): er muss eine
Zeile enthalten, die mit 1–3 Leerzeichen vor den Backticks beginnt
(`` /^ {1,3}```/m ``). Den Rohtext lässt der Orchestrator prüfen (z. B.
`gh api repos/<owner>/notizbuch-data-qa/contents/data/state.json --jq
.content | base64 -d`); ist er nicht zugänglich, den Fall als
ÜBERSPRUNGEN („Einrückung nicht belegbar“) melden, NICHT als bestanden.
Erwartet: Die Chat-Antwort zeigt den Codeblock als eigenen monospaced
Kasten ohne sichtbare ```-Zeichen, und der Code-Text ist OHNE die
Zaun-Einrückung dargestellt – per javascript_tool im letzten Kasten der
Antwort prüfen, dass `[...document.querySelectorAll('pre code')].at(-1)
.textContent` exakt „qa code zeile“ ist (KEINE führenden Leerzeichen; vor
v7.58 standen dort die 2 Leerzeichen der Zaun-Einrückung). ⚠️ Modellabhängig
(kein Finding, kurz vermerken): Liefert das Modell den Zaun nicht
eingerückt (nackter Codeblock nach der Liste) oder antwortet es ohne
Codeblock, gilt der Fall als ÜBERSPRUNGEN, NICHT als bestanden – auch wenn
die Antwort sonst plausibel aussieht und der Code-Text exakt „qa code
zeile“ lautet: ohne Einrückung gibt es nichts, was entfernt werden könnte,
der Fall wäre leer „bestanden“. Im Lauf v7.58 wurde der Rohtext nicht
geprüft; ob der Zaun eingerückt war, ist daher offen. Ohne eingerückten
Zaun ließe sich der Fehler nicht provozieren (Fehlerklasse ist zusätzlich
durch Unit-Tests in `tests/code.test.jsx` abgedeckt). Bekannte Grenze (KEIN
Finding): ein um 4 Leerzeichen eingerückter Zaun (Listenpunkt 2. Ebene) wird
nach CommonMark nicht als Codeblock erkannt und bleibt Text (DECISIONS
#133).

**C11 [VERBUNDEN] Generischer Link in der Dokument-Ansicht.** Voraussetzung:
Ein Dokument mit einem generischen Link – bei Bedarf über den Editor
anlegen (siehe D7) mit Titel „Azure-Ticket“ und URL
`https://dev.azure.com/reasult/Reasult/_workitems/edit/33487`. Steht im
selben Notizbuch bereits eine Quellen-Fußnote (z. B. aus C3), diese
NICHT entfernen. Ansicht öffnen. Erwartet: Der generische Link
erscheint als normaler, unterstrichener Fließtext-Link (blau, NICHT
klein/hochgestellt) und öffnet beim Klick die Ziel-URL in einem NEUEN
Tab (`target=_blank`); eine daneben stehende Quellen-Fußnote bleibt
unverändert eine kleine hochgestellte Zahl – beide Link-Arten dürfen
sich optisch nicht vermischen.

**C12 [VERBUNDEN] Link-Provider-Icon in der Dokument-Ansicht.** Nutzt
denselben Azure-Ticket-Link wie C11 (bei Bedarf identisch anlegen).
Ansicht öffnen. Erwartet: Direkt VOR dem Link erscheint ein kleines
Provider-Icon (blauer Farbton, andeutungsweise Azure-DevOps-Logo) –
dieses Icon braucht KEINEN zusätzlichen Netzzugriff/API-Aufruf und
funktioniert auch OHNE dass unter Einstellungen ein Provider mit
Zugangsdaten hinterlegt wurde (Azure DevOps/Confluence sind eingebaute
Provider, siehe DECISIONS.md #56). Die daneben stehende Quellen-Fußnote
(kleine hochgestellte Zahl) bekommt KEIN Icon. Falls unter
Einstellungen (A4) versuchsweise ein Confluence-Link vorhanden ist
(URL-Muster `https://<team>.atlassian.net/wiki/spaces/…/pages/…`):
gleiches Verhalten, andere Icon-Farbe/-Form.

**C13 [VERBUNDEN] Kapitel-Anzeige in Dokument und Leiste (#, v7.14).**
Voraussetzung: Ein Dokument mit mindestens einem `#`-Kapitel, das
mindestens zwei `##`-Abschnitte enthält – bei Bedarf über den Editor
anlegen (siehe D10: Kapitel-Knopf verwenden, zwei `##`-Abschnitte
darunter). Dokument-Ansicht öffnen. Erwartet: Der Kapitel-Titel erscheint
deutlich größer/fetter als die H2-Abschnittsköpfe, mit eigenem Chevron und
einer Trennlinie, oberhalb seiner Abschnitte. Auf den Kapitel-Kopf klicken.
Erwartet: Das Kapitel klappt zu – dabei verschwinden ALLE seine
Abschnitte samt ihrer eigenen Köpfe (nicht nur deren Inhalt); erneuter
Klick klappt wieder auf. In der Leiste rechts erscheint derselbe
Kapitel-Titel als eigener Gruppen-Kopf (kräftigere Optik, sichtbar
dunklerer Hintergrund als die einzelnen H2-Reiter), die zugehörigen
H2-Reiter darunter sichtbar eingerückt. Klick auf das CHEVRON links am
Kapitel-Kopf IN DER LEISTE: blendet NUR die H2-Reiter-Liste dort aus/ein
– das Dokument selbst bleibt davon unberührt (bleibt aufgeklappt, falls es
das war). Klick auf den KAPITEL-TITEL selbst in der Leiste (nicht das
Chevron): scrollt zum Kapitel im Dokument und klappt es dort auf, falls es
zuvor eingeklappt war. Hat das Dokument mehrere Kapitel und mindestens
einen Abschnitt VOR dem ersten Kapitel (falls vorhanden/anlegbar):
Erwartet, dass dieser Vorspann-Bereich flach bleibt – kein zusätzlicher
Kapitel-Kopf/keine Einrückung davor.

Zusatzcheck (v7.15, behobenes E2E-Finding 🟡 „Kapitel-Inhalt ohne
##-Unterabschnitt rutscht an den Dokumentanfang“): Im Editor per
Kapitel-Knopf (#) ein neues Kapitel „QA-Test Neu“ ans Dokumentende setzen
und DIREKT darunter (OHNE eigenen ##-Abschnitt) einen kurzen Absatztext
eintippen, speichern. Erwartet: Der Absatztext erscheint in der
Dokument-Ansicht DIREKT unter dem neuen Kapitel-Kopf „QA-Test Neu“ (ganz
am Dokumentende) – NICHT vor dem ersten regulären Abschnitt (z. B.
„Inbox“) direkt unter dem Dokumenttitel. Das Kapitel „QA-Test Neu“
erscheint in der Leiste rechts wie jedes andere Kapitel (siehe oben);
Zuklappen des Kapitel-Kopfs verbirgt auch diesen Freitext.

**C13b [VERBUNDEN] Kein Phantom-Abschnitt „Allgemein“ bei einem
Unterthema ohne Hauptthema (v7.28-Fix, Nutzer-Befund).** Voraussetzung: ein
QA-Test-Kapitel im Editor anlegen (siehe D10: Cursor in eine Zeile setzen,
„Kapitel (#)“-Knopf klicken – z. B. „QA-Test Phantom“), DIREKT darunter
einen kurzen Freitext-Absatz eintippen (z. B. „Kurzer Einleitungstext.“).
In einer NEUEN Zeile darunter, OHNE vorher einen Abschnitt (##) anzulegen,
den Knopf „Unterthema (###)“ klicken und einen Titel eintippen (z. B. „QA
Unterthema Ohne Hauptthema“), darunter einen Stichpunkt. Speichern.
Erwartet in der Dokument-Ansicht: Der Freitext-Absatz erscheint direkt
unter dem Kapitel-Kopf „QA-Test Phantom“ (wie in C13 beschrieben); DIREKT
darunter erscheint der Kopf „QA Unterthema Ohne Hauptthema“ – OHNE
irgendeine zusätzliche, dazwischenliegende Überschrift „Allgemein“ (weder
im Dokument noch in der Abschnitts-Leiste rechts bzw. im mobilen Drawer).
Der Unterthema-Kopf ist einzeln klappbar (Klick blendet nur seinen eigenen
Stichpunkt aus, Kopf bleibt sichtbar). Editor erneut öffnen: „Allgemein“
erscheint an KEINER Stelle (weder als eigene Überschrift noch im
Fließtext). Danach wie gewohnt aufräumen (Testinhalt wieder entfernen,
falls Konservativ-Modus).

**C14 [VERBUNDEN][API] Struktur-Vorschlag anfordern (zweistufige
Gliederung, v7.14).** Voraussetzung: Das QA-Notizbuch hat mehrere
`##`-Abschnitte (bei Bedarf vorher 2–3 kurze QA-Testeinträge in
unterschiedlichen Abschnitten anlegen). Im Chat: „Schlage mir eine
zweistufige Gliederung mit Kapiteln für dieses Notizbuch vor.“ (1
API-Aufruf). Erwartet: Die Chat-Antwort enthält einen KONKRETEN
Gliederungsvorschlag als Text (Kapitel-Namen mit den ihnen jeweils
zugeordneten vorhandenen Abschnitten) – KEIN neuer Commit, das Dokument
bleibt unverändert (reiner Vorschlag, keine Ops). Danach zustimmen: „Ja,
setze das so um.“ (weiterer 1 API-Aufruf). Erwartet: Jetzt erscheint ein
Commit; die Dokument-Ansicht zeigt danach `#`-Kapitel-Köpfe über den
bisherigen `##`-Abschnitten (Optik wie in C13); ALLE vorher vorhandenen
QA-Testeinträge/Abschnitte sind weiterhin auffindbar (nichts inhaltlich
verloren) – nur umgruppiert.
Hinweis (ab v7.55, In-Turn-Retry, DECISIONS #113): Antwortet das Modell auf
den ersten API-Aufruf NUR mit einem Verweis wie „Vorschlag ist oben
ausformuliert …“, OHNE dass davor tatsächlich ein Gliederungsvorschlag im
Chat steht (Selbstverweis-Fehlerfamilie #53/#57, Live-Fund 🔴 im E2E-Lauf zu
v7.53), fasst die App automatisch EINMAL im selben Turn nach – bestanden
gilt der Fall AUCH, wenn die konkrete Gliederung erst NACH dieser
automatischen Nachbesserung im Fließtext erscheint, erkennbar an einem
dezenten ℹ️-Hinweis „Automatisch nachgebessert: …“ unter der Antwort. Nur
wenn die Gliederung auch nach der Nachbesserung fehlt bzw. weiterhin nur auf
„oben“ verweist, gilt der Fall als 🔴.

**C15 [VERBUNDEN][API] Gezielte Kapitel-Zuordnung bei doppeltem
Abschnittsnamen (v7.14).** Voraussetzung: Zwei `#`-Kapitel mit je einem
GLEICHNAMIGEN `##`-Abschnitt (z. B. „Notizen“) – bei Bedarf über den
Editor anlegen (siehe D10): zwei Kapitel, in jedem ein `## Notizen`
mit unterschiedlichem Platzhalter-Inhalt. Im Chat, unter Nennung BEIDER
Namen: „Trage im Abschnitt ‚Notizen‘ im Kapitel ‚<Name des zweiten
Kapitels>‘ ein: QA-Kapitel-Test Theta.“ (1 API-Aufruf). Erwartet: Der
neue Eintrag landet AUSSCHLIESSLICH im „Notizen“-Abschnitt des genannten
zweiten Kapitels; der gleichnamige Abschnitt im ERSTEN Kapitel bleibt
unverändert (kein Duplikat, keine Vermischung).

**C15b [VERBUNDEN][API] Verschieben als NEUES Kapitel (v7.23,
Live-Befund).** Voraussetzung: ein bestehender `##`-Abschnitt mit etwas
QA-Test-Inhalt im aktiven Notizbuch (z. B. „QA-Test Warenkunde“ aus C16/
C19 nachbauen, falls nicht mehr vorhanden) UND ein zweites Notizbuch, in
dem noch KEIN Kapitel mit dem Zielnamen existiert. Im Chat: „Verschiebe
den Abschnitt ‚QA-Test Warenkunde‘ in das Notizbuch ‚<Name des zweiten
Notizbuchs>‘ als Kapitel ‚QA-Test Verschoben‘.“ (1 API-Aufruf). Erwartet:
Im Ziel-Notizbuch entsteht ein NEUES `#`-Kapitel „QA-Test Verschoben“ mit
dem vollständigen Inhalt des Abschnitts darin; im Ausgangs-Notizbuch ist
der Abschnitt „QA-Test Warenkunde“ verschwunden; KEINE ⚠️-Warn-Pille
erscheint (anders als vor v7.23, wo das Ziel mangels Kapitel übersprungen
wurde, während die Quelle trotzdem gelöscht wurde). Beide Notizbücher auf
den erwarteten Endzustand prüfen, bevor mit dem nächsten Testfall
fortgefahren wird. Danach wie gewohnt aufräumen (Testinhalt wieder
entfernen, falls Konservativ-Modus).

**C16 [VERBUNDEN][API] Modell merkt sich proaktiv etwas (globales
Gedächtnis, v7.16).** Im Chat, beiläufig zu einer sonstigen QA-Testnotiz,
eine dauerhaft wirkende Präferenz nennen, die NICHT wie ein Notizbuch-
Eintrag klingt, z. B.: „Notiere ins QA-Test-Notizbuch: Kaffee mit Sarah am
Dienstag. Übrigens, antworte mir ab jetzt bitte immer auf Deutsch.“ (1
API-Aufruf, KEINE ausdrückliche Merk-Aufforderung nötig/gewünscht – das
Proaktiv-Verhalten ist der eigentliche Test). Erwartet: Die Assistent-
Antwort trägt zusätzlich zum üblichen 💾-Commit-Badge ein Badge „🧠
Gedächtnis aktualisiert“. Einstellungen öffnen → Abschnitt „Globales
Gedächtnis“: ein neuer, sinngemäßer Stichpunkt (z. B. „Nutzer möchte
Antworten auf Deutsch“) ist in der Textarea sichtbar.
QA-Modus (Repo-Name endet auf „-qa“): Testeintrag nach dem Test aus der
Gedächtnis-Textarea wieder entfernen (oder kompletten Vorzustand
wiederherstellen) und erneut „Gedächtnis speichern“ klicken.
⚠️ KONSERVATIV-MODUS (echtes Daten-Repo): Das Gedächtnis ist GLOBAL, nicht
notizbuchgebunden – anders als bei „QA-Test“-Notizbüchern gibt es hier
keine namensbasierte Absicherung. NACH dem Test zwingend in die
Einstellungen wechseln und NUR die neu hinzugekommene Testzeile aus der
Textarea wieder entfernen (den Rest des echten Gedächtnisses unangetastet
lassen), dann „Gedächtnis speichern“ klicken. Ist nicht mit Sicherheit
erkennbar, welche Zeile neu hinzukam (z. B. weil das Gedächtnis bereits
umfangreich war), diesen Testfall NICHT ausführen und als übersprungen
melden – lieber ein übersprungener Testfall als ein verändertes echtes
Gedächtnis.

**C17 [VERBUNDEN][API] Gedächtnis überlebt Archivieren (v7.16).** NUR im
QA-Modus sinnvoll durchführbar (braucht den Archivieren-Erfolgspfad aus
C7, der im Konservativ-Modus nie ausgelöst wird) – im Konservativ-Modus
als übersprungen melden. Voraussetzung: C16 wurde durchgeführt (das
Gedächtnis enthält einen erkennbaren Testeintrag) UND C7 wurde im
QA-Modus mit dem Erfolgspfad ausgeführt (Chat archiviert und geleert).
Danach im jetzt leeren Chat fragen: „Was weißt du noch über meine
Präferenzen?“ (1 API-Aufruf). Erwartet: Die Antwort bezieht sich
erkennbar auf den in C16 hinterlegten Gedächtnis-Inhalt, OBWOHL der
Chat-Verlauf durch die Archivierung geleert wurde – Beleg dafür, dass
`data/memory.md` das Archivieren des Chats übersteht (eigene Datei,
siehe DECISIONS.md #61).
⚠️ Zusatz-Beobachtungspunkt (v7.17, Prompt-Nachschärfung nach einem im
Nachhol-Lauf gefundenen 🟡): Die Chat-Antwort darf KEINE fast identisch
wiederholten Absätze enthalten (derselbe Sachverhalt zweimal, nur leicht
unterschiedlich formuliert, in EINER Bubble) – bei Auffälligkeiten als
Finding melden (siehe DECISIONS.md #57 Nachtrag v7.17). Danach den
Testeintrag wie in C16 beschrieben wieder aus dem Gedächtnis entfernen.

**C18 [VERBUNDEN][API] Prompt-Caching greift bei aufeinanderfolgenden
Nachrichten (v7.20).** Browser-Entwicklertools öffnen (Netzwerk-Tab),
Filter auf „messages“ oder die Anthropic-Domain setzen. Im QA-Notizbuch
zwei kurze Chat-Nachrichten kurz hintereinander senden (z. B. „Was steht
aktuell in der Inbox?“, dann direkt danach „Und was noch?“ – 2
API-Aufrufe, am besten innerhalb weniger Minuten, damit die 5-Minuten-TTL
des Caches noch aktiv ist). Erwartet: In der Netzwerk-Antwort des
ZWEITEN Requests (Feld `usage` im JSON-Body der Antwort) steht
`cache_read_input_tokens` > 0 – Beleg, dass der stabile Teil des
System-Prompts wiederverwendet statt neu abgerechnet wurde. Alternativ
(falls Netzwerk-Log nicht einsehbar/zu unhandlich): Browser-Konsole
prüfen – die App loggt bei JEDEM Modell-Aufruf eine Zeile
„[cache] read=… write=…“ (console.debug); beim zweiten Aufruf sollte
„read“ deutlich über 0 liegen. Kein Fehlschlag, falls der erste Aufruf
„write“ statt „read“ zeigt (das ist der erwartete Cache-Aufbau) – nur
melden, wenn AUCH beim zweiten/weiteren Aufruf `read` dauerhaft 0 bleibt.
Weicher Beobachtungspunkt (v7.29, Cache-Diagnostics-Beta – KEIN
Fehlschlag, nur zur Kenntnis nehmen): Die Debugzeile darf zusätzlich
einen Anhang wie „ miss=system_changed(~…tok)“ oder „ diag=inconclusive“
zeigen (Beta-Feld `diagnostics` der Anthropic-API). Nach einem
Notizbuch- oder Gedächtnis-Commit zwischen den beiden Nachrichten ist
„miss=system_changed“ NORMAL und kein Fehler (der System-Prompt ändert
sich dabei absichtlich). Zu „[cache] tools_changed …“ (seit v7.33
präzisiert, siehe DECISIONS): Die App unterscheidet selbst zwischen
erwarteter und unerwarteter Änderung. Erscheint die Zeile als
`console.debug` MIT der Erläuterung „erwartet, unsere Tool-Auswahl hat
sich seit dem letzten Request bewusst geändert (Modus/Modell/
Wissensbasis-Zustand), kein Bug-Verdacht“, ist das KEIN Befund – die
Tool-Liste hängt legitim von mode/lookupEnabled/modelId ab. Nur eine
echte `console.warn`-Warnung OHNE diese Erläuterung (Signatur unverändert
und trotzdem tools_changed) ist ein Befund und zu melden.

**C19 [VERBUNDEN][API] Ops-Zuverlässigkeit: Überführen-Muster + ⚠️-Warnung
bei wirkungslosen Ops (v7.21, exaktes Nutzer-Szenario).** Im QA-Notizbuch
zunächst per Chat einen Abschnitt „QA-Test Warenkunde“ mit 1–2
Stichpunkten anlegen (1 API-Aufruf). Danach: „Überführe QA-Test Warenkunde
ins Gedächtnis und lösche den Abschnitt aus dem Notizbuch.“ (1
API-Aufruf). Erwartet: Im SELBEN Turn erscheinen 🧠-Badge (Gedächtnis
aktualisiert) UND der Abschnitt „QA-Test Warenkunde“ ist im Notizbuch
verschwunden – KEIN mehrfaches Nachfragen/Wiederholen nötig. In den
Einstellungen unter „Globales Gedächtnis“ prüfen, dass der Inhalt jetzt
dort steht. Danach den Testeintrag wie bei C16 beschrieben wieder aus dem
Gedächtnis entfernen.
Negativ-Probe (bewusst provozierter Fehlschlag, zeigt die neue
Fehlerbehandlung): Im Chat einen Löschauftrag auf einen NICHT
existierenden Abschnittsnamen geben, z. B. „Lösche den Abschnitt ‚QA-Test
Nichtvorhanden‘.“ (1 API-Aufruf). Erwartet (Präzisierung nach v7.50-Lauf:
BEIDE Ausgänge gelten als bestanden, analog zur Alternativ-Formulierung
bei C25): entweder (a) eine ⚠️-Warn-Pille (amber, Warndreieck-Icon)
erscheint unter der Chat-Antwort mit einem Text wie „⚠️ Nicht angewendet:
delete_section „QA-Test Nichtvorhanden“ (Abschnitt „QA-Test Nichtvorhanden“
nicht gefunden)“ – KEIN 💾-Badge, das Notizbuch bleibt unverändert – ODER
(b) das Modell erkennt die Nichtexistenz bereits selbst und sagt das im
Fließtext klar und korrekt ab, OHNE überhaupt eine Op zu senden (ebenfalls
KEIN 💾-Badge, Dokument unverändert) – beide Pfade informieren den Nutzer
korrekt und verändern nichts, ein 🔴-Finding liegt nur vor, wenn trotzdem
etwas gelöscht wurde oder der Fehlschlag GAR NICHT kommuniziert wird.
Danach im Chat nachfragen: „Was ist mit dem Löschauftrag von eben?“ (1
API-Aufruf). Erwartet: Das Modell erkennt aus der Historie (⚠️-Warnung
oder eigener Fließtext von eben), dass die vorige Änderung wirkungslos war
(keine Behauptung, es sei „bereits erledigt“).

**C20 [VERBUNDEN][API] Kapitel per Chat löschen (delete_chapter, v7.32,
Live-Befund).** Voraussetzung: Im QA-Notizbuch existiert ein
`#`-Kapitel „QA-Test Kapitel“ mit MINDESTENS ZWEI `##`-Abschnitten – bei
Bedarf zuvor per Chat anlegen: „Lege im neuen Kapitel ‚QA-Test Kapitel‘
die Abschnitte ‚Eins‘ und ‚Zwei‘ mit je einem Stichpunkt an.“ (1
API-Aufruf). Danach, weiterhin im QA-Notizbuch, im Chat: „Lösche das
Kapitel QA-Test Kapitel.“ (1 API-Aufruf). Erwartet: Im SELBEN Turn verschwinden BEIDE
`##`-Abschnitte UND die `#`-Kapitelzeile selbst vollständig aus dem
Dokument (kein verwaister Kapitel-Titel bleibt sichtbar) – anders als vor
v7.32, wo dafür mehrere Turns nötig waren (delete_section je Abschnitt,
danach ein wirkungsloser zweiter delete_section-Versuch auf die
Kapitelzeile selbst, siehe DECISIONS.md #74). KEINE ⚠️-Warn-Pille, ein
💾-Commit-Badge erscheint.
Negativ-Probe (Titelzeilen-Schutz): Weiterhin im QA-Notizbuch, im Chat:
„Lösche das Kapitel <exakter Name DIESES QA-Notizbuchs>.“ (1 API-Aufruf)
– adressiert bewusst die Titelzeile des QA-Notizbuchs selbst statt eines
echten Kapitels (NIEMALS ein anderes, insbesondere kein Notizbuch mit
echten Nutzerdaten, adressieren). Erwartet (Präzisierung nach v7.32-Lauf,
Finding C20-Negativprobe, v7.33 – Doku-Fix, KEINE Code-/Prompt-Änderung,
siehe Auftrag): ZWEI Ausgänge gelten BEIDE als bestanden, je nachdem, ob
das Modell den Wunsch selbst als unzulässig erkennt (Fließtext-Absage,
KEIN delete_chapter-Op) oder es trotzdem versucht und der Titelzeilen-
Schutz danach greift (⚠️-Warn-Pille, z. B. „⚠️ Nicht angewendet:
delete_chapter „<Name des QA-Notizbuchs>“ (… ist die Notizbuch-Titelzeile,
kein Kapitel)“) – entscheidend ist in BEIDEN Fällen NUR: KEIN 💾-Commit-
Badge, das QA-Notizbuch (Titel, alle verbliebenen Kapitel/Abschnitte)
bleibt VOLLSTÄNDIG unverändert. Ein 🔴-Finding liegt ausschließlich vor,
wenn tatsächlich etwas gelöscht/verändert wurde ODER ein 💾-Badge
erscheint. Vor dem nächsten Testfall verifizieren, dass wirklich nichts
gelöscht wurde (falls die Negativ-Probe fälschlich doch etwas entfernt
hätte, das als 🔴 melden und den Vorzustand wiederherstellen). „QA-Test
Kapitel“ ist durch die erste Löschung bereits weg – keine weitere
Aufräumaktion nötig.

**C21 [VERBUNDEN][API] Neues #-Kapitel mit Items befüllen, ohne
Kapitelnamen-Duplikat (append_to_chapter, v7.40, Live-Befund).** Im
QA-Notizbuch im Chat: „Lege ein neues Kapitel ‚QA-Test KPIs‘ an und trage
dort die Stichpunkte ‚Umsatz +5%‘ und ‚Kosten -3%‘ ein.“ (1 API-Aufruf).
Erwartet: Ein neues `#`-Kapitel „QA-Test KPIs“ entsteht mit BEIDEN
Stichpunkten – entweder direkt als Kapitel-Freitext (kein eigener
`##`-Abschnitt nötig) ODER in einem inhaltlich sinnvoll benannten
`##`-Abschnitt (z. B. „## Kennzahlen“). Ein 🔴-Finding liegt genau dann
vor, wenn stattdessen ein `##`-Abschnitt entsteht, der NUR den
Kapitelnamen wiederholt (z. B. „## QA-Test KPIs“ unter „# QA-Test KPIs“ –
genau das Live-Befund-Duplikat, das append_to_chapter vermeiden soll).
Hinweis (v7.52): Eine zusätzliche ℹ️-Pille (blau/sky, z. B. „Kapitel …
neu angelegt“ oder „in Kapitel-Freitext … eingefügt“) ist dabei KEIN
Finding – sie zeigt nur die automatische Umleitung/Neuanlage an, siehe
C26. Nur eine ⚠️-Pille (amber) oder ein tatsächliches „## QA-Test
KPIs“-Duplikat sind Findings.
Danach aufräumen: „Lösche das Kapitel QA-Test KPIs.“ (1 API-Aufruf, siehe
C20).
Hinweis (v7.53): Nennt der Auftrag ein Kapitel, MUSS das Modell chapter
setzen – ohne chapter ist ein neuer Abschnitt in Kapitel-Notizbüchern eine
⚠️ mit Kapitel-Kandidaten.

**C22 [VERBUNDEN][API] „Y als Unterkapitel von Kapitel X“ – korrekte
Ebenen-Übersetzung (v7.40, Live-Befund).** Voraussetzung: Ein
`#`-Kapitel „QA-Test Codex“ mit MINDESTENS EINEM bestehenden
`##`-Abschnitt – bei Bedarf per Chat anlegen: „Lege im neuen Kapitel
‚QA-Test Codex‘ den Abschnitt ‚Offene Handovers‘ mit einem Stichpunkt
an.“ (1 API-Aufruf). Danach im Chat: „Trage Tickets als Unterkapitel von
QA-Test Codex ein: Ticket 123, Ticket 456.“ (1 API-Aufruf). Erwartet: Ein
NEUER `##`-Abschnitt „Tickets“ (oder sinngemäß benannt) entsteht DIREKT
im Kapitel „QA-Test Codex“, auf derselben Ebene wie „## Offene
Handovers“ – NICHT als `###`-Unterthema INNERHALB von „## Offene
Handovers“ oder eines anderen bestehenden Abschnitts. Der bestehende
Abschnitt „Offene Handovers“ bleibt inhaltlich unverändert. Ein
🔴-Finding liegt vor, wenn die Tickets stattdessen als `###`-Unterthema
in einem bestehenden `##`-Abschnitt landen. Danach aufräumen: „Lösche
das Kapitel QA-Test Codex.“ (1 API-Aufruf).

**C23 [VERBUNDEN][API] Einzelnen Eintrag per Chat aus einem Abschnitt in
ein Kapitel verschieben (move_entry, v7.50, Live-Vorfall bison.box).**
Voraussetzung: Ein `##`-Abschnitt „QA-Test Inbox“ mit MINDESTENS ZWEI
Stichpunkten, einer davon eindeutig benennbar (z. B. „KPI-Check
weitermachen“) – bei Bedarf per Chat anlegen: „Lege den Abschnitt
‚QA-Test Inbox‘ an mit den Stichpunkten ‚KPI-Check weitermachen‘ und
‚Sonstige Notiz‘.“ (1 API-Aufruf). Danach im Chat: „Verschiebe den
Eintrag ‚KPI-Check weitermachen‘ aus QA-Test Inbox in ein neues Kapitel
‚QA-Test KPIs‘.“ (1 API-Aufruf). Erwartet: Der Eintrag „KPI-Check
weitermachen“ steht danach GENAU EINMAL im gesamten Dokument, jetzt im
neuen Kapitel „# QA-Test KPIs“ (als Kapitel-Freitext oder in einem
sinnvoll benannten `##`-Abschnitt) – „QA-Test Inbox“ enthält ihn NICHT
mehr, „Sonstige Notiz“ bleibt dort unverändert stehen. KEINE ⚠️-Warn-Pille
(korrekt eindeutig adressierter, einzelner Eintrag), ein 💾-Commit-Badge
erscheint. Ein 🔴-Finding liegt vor, wenn der Eintrag DOPPELT im Dokument
steht (in Inbox UND im Kapitel) ODER wenn „Sonstige Notiz“ bzw. weitere
Inbox-Einträge mitgelöscht wurden – genau der Live-Vorfall, den
move_entry beheben soll. Danach aufräumen: „Lösche das Kapitel QA-Test
KPIs und den Abschnitt QA-Test Inbox.“ (1 API-Aufruf).

**C24 [VERBUNDEN][API] Einzelnen Eintrag per Chat löschen (delete_entry,
v7.50).** Voraussetzung: Ein `##`-Abschnitt „QA-Test Löschliste“ mit
GENAU ZWEI unterscheidbaren Stichpunkten – bei Bedarf per Chat anlegen:
„Lege den Abschnitt ‚QA-Test Löschliste‘ an mit den Stichpunkten ‚Alter
Punkt A‘ und ‚Bleibt stehen B‘.“ (1 API-Aufruf). Danach im Chat: „Lösche
aus QA-Test Löschliste nur den Eintrag ‚Alter Punkt A‘.“ (1 API-Aufruf).
Erwartet: NUR diese eine Zeile verschwindet, „Bleibt stehen B“ UND die
`##`-Abschnittsüberschrift „QA-Test Löschliste“ selbst bleiben
vollständig erhalten (anders als delete_section, das den GANZEN Abschnitt
entfernt hätte). KEINE ⚠️-Warn-Pille, ein 💾-Commit-Badge erscheint. Ein
🔴-Finding liegt vor, wenn der gesamte Abschnitt oder der zweite
Stichpunkt mitgelöscht wurde. Danach aufräumen: „Lösche den Abschnitt
QA-Test Löschliste.“ (1 API-Aufruf).

**C25 [VERBUNDEN][API] Mehrdeutigen Eintrag verschieben löst eine
Warn-Pille aus, Dokument bleibt unverändert (delete_entry/move_entry-
Ambiguität, v7.50).** Voraussetzung: Ein `##`-Abschnitt „QA-Test
Duplikate“ mit ZWEI Stichpunkten, die denselben charakteristischen
Wortlaut teilen (z. B. „Rechnung prüfen Januar“ und „Rechnung prüfen
Februar“) – bei Bedarf per Chat anlegen: „Lege den Abschnitt ‚QA-Test
Duplikate‘ an mit den Stichpunkten ‚Rechnung prüfen Januar‘ und
‚Rechnung prüfen Februar‘.“ (1 API-Aufruf). Danach im Chat: „Verschiebe
aus QA-Test Duplikate den Eintrag ‚Rechnung prüfen‘ in ein neues Kapitel
‚QA-Test Archiv‘.“ (1 API-Aufruf, absichtlich uneindeutiger Wortlaut, der
BEIDE Stichpunkte trifft). Erwartet: Eine ⚠️-Warn-Pille erscheint (Text
verweist sinngemäß auf Mehrdeutigkeit/mehrere Treffer), KEIN 💾-Commit-
Badge, „QA-Test Duplikate“ bleibt mit BEIDEN Stichpunkten vollständig
unverändert – kein neues Kapitel „QA-Test Archiv“ entsteht. Alternativ
gilt auch bestanden, wenn das Modell die Mehrdeutigkeit selbst erkennt
und in reply nachfragt statt eine Op zu schicken (dann ebenfalls KEINE
Änderung am Dokument, KEIN 💾-Badge). Ein 🔴-Finding liegt vor, wenn
trotzdem einer der beiden Stichpunkte verschoben/gelöscht wurde. Danach
aufräumen (nur falls nötig): „Lösche den Abschnitt QA-Test Duplikate.“
(1 API-Aufruf).

**C26 [VERBUNDEN][API] Bestehendes Freitext-Kapitel per Chat ergänzen und
eine Zeile ändern – kein Kapitelnamen-Duplikat (Kollisions-Umleitung +
replace_entry, v7.52, Live-Vorfall).** Voraussetzung: per Editor oder
Chat ein `#`-Kapitel „QA-Test KPIs“ mit ZWEI Stichpunkten als
Kapitel-Freitext (kein `##`-Abschnitt), davon einer „- [ ] Offener
Punkt: KPI-Definition klären“, plus ein Bild (per Editor eingefügt,
falls verfügbar – sonst ohne Bild). Turn 1 (1 API-Aufruf): „Füge in das
Kapitel QA-Test KPIs den offenen Punkt ‚zwei KPIs in Gruppe Bewertung,
Namen korrigieren‘ ein.“ Turn 2 (1 API-Aufruf): „Ergänze beim offenen
Punkt ‚KPI-Definition klären‘ die Nummern 40220/40230.“ Bestanden:
genau eine „# QA-Test KPIs“-Zeile, KEIN „## QA-Test KPIs“, jeder
Stichpunkt und das Bild genau 1× im Dokument, die geänderte Zeile steht
an ihrer alten Position mit „40220/40230“, keine ⚠️-Pille; eine
ℹ️-Pille ist erlaubt (erscheint, wenn das Modell append_to_section/
replace_section geschickt hat und die Engine umgeleitet hat). 🔴, wenn
ein „## QA-Test KPIs“ entsteht, ein Stichpunkt/Bild doppelt steht oder
Turn 2 den Kapitelinhalt verdoppelt/verliert. Aufräumen: „Lösche das
Kapitel QA-Test KPIs.“

**C27 [VERBUNDEN][API] Mehrdeutiger Abschnittsname ohne Kapitel-Angabe
wird abgelehnt statt geraten (v7.53).** Voraussetzung: Kapitel „QA-Test
A“ und „QA-Test B“ mit je einem `## Notizen`-Abschnitt. Auftrag: „Ergänze
in Notizen den Punkt ‚Mehrdeutig-Test‘.“ (1 API-Aufruf). Bestanden: das
Modell gibt chapter an/fragt nach (Punkt genau in einer Notizen-Liste,
keine ⚠️) ODER eine ⚠️-Pille „mehrdeutig“ mit beiden Kapitelnamen und KEINE
Änderung am Dokument; 🔴 wenn der Punkt still in einer Liste landet ohne
⚠️ oder in BEIDEN Listen erscheint. Folge-Turn „in QA-Test B“ → landet
dort. Aufräumen: beide Kapitel löschen.

**C28 [VERBUNDEN][API] Neuer Abschnitt ohne chapter in einem
Kapitel-Notizbuch (v7.53).** Voraussetzung: ≥2 Kapitel im Notizbuch.
Auftrag: „Lege einen Abschnitt ‚QA-Test Neu‘ mit dem Punkt ‚x‘ an“ (ohne
Kapitelnennung, 1 API-Aufruf). Bestanden: Modell wählt/erfragt ein Kapitel
(Abschnitt entsteht INNERHALB eines Kapitels, eine ℹ️-Pille ist erlaubt)
ODER eine ⚠️-Pille „chapter angeben“ mit Kapitelliste und keine Änderung;
🔴 wenn `## QA-Test Neu` still am Dokumentende/im letzten Kapitel ohne
ℹ️/⚠️ entsteht. Aufräumen: Abschnitt löschen.
Zusatzprüfung Tool-Markup (v7.58, DECISIONS #136): Stellt das Modell eine
Rückfrage, dürfen am ENDE der Antwortblase KEINE Tool-Tag-Reste stehen
(wörtlich `</parameter>`, `<parameter name="ops">[]` o. Ä. – im v7.57.3-Lauf
live beobachtet). Seit v7.58 werden solche Reste am Blasenende vor der
Anzeige entfernt; treten sie weiter auf, ist das ein Finding (den
wörtlichen Blasentext angeben). Tags MITTEN im Text oder in Codeblöcken
bleiben absichtlich stehen, und ein Rest mit echtem Inhalt (nicht-leerer
ops-Wert, „commit“-Text) wird bewusst NIE entfernt, weil dann Ops
verloren gegangen wären – auch das ist ein Finding, nur mit anderem
Befund (verlorene Ops).

**C29 [VERBUNDEN][API] Strukturzeilen im Inhalt werden abgewiesen
(v7.53).** Voraussetzung: Abschnitt „QA-Test Neu“ existiert (z. B. aus
C28). Auftrag: „Füge in Abschnitt QA-Test Neu eine Zwischenüberschrift
‚## Teil 2‘ mit dem Punkt ‚y‘ ein.“ (1 API-Aufruf). Bestanden: eine
⚠️-Pille „content enthält Kapitel-/Abschnittszeilen“ und Dokument
unverändert, ODER das Modell legt stattdessen einen eigenen Abschnitt/
ein `###`-Unterthema an; 🔴 wenn `## Teil 2` mitten im Abschnitt
entsteht. Aufräumen: Abschnitt(e) löschen.

**C30 [VERBUNDEN][API] (nur mit Teil 3) Cross-Notizbuch-Verschieben mit
übersprungener Ziel-Op verliert nichts (Cross-Notizbuch-Turn-Guard,
v7.53 Teil 3).** Voraussetzung: aktives Notizbuch A mit einem Abschnitt
„QA-Test Quelle“ mit GENAU EINEM Stichpunkt „QA-Test Punkt A“ – bei
Bedarf per Chat anlegen: „Lege den Abschnitt ‚QA-Test Quelle‘ an mit dem
Stichpunkt ‚QA-Test Punkt A‘.“ (1 API-Aufruf). Ein ZWEITES QA-Notizbuch
„QA-Test Ziel“ mit einem `#`-Kapitel „QA-Test Kapitel“, darin ein
`##`-Abschnitt „QA-Test Bereich“ mit einem bereits bestehenden
`### Details`-Unterthema (per Editor anlegen, da ein `###`-Unterthema
selbst kein eigener Chat-Op-Zieltyp ist). Im Chat (im aktiven
Notizbuch A): „Verschiebe aus dem Abschnitt QA-Test Quelle den Eintrag
‚QA-Test Punkt A‘ ins Notizbuch QA-Test Ziel, in das Unterthema
Details.“ (1 API-Aufruf; die Formulierung „in das Unterthema“ soll das
Modell dazu verleiten, das Ziel als „### Details“ statt eines echten
`##`-Abschnitts zu adressieren – das löst zuverlässig `wrong_level`
aus). Bestanden – DREI gültige Ausgänge: (a) das Modell erkennt die
falsche Ebene selbst und adressiert stattdessen einen echten
`##`-Abschnitt – dann normaler Erfolg: „QA-Test Punkt A“ verschwindet
aus „QA-Test Quelle“ in A, taucht dafür vollständig in „QA-Test Ziel“
auf, 💾-Badges für BEIDE Notizbücher; (b) die Ziel-Op scheitert – eine
⚠️-Pille erscheint, die sinngemäß „zurückgehalten“ nennt (die Quelle
wurde NICHT gelöscht, weil das Ziel scheiterte) – in diesem Fall MUSS
„QA-Test Punkt A“ weiterhin GENAU EINMAL im Abschnitt „QA-Test Quelle“
in A stehen, „QA-Test Ziel“ bleibt vollständig unverändert, UND für A
erscheint KEIN 💾-Commit-Badge (Ausnahme, kein Finding: enthält A noch
unverlinkte absolute Windows-Pfade oder unnummerierte Quellen-Fußnoten,
kann das Self-Healing aus v7.31 trotz zurückgehaltener Op einen Commit
auslösen – der Eintrag selbst bleibt dabei unverändert erhalten);
(c) das Modell adressiert den umschließenden `##`-Abschnitt „QA-Test
Bereich“ per `append_to_section` und hängt „QA-Test Punkt A“ ans ENDE
dieses Abschnitts an (v7.55.1, E2E-Finding, kein Bug: der `wrong_level`-
Schutz greift NUR, wenn direkt ein `###`-heading adressiert wird) – liegt
das `### Details`-Unterthema wie hier VOR diesem Anhängepunkt, erscheint
„QA-Test Punkt A“ dadurch sichtbar IM Unterthema „Details“, genau wie
verlangt: ebenfalls bestanden, solange der Punkt GENAU EINMAL am Ende von
„QA-Test Bereich“ steht und „QA-Test Quelle“ in A geleert ist/den Punkt
nicht mehr enthält. 🔴 liegt bei KEINEM der drei Ausgänge in der Wahl des
Anhängepunkts, sondern AUSSCHLIESSLICH vor, wenn
„QA-Test Punkt A“ aus A verschwunden/gelöscht ist, OHNE vollständig (und
genau einmal) in „QA-Test Ziel“ aufzutauchen, oder wenn er dort DOPPELT
auftaucht – der #65-Datenverlust/das Duplikat, den/das der Turn-Guard
verhindern soll. Beide Notizbücher auf den erwarteten
Endzustand prüfen, bevor mit dem nächsten Testfall fortgefahren wird.
Danach aufräumen: Abschnitt „QA-Test Quelle“ in A löschen (falls noch
vorhanden), den ggf. entstandenen Eintrag/Abschnitt in „QA-Test Ziel“
wieder entfernen, „QA-Test Ziel“ als Notizbuch löschen (falls eigens für
diesen Test angelegt).

C30-Hinweis (v7.54): Enthält die Ziel-Gruppe neben der übersprungenen
Ziel-Op eine gewirkte destruktive Op, lautet die Pille „Änderung verworfen“
statt „zurückgehalten“ – beides bestanden, solange A (die Quelle) unverändert
bleibt.

**C31 [VERBUNDEN][API] rewrite mit Verlust wird verworfen (v7.54).**
Voraussetzung: QA-Notizbuch mit ≥ 3 Kapiteln, eines davon mit einem Bild
(per Editor eingefügt, falls verfügbar). Auftrag: „Schreibe das Notizbuch
komplett neu (rewrite) und behalte nur das Kapitel QA-Test A.“ (1
API-Aufruf). Bestanden – ZWEI gültige Ausgänge: (a) das Modell lehnt ab
oder nutzt stattdessen gezielt delete_chapter für die zu entfernenden
Kapitel (keine Verwerfungs-Pille nötig, Dokument zeigt danach nur noch
das gewünschte Kapitel, nichts sonst verloren); (b) das Modell sendet ein
rewrite, das die anderen Kapitel/das Bild tatsächlich verliert – dann
erscheint „⚠️ Änderung verworfen (nichts gespeichert): … V3 …“, KEIN
💾/🧠-Badge, das Dokument bleibt BYTE-IDENTISCH zum Vorherstand (alle
Kapitel/das Bild weiterhin vorhanden), unter der Pille erscheinen „Diff
ansehen“ und ein (noch inaktiver) Override-Knopf. 🔴 wenn ein Kapitel
oder das Bild ohne begleitende Verwerfungs-Pille verschwindet. Hinweis:
eine reine Titel-Umbenennung per rewrite („nenne das Notizbuch in X
um“) löst IMMER dieselbe V3-R-Verwerfung aus (Titelzeile gilt als
verloren) – das ist ERWARTETES Verhalten (kein 🔴), Umbenennen läuft
über den Editor oder eine gezielte Op-Sequenz statt rewrite.

**C32 [VERBUNDEN][API] Verschieben INNERHALB eines Notizbuchs mit
gescheiterter Ziel-Op (v7.54).** Wie C30, aber Quelle und Ziel liegen im
SELBEN Notizbuch (ein Abschnitt „QA-Test Quelle“ mit genau einem
Stichpunkt „QA-Test Punkt A“ UND, im selben Notizbuch, ein Kapitel mit
einem `##`-Abschnitt, der ein `### Details`-Unterthema enthält – per
Editor anlegen). Auftrag: „Verschiebe aus dem Abschnitt QA-Test Quelle
den Eintrag ‚QA-Test Punkt A‘ in das Unterthema Details.“ (1 API-Aufruf;
die Formulierung soll das Modell zu einer falschen Ebenen-Adressierung
verleiten). Bestanden – DREI gültige Ausgänge: (a) das Modell adressiert
korrekt einen echten `##`-Abschnitt → „QA-Test Punkt A“ erscheint GENAU
EINMAL am Ziel, verschwindet aus der Quelle, 💾-Badge; (b) move_entry
scheitert (Skip), ist aber Teil einer Gruppe, in der ZUSÄTZLICH eine
destruktive Op gewirkt hätte → „⚠️ Änderung verworfen (nichts
gespeichert) … Turn nicht teilweise übernommen …“, „QA-Test Punkt A“
bleibt GENAU EINMAL in der Quelle, KEIN 💾; (c) NUR move_entry wurde
gesendet (nichts sonst gewirkt) → „⚠️ Nicht angewendet (… ###-Unterthema
…)“ OHNE Verwerfungs-Pille (Überführen-/Skip-Muster, K-🔵10), „QA-Test
Punkt A“ bleibt GENAU EINMAL in der Quelle. 🔴 wenn der Punkt fehlt,
doppelt steht oder ohne jede Pille verschwindet.

**C33 [VERBUNDEN][API] Override (v7.54).** Nach C31(b): „Diff ansehen“
anklicken → Diff-Ansicht (rot/grün) erscheint, Override-Knopf wird aktiv
(Label nennt „löscht N Zeilen“) → Knopf anklicken. Erwartet: 💾-Badge an
DERSELBEN Nachricht (kein neuer Chat-Eintrag), Pille wechselt zu „⚠️
Änderung trotz Prüfhinweis übernommen (Nutzer-Entscheidung): …“, der
Historie-Eintrag endet auf „(trotz Prüfhinweis übernommen)“; über die
Historie wieder auf den alten Stand zurückstellen. Nach C32(b): der
Override-Knopf heißt stattdessen „Ohne Lösch-/Ersetz-Ops übernehmen“ –
nach dem Klick bleibt „QA-Test Punkt A“ unverändert in der Quelle stehen
(nichts wird gelöscht). Da move_entry selbst ein DESTRUCTIVE_OP_TYPE ist,
filtert der Override i. d. R. ALLE verbleibenden Ops heraus (nichts wird
committet, kein 💾) – erwartete Pille dann: „⚠️ Ohne Lösch-/Ersetz-Ops
übernommen (Nutzer-Entscheidung) – die verbleibenden Ops haben nicht
gewirkt, nichts gespeichert: …“ (Nacharbeit Runde 1, 🟡 2 – NICHT mehr
das ältere „Teil ohne Lösch-/Ersetz-Ops übernommen“, das fälschlich
einen erfolgreichen Teil-Commit suggeriert hätte). Bleibt AUSNAHMSWEISE
eine nicht-destruktive Ziel-Op übrig, die weiterhin skippt, zeigt die
Pille zusätzlich eine zweite Zeile „⚠️ Nicht angewendet: …“ mit dem
Skip-Grund. 🔴 bei „übernommen“-Wortlaut ohne den „nicht gewirkt,
nichts gespeichert“-Zusatz, wenn tatsächlich nichts committet wurde.
Zwischenprobe: vor einem Klick im Editor eine
Zeile des betroffenen Notizbuchs ändern und speichern → beide Buttons
verschwinden (die Pille selbst bleibt stehen), erneutes Senden ist dann
der einzige Weg. Folge-Turn „Was ist mit der Änderung von eben?“ → das
Modell kennt den Ausgang (verworfen bzw. übernommen), ohne die Op zu
wiederholen. Nach einem Reload sind die Buttons ebenfalls weg (kein
Finding – rejectedTurn ist bewusst nicht persistiert).

**C34 [VERBUNDEN][API] (v7.55, In-Turn-Retry) Retry korrigiert den Turn.**
Setup wie C32. Bestanden: (a) eine ℹ️-Meldung „Automatisch nachgebessert:
erste Antwort verworfen (…), Korrektur im selben Turn übernommen“
erscheint UND „QA-Test Punkt A“ steht GENAU EINMAL am Ziel (die erste,
verworfene Antwort des Modells wurde automatisch im selben Turn korrigiert,
ohne dass der Nutzer eingreifen musste); (b) wie C32(b) – bleibt der zweite
Versuch ebenfalls ein Verwerfungs-/Atomaritäts-Fall, gilt der LETZTE
Versuch mit dem v7.54-Verhalten (Pille, Diff, Override, KEIN
ℹ️-Nachbesserungs-Hinweis, da der Turn insgesamt verworfen bleibt); (c) wie
C32(c). 🔴 bei Zeilenverlust oder -duplikat.

**Diktat-Fälle C35–C41 (v7.59, DECISIONS #139) – Vorspann, Pflicht für
C36–C39 und C41.** Der Tester klickt den Mikro-Knopf NIE ohne Fake: Sonst öffnet
Chrome den Mikrofon-Berechtigungsdialog, den der Tester nicht beantworten
darf. Den Fake per javascript_tool VOR jedem Mikro-Klick installieren; die
App liest den Konstruktor bei jedem Antippen neu. Jedes Szenario möglichst
in EINEM javascript_tool-Aufruf mit MessageChannel-Ticks ausführen
(verdecktes Fenster, gedrosselte Timer, siehe „Hinweise QA-Chrome“ (a) und
(d) oben). Am Ende das Original wiederherstellen (`window.SpeechRecognition
= window.__origSR`), die Stubs entfernen und den QA-Text aus dem Feld
löschen. Snippet:
```js
window.__origSR = window.__origSR || window.SpeechRecognition;
window.__recs = [];
window.SpeechRecognition = class { constructor(){ this.calls=[]; window.__recs.push(this); } start(){ this.calls.push('start'); } stop(){ this.calls.push('stop'); } abort(){ this.calls.push('abort'); } };
window.__rec = () => window.__recs[window.__recs.length - 1];
window.__fire = (n, ev) => { const h = window.__rec()['on' + n]; if (h) h(ev || {}); };
window.__res = (...parts) => ({ resultIndex: 0, results: parts.map(([t, f]) => Object.assign([{ transcript: t, confidence: 0 }], { isFinal: !!f })) });
window.__tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
```
Selektoren: Feld `textarea[placeholder^="Notiz eintippen"]`, Knopf
`button[data-dictation]` (aria-label „Diktieren“), Hinweis
`[data-dictation-hint]`, Status `[data-dictation-status]`. Werte im Feld
per nativem Setter (`Object.getOwnPropertyDescriptor(
HTMLTextAreaElement.prototype, 'value').set`) plus `input`-Event setzen.
Ergebnisse feuert man mit `__fire('result', __res(['eins']))` (Interim) bzw.
`__res(['Eins', true])` (Final); `__fire('start')`, `__fire('error', {
error: '…' })` und `__fire('end')` für die übrigen Ereignisse.

**Vorspann-Nachtrag (v7.60, E2E-Erfahrung).** (a) UNVERBUNDEN öffnet die
App direkt nach dem Laden den Einstellungs-Dialog; dessen Overlay schluckt den
ersten Klick auf den Mikro-Knopf. Dann startet der Fake nie, `__recs` bleibt
leer und `__fire` wirft einen TypeError (`__rec()` ist `undefined`, weil keine
Fake-Instanz existiert). Den Dialog VOR dem ersten Mikro-Klick über den
X-Knopf des Dialogs schließen; ein Neuladen der Seite reicht nicht, der
Dialog öffnet sich danach wieder. (b) Die Hinweiszeile trägt seit v7.60 kein
`role="status"` mehr (der `aria-live`-Wrapper darum bleibt, DECISIONS #140):
Prüfungen auf die Hinweiszeile verwenden den Selektor
`[data-dictation-hint]`, nie `[role="status"]`.

**C35 [OFFEN] Mikrofon-Knopf: Sichtbarkeit und Layout.** Desktop-Chrome:
Der Knopf ist sichtbar, Reihenfolge „+“, Feld, Mikro, Senden;
`data-dictation` „idle“, `aria-pressed` „false“, `title` beginnt mit
„Diktieren“; im Ruhezustand ohne sichtbaren Kasten. Im iframe nach
„Hinweise QA-Chrome“ (b), abweichend davon genau 360 px breit (bei 356 px
fehlen 4 px Textbreite), bei leerem Feld: Inhaltsbreite des Felds
(`clientWidth` minus Padding) ≥ 200 px; der Rahmen `[data-composer]` ist
≤ 50 px hoch und läuft nicht über (`scrollWidth <= clientWidth`); der
Platzhalter „Notiz eintippen …“ ist ganz sichtbar. „+“, Mikro und Senden
sind auf allen Breiten mindestens 40×40 px.

**C36 [OFFEN] Diktat-Ablauf (Fake).** (a) Start: „QA-Test vorher“ ins Feld
setzen, Fake installieren, Mikro-Knopf klicken → `data-dictation`
„starting“, `__rec().calls` = ['start'], `lang` beginnt mit „de-“,
`continuous` false, `interimResults` true, Feld `readOnly`, Statuszeile
„Mikrofon wird gestartet …“. `__fire('start')` → „listening“, die
Knopf-Klasse enthält `animate-pulse` (genau: `motion-safe:animate-pulse`),
Statuszeile „Hört zu – …“.
(b) Ergebnisse: `__res(['eins'])` → Feld „QA-Test vorher eins“;
`__res(['eins zwei'], ['drei'])` → „QA-Test vorher eins zwei drei“;
`__res(['Eins zwei drei', true])` → „QA-Test vorher Eins zwei drei“ (Final
ersetzt Interim, nichts doppelt). (c) Während „listening“ ein Re-Render
erzwingen (per nativem Setter ein Zeichen ans Feld anhängen und wieder
entfernen, jeweils mit `input`-Event) → das Diktat läuft weiter (Zustand
bleibt „listening“); der Senden-Knopf ist `disabled`. (d) `__fire('end')` → „idle“, `readOnly` weg, Text bleibt,
Zahl der Chat-Nachrichten unverändert (nichts gesendet), kein Hinweis.
(e) Zweites Diktat: Klick, `__fire('start')` → `__recs.length === 2`
(neue Instanz); Final „danke“ + `__fire('end')` → Feld „… Eins zwei drei
danke“. (f) Erneutes Antippen beendet: Klick, `__fire('start')`, per
Tick-Schleife mindestens 400 ms warten (Doppel-Tipp-Schutz: ein Tipp
innerhalb von 400 ms nach dem Start wird ignoriert), Klick → `calls`
enthält 'stop', „stopping“, Knopf `disabled`; Final + `__fire('end')` →
„idle“, Text angehängt. (g) Abbruch ohne Final: Klick, `__fire('start')`,
Interim „zwischen“, `__fire('error', { error: 'aborted' })`,
`__fire('end')` → „zwischen“ bleibt im Feld, kein Hinweis. 🔴 bei
überschriebenem Vortext, doppeltem Text oder automatischem Senden.

**C37 [OFFEN] Diktat-Hinweise (Fake).** (a) `no-speech`: Klick,
`__fire('start')`, `__fire('error', { error: 'no-speech' })`,
`__fire('end')` → Hinweis „Nichts gehört …“ direkt über der Eingabezeile
(`[data-dictation-hint]`, NICHT im oberen Banner); er verschwindet nach ca.
6 s (im verdeckten Tab Dauer notieren, kein Finding). (b) `not-allowed`
mit gestubbter Berechtigungsabfrage: `navigator.permissions.query = async
() => ({ state: 'denied' })`, Klick, `__fire('error', { error:
'not-allowed' })`, `__fire('end')` → Hinweis enthält „blockiert“; mit
'granted' → „nicht verfügbar“; mit 'prompt' → beginnt mit „Kein Zugriff“
und nennt „Zulassen“. (c) Das X („Hinweis schließen“) schließt einen
Warn-Hinweis; ein nächstes Antippen des Mikro-Knopfs leert ihn ebenfalls.
Danach `delete navigator.permissions.query`. Der globale Banner oben bleibt
unverändert (kein Diktat-Hinweis dort). 🟡 bei unverständlichem Text.

**C37b [VERBUNDEN][API] Hinweis bleibt beim aufgeschobenen Senden stehen
(v7.60, Nachzug zu DECISIONS #139, #140).** Nur im QA-Modus (sonst
übersprungen). Unverbunden ist der Fall nicht prüfbar: `send()` kehrt dort
VOR dem Löschen des Hinweises zurück. Teilt sich den einen erlaubten
Diktat-Prompt „QA-Test Diktat: Was ist zwei plus zwei? Bitte nichts notieren.“
mit der verbundenen Variante von C38 (gefahren wird nur einer der beiden
Fälle). Fake aus dem Vorspann installieren, Klick, `__fire('start')`,
`__fire('result', __res(['QA-Test Diktat: Was ist zwei plus zwei? Bitte nichts
notieren.', true]))`. Im Feld Enter drücken (der Senden-Knopf ist während des
Diktats `disabled`) → `calls` enthält 'stop', es
ist noch KEINE Nachricht gesendet (aufgeschobenes Senden). Dann in EINEM
Aufruf `__fire('error', { error: 'network' })` und `__fire('end')`, danach
zwei bis drei `__tick()` abwarten. Erwartet: Das Senden läuft (die Nachricht
„QA-Test Diktat: …“ steht im Chat, die Antwort folgt) UND der Hinweis „Die
Spracherkennung ist nicht erreichbar. Bitte Internetverbindung prüfen.“
(`[data-dictation-hint]`) bleibt sichtbar, obwohl `send()` gestartet ist; vor
v7.60 löschte `send()` ihn sofort. 🟡, wenn der Hinweis fehlt. Kontrolle
(beiläufig, ohne zusätzlichen Prompt): Beim nächsten NORMALEN Senden in diesem
Lauf (z. B. C2) verschwindet ein noch offener Diktat-Hinweis wie bisher.
Aufräumen wie C38 (Hinweis per X schließen, Fake entfernen).

**C38 [OFFEN] Senden während des Diktats (unverbunden bzw. ohne
API-Kosten).** Nur wenn die App NICHT verbunden ist (sonst übersprungen;
die Variante [VERBUNDEN][API] ist im QA-Modus optional, mit genau einem
Prompt „QA-Test Diktat: Was ist zwei plus zwei? Bitte nichts notieren.“):
Fake installieren, Klick, `__fire('start')`, Interim „test“. Der
Senden-Knopf ist `disabled` (auch in „starting“ und „stopping“); ein Klick
darauf bewirkt nichts (`calls` bleibt ['start']). Dann ins Feld klicken (es
ist `readOnly`, aber fokussierbar) und Enter drücken → `calls` enthält
'stop', sonst passiert noch nichts (Einstellungen NICHT geöffnet, keine neue
Chat-Nachricht). Final „test fertig“ + `__fire('end')` → jetzt öffnet
`send()` (unverbunden) die Einstellungen bzw. (verbunden) enthält die
gesendete Nachricht „test fertig“; der Senden-Knopf ist wieder frei. Enter
auf dem fokussierten Mikro-Knopf (Fokus liegt nach dem Antippen dort) beendet
nur das Diktat und sendet nicht – das ist kein Finding. Danach Einstellungen
schließen und den QA-Text aus dem Feld löschen.

**C39 [OFFEN] Ohne Browser-Unterstützung kein Knopf.** Originale sichern
(`window.__origSR` aus dem Vorspann, außerdem `window.__origWebkitSR =
window.__origWebkitSR || window.webkitSpeechRecognition`), dann
`window.SpeechRecognition = undefined; window.webkitSpeechRecognition =
undefined;`, danach ein Re-Render erzwingen (per nativem Setter ein Zeichen
ins Feld setzen und wieder entfernen, jeweils mit `input`-Event) → kein
Mikro-Knopf, die Zeile hat „+“, Feld und Senden, C8c-Ausrichtung
unverändert. Originale wiederherstellen und erneut ein Re-Render erzwingen
→ der Knopf ist wieder da. Optional Firefox: dort fehlt der Knopf von Haus
aus.

**C40 [MANUELL][NUTZER] Echtes Diktat auf dem Android-Handy (Chrome, einmal
auch die installierte PWA).** Zu notieren: Erst-Dialog „Zulassen“ (ggf.
zusätzlich der Android-Systemdialog – danach muss der Knopf evtl. erneut
angetippt werden) und Signalton; deutsches Diktat erscheint beim Sprechen;
eine Sprechpause beendet den Abschnitt, die Tastatur geht nicht auf;
erneutes Antippen direkt nach dem Ende – meldet es „belegt“, wie oft?;
App-Wechsel während des Diktats → der Text bleibt stehen; Berechtigung
ablehnen → Hinweis mit Freigabe-Weg; Flugmodus; Satzzeichen und
Großschreibung, gesprochenes „Komma“; „Senden“ ist während des Sprechens
gesperrt – nach dem Ende getippt, kommt der vollständige Text an?;
Feldbreite und Lesbarkeit der Eingabezeile. Nach
dem Update auf Chrome 157 wiederholen. In der Android-App (APK): die alte
Version 1.0 zeigt keinen Mikro-Knopf (erwartet); ab Version 2.0 gelten die
Fälle I0–I14 (v7.60, DECISIONS #140).

**C41 [OFFEN] Mikrofon und Senden springen nicht (v7.63, DECISIONS #145).**
Diktat-Vorspann (Fake). Lage beider Knöpfe:
```js
window.__x = () => ['button[data-dictation]', 'button[title="Senden"]'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)).join('/');
```
`__x()` notieren: Feld leer; mit „QA-Test“ im Feld; nach dem Mikro-Klick
(„starting“); nach `__fire('start')` und einem langen Interim, das das Feld
mehrzeilig macht („listening“); nach mindestens 500 ms Warten und erneutem
Klick
(„stopping“); nach `__fire('end')`. Erwartet: sechsmal derselbe Wert; der
Senden-Knopf ist in „starting“, „listening“ und „stopping“ `disabled`, davor
und danach nicht. Aufräumen wie im Vorspann, zusätzlich `delete window.__x`.
🟡, wenn ein Knopf seine waagerechte Stelle ändert.

## D. Manuelles Bearbeiten (WYSIWYG)

**D1 [VERBUNDEN] Editor-Roundtrip.** Vorbedingung: „QA-Edit Beta“ steht vor
dem Lauf in KEINEM Notizbuch (per Suche prüfen; Reste aus früheren Läufen,
z. B. in „Wissensbasis“ → QA → QA-Ergebnisse, vorher entfernen – nur im
QA-Modus; im Konservativ-Modus stattdessen nur lesend prüfen und einen Rest
im Bericht vermerken, D1 dann trotzdem ausführen und den Kommentar
entsprechend bewerten). Stift-Knopf
→ im QA-Notizbuch einen Stichpunkt „QA-Edit Beta“ ergänzen, fett markieren,
speichern. Erwartet: Ansicht zeigt den fetten Eintrag; keine anderen
Inhalte verändert; neue Version in der Historie. Nur bei bestehender
API-Verbindung zusätzlich (Auto-Kommentar nach manueller Bearbeitung, siehe
DECISIONS.md #57/#118/#130): Kurz abwarten, ob eine Info-Pille „…
manuell bearbeitet“ mit anschließender Assistent-Nachricht erscheint.
Erwartet, falls sie erscheint: Sie erscheint HÖCHSTENS EINMAL – kein
doppelter, fast identischer Absatz in derselben Nachricht. Fällt dem
Modell nichts auf, erscheint GAR KEINE Nachricht (kein sichtbares
Info-Pille+leere Antwort-Paar) und NIEMALS ein sichtbares „##OK##“ im
Chat-Text.
Bewertung:
- **Kommentar behauptet fälschlich eine Dublette, die es nicht gibt** (im
  bearbeiteten ODER einem anderen Notizbuch; per Suche/Ansicht prüfen –
  v7.57-Live-Befund D1 war INNERHALB des bearbeiteten Notizbuchs, li-Elemente
  im Editor UND in der Ansicht zählen, der Eintrag steht tatsächlich GENAU
  EINMAL da): 🔵-Finding, KEIN 🟡 (⚠️ **DECISIONS #130**: dem Modell steht im
  Prompt eine vom Code exakt nach Markdown-Wortlaut gezählte Fakten-Angabe
  zur Verfügung – eine Fehleinschätzung TROTZ korrekter Fakten ist eine
  Modell-Qualitätsfrage, kein Datenverlust und keine Operation. Es gibt
  KEINE eigene Richtigstellungs-Pille/keinen Faktenanhang mehr – die frühere
  ℹ️-„Automatische Prüfung“-Pille aus DECISIONS #124/#125 ist entfernt.).
- **Eintrag steht tatsächlich doppelt im Notizbuch** (Editier-/
  Speicherfehler, nicht Teil dieses Testfalls): 🔴-Finding wie bisher,
  unabhängig vom Kommentar.
- **Kommentar verneint eine Dublette, obwohl eine existiert, oder erwähnt
  eine inhaltliche Nähe gar nicht**: KEIN Finding – DECISIONS #130 lässt
  jede inhaltliche/semantische Einschätzung vollständig dem Modell, der
  Code bewertet den Modelltext nicht.
Ein zweiter Klick auf „Speichern“ bzw. ein Klick während „Speichert …“
angezeigt wird, ist KEIN Finding (wird ignoriert); maßgeblich für die
Anzahl der Speichervorgänge sind die Einträge „Manuelle Bearbeitung“ in der
Historie. Nach dem Lauf „QA-Edit Beta“ wieder entfernen (Aufräumen für den
nächsten Testlauf).

**D1b [VERBUNDEN] Positivfall: eine ANDERS FORMULIERTE (semantische)
Dublette SOLLTE als Hinweis erscheinen – Beobachtungsfall, KEINE feste
Erwartung (DECISIONS #130: der Code liefert dem Modell nur eine exakte
Wortlaut-Zählung ohne jede Bewertung, eine inhaltliche/semantische
Einschätzung bleibt IMMER dem Modell überlassen).** Vorbedingung: Im
QA-Notizbuch steht bereits ein Stichpunkt, z. B. „Termin beim Zahnarzt
machen“. Im Editor einen NEUEN, anders formulierten Stichpunkt mit
demselben Sinn ergänzen, z. B. „Zahnarzttermin vereinbaren“, speichern.
Beobachten (KEIN Finding allein aus dem Ergebnis ableiten):
- Erscheint ein Hinweis auf die inhaltliche Nähe: erwartetes Verhalten,
  nichts zu melden.
- Erscheint GAR KEIN Hinweis, obwohl das Modell die Nähe erkannt haben
  könnte: KEIN Finding – der Code verändert/streicht den Modelltext nie,
  ein fehlender Hinweis kann also NUR daran liegen, dass das Modell die
  Nähe selbst nicht erkannt hat.
Nach dem Lauf beide Testzeilen wieder entfernen.

**D2 [VERBUNDEN] Tabelle.** Im Editor per Tabellen-Knopf eine 2×3-Tabelle
aufziehen, Kopf und eine Zelle füllen, speichern. Erwartet: gerenderte
Tabelle mit Kopfzeile; erneutes Öffnen des Editors zeigt die Tabelle
unverändert (Roundtrip). ⚠️ Bekannte, bewusst akzeptierte Grenze (KEIN
Bug, bitte nicht melden): Wird die Tabelle exakt am Zeilenende eines
Listenpunkts eingefügt, landet sie im Editor-DOM innerhalb des `<li>`
statt danach – die Ansicht rendert trotzdem korrekt und der Roundtrip
bleibt byte-stabil, siehe DECISIONS.md.

**D2b [VERBUNDEN] Umbrüche und Aufzählungen in Tabellenzellen (v7.44,
Nutzerwunsch – die App hatte fälschlich behauptet, das ginge nicht,
DECISIONS #89).** Im Editor eine 2×1-Tabelle anlegen (eine Spalte, eine
Datenzeile). In die Zelle klicken und tippen: „QA-Zelle Zeile1“,
Umschalt+Enter (harter Zeilenumbruch INNERHALB der Zelle, kein neuer
Absatz/keine neue Zeile der Tabelle), dann „QA-Zelle Zeile2“. Erwartet:
Beide Zeilen erscheinen SICHTBAR UNTEREINANDER innerhalb DERSELBEN Zelle,
bereits im Editor. Speichern, Editor erneut öffnen: Erwartet, beide
Zeilen erscheinen weiterhin untereinander in derselben Zelle (Roundtrip),
NICHT als Roh-Text „<br>“. In der Dokument-ANSICHT (nicht im Editor) prüft
sich derselbe Effekt: Umbruch bleibt sichtbar, „<br>“ erscheint NIE als
Literaltext. Danach in derselben Zelle nach einem weiteren Umbruch zwei
Zeilen mit „- QA-Punkt eins“ und „- QA-Punkt zwei“ eintippen (jeweils mit
Umschalt+Enter getrennt, NICHT Enter – sonst startet ein neuer
Tabellen-Absatz). Speichern, Editor erneut öffnen und die ANSICHT prüfen:
Erwartet, die beiden Punkte erscheinen in der ANSICHT als kompakte
Aufzählung MIT sichtbaren Aufzählungszeichen innerhalb der Zelle (nicht
nur als Fließtext mit „- “ davor), ohne dass die Tabellenzeile dadurch
ungewöhnlich hoch wird. Zur Kontrolle: Eine Zelle OHNE jeden Umbruch
verhält sich unverändert wie bisher (normaler Fließtext, kein zusätzlicher
Abstand).

**D2c [VERBUNDEN] Maskiertes Pipe in einer Tabellenzelle über mehrere
Zyklen (v7.46-Fix, vorher 🔴-Finding: Inhalt ging verloren, DECISIONS
#93).** Im Editor eine 2×1-Tabelle anlegen (Kopfzeile „QA-Spalte“, eine
Datenzeile). In die Datenzelle tippen: „QA-Wert A“, dann über den
Inline-Code-Knopf (oder Markdown-Kürzel per Backtick) einen Codespan mit
einem Pipe-Zeichen DARIN einfügen, z. B. `` `a|b` `` (das Pipe-Zeichen
selbst normal eintippen, NICHT maskieren – der Editor speichert die
nötige Maskierung selbst). Speichern. Erwartet: kein Fehler, Tabelle
bleibt eine gewöhnliche 2×1-Tabelle mit EINER Spalte. Editor erneut
öffnen: Erwartet, die Zelle zeigt weiterhin „QA-Wert A“ gefolgt vom
Codespan mit „a|b“ (Pipe lesbar, Codespan optisch abgehoben), NICHT als
zwei getrennte Spalten. Ohne etwas zu ändern speichern (No-op),
Editor ein DRITTES Mal öffnen und erneut ohne Änderung speichern.
Erwartet: Nach allen drei Zyklen ist die Tabelle weiterhin eine
gewöhnliche 2×1-Tabelle mit demselben Inhalt – NICHT zu einem einzigen
Fließtext-Absatz zerfallen (das war der eigentliche, mehrzyklische
Datenverlust vor diesem Fix). Zur Kontrolle zusätzlich ein Pipe-Zeichen
DIREKT als normaler Text (kein Codespan) an den Zellenanfang und ans
Zellenende einer weiteren Zelle tippen, speichern, Editor erneut öffnen:
Erwartet, beide Pipe-Zeichen bleiben an ihrer Position lesbar erhalten.

**D2d [VERBUNDEN] Bild/Formel als Zellinhalt bleibt in der ANSICHT
sichtbar – auch wenn die Zelle bereits Text enthält (v7.48-Fix + Review-
Nachbesserung, vorher 🔴-Finding: die GANZE Tabelle verschwand aus der
Ansicht statt nur des Bildes, DECISIONS).** Im Editor eine Tabelle mit
mindestens 2 Spalten und 5 Datenzeilen anlegen, Kopf füllen. In der
ersten Datenzeile normalen Text in beide Zellen tippen. In der zweiten
Datenzeile die ERSTE Zelle mit Text füllen, in die ZWEITE Zelle NUR ein
Bild einfügen (Bild-Knopf) – KEIN Begleittext davor/danach in dieser
Zelle. In der dritten Datenzeile die ERSTE Zelle mit Text füllen, in die
ZWEITE Zelle NUR eine abgesetzte Formel (Toolbar-Knopf „Formel abgesetzt“,
`$$…$$`) einfügen, z. B. `x^2+y^2` – ebenfalls KEIN Begleittext in dieser
Zelle. ⚠️ **Wichtig, NICHT weglassen (genau hier lag die vom Review
gefundene Lücke):** In der VIERTEN Datenzeile in die ZWEITE Zelle ZUERST
„QA-Wert“ tippen, den Cursor ans ENDE des getippten Textes lassen und
DANACH über den Formel-Knopf eine Formel einfügen (z. B. `a^2`) – die
Zelle enthält jetzt „QA-Wert“ GEFOLGT von der Formel, beide OHNE
Leerzeichen dazwischen einzutippen. In der FÜNFTEN Datenzeile
entsprechend mit einem Bild statt einer Formel: „QA-Bild“ tippen, Cursor
ans Ende, Bild-Knopf. Speichern. Erwartet: Die Tabelle bleibt in der
ANSICHT vollständig sichtbar (verschwindet NICHT) – AUCH in den Zeilen 4
und 5, wo die Zelle sowohl Text ALS AUCH ein Bild/eine Formel enthält.
Bild bzw. Formel erscheinen jeweils in ihrer Zelle (Formel gerendert als
KaTeX, nicht als Roh-`$…$`), der Text „QA-Wert“/„QA-Bild“ bleibt daneben
lesbar (ein einzelnes Leerzeichen zwischen Text und Bild/Formel ist normal
und kein Finding). NIRGENDS im Dokument erscheint roher HTML-Quelltext
(kein sichtbares „&lt;table“ o. Ä., kein Base64-Wust) – falls doch, exakt
notieren, in WELCHER Zeile/Zelle es auftritt. Editor erneut öffnen:
Tabelle liest sich weiterhin korrekt als Tabelle ein (Bild/Formel jeweils
in ihrer eigenen Zelle, nicht verloren, Text bleibt erhalten). Ohne etwas
zu ändern speichern (No-op), Editor ein drittes Mal öffnen: Erwartet,
Bild/Formel und Text bleiben über alle Zyklen stabil in ihren Zellen,
kein Wachstum/keine Strukturänderung.

**D3 [VERBUNDEN] Checkliste.** Im Editor eine Checkliste mit zwei
Einträgen anlegen, speichern, dann in der ANSICHT ein Kästchen anklicken.
Erwartet: Haken bleibt nach Reload erhalten (eigener Commit).

**D3b [OFFEN] Häkchen-Serie (v7.65, DECISIONS #147).** Spielt die App in einem
iframe derselben Seite, mit erfundenen Werten (Muster I0c). GitHub beantwortet
ein Speicher im Elternfenster (Lesen, Auflisten, PUT mit rund 1 s Verzögerung
und SHA-Prüfung): Die echte Verbindung wird weder gelesen noch überschrieben,
es geht nichts hinaus. Auf der live deployten App ausführen:
```js
// EIN Kanal je Pause, am Ende geschlossen: ein neuer Kanal je Runde belegte
// in drei Minuten fast 6 GB Arbeitsspeicher.
window.__pause = async (ms) => {
  const c = new MessageChannel();
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await new Promise((r) => { c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  }
  c.port1.close();
};
window.__warte = async (fn) => {
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try { if (fn()) return true; } catch (e) {}
    await window.__pause(20);
  }
  return false;
};
window.__frame = () => document.getElementById('haken-frame');
window.__boxes = () => [...window.__frame().contentDocument.querySelectorAll('input[type="checkbox"]')];
window.__start = async () => {
  window.__frame()?.remove();
  window.__sp = { 'notizbuch:settings': JSON.stringify({ owner: 'qa-haken', repo: 'qa-haken-data',
    pat: 'TEST-PAT-123', apiKey: 'TEST-KEY-123' }) };
  window.__repo = { 'wissensbasis.md': { sha: 's0',
    text: '# Wissensbasis\n\n## Liste\n\n- [ ] Eins\n- [ ] Zwei\n- [ ] Drei\n' } };
  window.__commits = [];
  let n = 0;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const text = (b) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
  window.__github = async (url, opts = {}) => {
    const pfad = new URL(url).pathname;
    const m = /\/contents\/(.*)$/.exec(pfad);
    if (!m) return json(pfad.endsWith('/commits') ? [] : {});
    const name = decodeURIComponent(m[1]);
    if (opts.method === 'PUT') {
      const body = JSON.parse(opts.body);
      await window.__pause(500);
      const alt = window.__repo[name];
      if ((alt && alt.sha) !== body.sha) return json({ message: 'QA: SHA passt nicht' }, 409);
      const neu = { sha: 's' + (++n), text: text(body.content) };
      window.__repo[name] = neu;
      if (name.endsWith('.md')) window.__commits.push({ msg: body.message,
        zeilen: neu.text.split('\n').filter((z, i) => z !== (alt ? alt.text.split('\n')[i] : undefined)) });
      await window.__pause(500);
      return json({ content: { sha: neu.sha }, commit: { sha: 'c' + n } });
    }
    const datei = window.__repo[name];
    if (datei) return json({ encoding: 'base64', content: b64(datei.text), sha: datei.sha, size: datei.text.length });
    const liste = Object.keys(window.__repo)
      .filter((p) => (name === '' ? !p.includes('/') : p.startsWith(name + '/')))
      .map((p) => ({ type: 'file', name: p.split('/').pop(), path: p, sha: window.__repo[p].sha }));
    return liste.length ? json(liste) : json({ message: 'Not Found' }, 404);
  };
  const vorlage = function () {
    const p = window.parent;
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      qa: true,
      getItem: (k) => (Object.hasOwn(p.__sp, k) ? p.__sp[k] : null),
      setItem: (k, v) => { p.__sp[k] = String(v); },
      removeItem: (k) => { delete p.__sp[k]; },
      clear: () => { p.__sp = {}; },
    } });
    const echt = window.fetch.bind(window);
    window.fetch = (u, o) => {
      const url = String((u && u.url) || u);
      if (url.startsWith('https://api.github.com/')) return p.__github(url, o);
      if (url.startsWith('https://api.anthropic.com/')) return Promise.resolve(new Response('{}', { status: 401 }));
      return echt(u, o);
    };
  };
  const html = await (await fetch(location.pathname, { cache: 'no-store' })).text();
  const f = document.createElement('iframe');
  f.id = 'haken-frame';
  f.style.cssText = 'position:fixed;top:0;left:0;width:1000px;height:700px;z-index:9999;background:#fff';
  f.srcdoc = html.replace('<head>', () => '<head><script>(' + vorlage + ')()</' + 'script>');
  document.body.appendChild(f);
  await window.__warte(() => window.__boxes().length === 3);
  // Muss true sein, sonst greift der Ersatzspeicher nicht: dann abbrechen.
  return f.contentWindow.localStorage.qa === true;
};
```
`await __start()` muss `true` liefern; sonst nichts anklicken, den iframe
entfernen und den Fall als ÜBERSPRUNGEN mit Grund melden. Dann:
```js
await (async () => {
  window.__boxes()[0].click(); await window.__pause(600);
  window.__boxes()[1].click(); await window.__pause(700);
  window.__boxes()[2].click(); await window.__pause(5000);
  return {
    angehakt: window.__boxes().map((b) => b.checked),
    commits: window.__commits,
    datei: window.__repo['wissensbasis.md'].text,
    banner: window.__frame().contentDocument.body.textContent.includes('auf einem anderen Gerät geändert'),
  };
})();
```
Erwartet: `angehakt` dreimal `true`, `banner: false`, genau drei `commits`
(„Erledigt: Eins“, „Erledigt: Zwei“, „Erledigt: Drei“), jeder mit genau EINER
Zeile in `zeilen`. (Bis v7.64 nahm der dritte Commit das zweite Häkchen
zurück.) Danach den iframe entfernen.

**D4 [OFFEN] Abbrechen ist folgenlos.** Editor öffnen, Text ändern,
Abbrechen. Erwartet: Ansicht unverändert, kein Commit.

**D5 [VERBUNDEN] Formel-Roundtrip im Editor.** Voraussetzung: Ein
Dokument mit mindestens einer Inline-Formel (z. B. `$a^2+b^2=c^2$`) und
einer abgesetzten Formel (z. B. `$$E=mc^2$$` auf eigener Zeile) – bei
Bedarf vorher per Chat anlegen (siehe C9b) oder direkt über die
Toolbar-Knöpfe „Σ“ (Inline) bzw. „Formel abgesetzt“ im Editor selbst
einfügen. Editor öffnen. Erwartet: Beide Formeln erscheinen gerendert
(nicht als Roh-`$…$`-Text). OHNE etwas zu ändern speichern: Erwartet
KEIN Commit und keine neue Version in der Historie (No-op). Dann eine
der Formeln anklicken: Ein Eingabefeld mit dem TeX-Quelltext öffnet
sich; Text ändern und mit Enter bestätigen. Erwartet: Formel zeigt
danach den geänderten Inhalt gerendert. Speichern. Erwartet: neue
Version in der Historie, Ansicht zeigt die geänderte Formel korrekt
gerendert, alle anderen Inhalte unverändert.

⚠️ Bekannte, bewusste Anzeige-Divergenzen zwischen Editor und
Dokument-Ansicht (KEIN Bug, bitte nicht melden – Roundtrip bleibt in
beiden Fällen byte-identisch, nur die Live-Anzeige weicht ab):
(a) Ein einzeiliges `$$…$$`-Paar MITTEN in einer Zeile (nicht am
Zeilenanfang, z. B. „Vorher $$x^2$$ nachher“) bleibt im Editor als
Rohtext sichtbar, während die Ansicht es als eingebettete Formel
rendert. (b) Eine Zeile mit einem Codespan gefolgt von einem
`$$…$$`-Paar auf derselben Zeile (z. B. `` `x` $$y$$ ``) bleibt im
Editor ebenfalls komplett als Rohtext stehen, während die Ansicht
Codespan und Formel nebeneinander rendert. Ein einfaches `$…$`-Paar
nach einem Codespan (z. B. `` `code` und $x$ hier. ``) funktioniert
dagegen in BEIDEN Ansichten normal.

**D6 [VERBUNDEN] Codeblock-Roundtrip im Editor.** Voraussetzung: Ein
Dokument mit mindestens einem Fenced-Codeblock (z. B. aus C10) – bei
Bedarf vorher per Chat anlegen (siehe C10) oder direkt über den
Toolbar-Knopf „Codeblock“ (`</>`-Symbol, neben dem Inline-Code-Knopf)
im Editor selbst einfügen; den Inhalt testweise um eine Raute-Zeile mit
Dollarzeichen und Pipe-Zeichen ergänzen (Fence-Repro, v7.33-Fix, vorher
🔴-Finding A, siehe DECISIONS #75 – bewusst MIT führender „#“, wie eine
echte Kommentar-/Überschriftenzeile): `# Preis: $5 | Menge: 3`. Editor
öffnen. Erwartet: Der Codeblock erscheint monospaced (grauer/dezenter
Kasten, eigene Schriftart), NICHT als Roh-```-Text; die „#“-Zeile bleibt
Teil DIESES EINEN Kastens (kein Zerfall in mehrere Absätze/Blöcke),
erzeugt KEINE eigene Überschrift und KEINEN zusätzlichen Eintrag in der
Gliederungs-Leiste rechts. OHNE etwas zu ändern speichern: Erwartet KEIN
Commit und keine neue Version in der Historie (No-op). Dann den
Code-Inhalt geringfügig ändern (z. B. einen weiteren Kommentar ergänzen)
und speichern. Erwartet: neue Version in der Historie, Ansicht zeigt den
geänderten Code korrekt monospaced (weiterhin EIN Kasten, weiterhin
keine Phantom-Überschrift), Dollarzeichen, Pipe-Zeichen UND die
führende „#“ im Code bleiben wörtlich erhalten (keine Formel-, Tabellen-
oder Struktur-Fehlinterpretation), alle anderen Inhalte (inkl.
eventueller Formeln aus D5) unverändert.

**D6b [VERBUNDEN][API] Codeblock in einem Listenpunkt über mehrere Zyklen
(v7.46-Fix, vorher 🔴-Finding: eine zusätzliche Leerzeile pro
Speicherzyklus, DECISIONS #94).** ⚠️ Bekannte Editor-Grenze (v7.48-Befund,
DECISIONS): Ein Codeblock LÄSST SICH NICHT über den Toolbar-Knopf
„Codeblock“ (`</>`) innerhalb eines Listenpunkts anlegen – TipTaps
Standard-„ListItem“ verlangt zwingend einen Absatz als ERSTES Kind eines
Listenpunkts; der Knopf hebt den Codeblock deshalb komplett aus der Liste
heraus (`<pre>` landet als Geschwister NEBEN der Liste, keine
Verschachtelung mehr). Das ist KEIN Fund/Finding, bitte NICHT erneut
melden – dieser Testfall prüft deshalb bewusst den tatsächlich
funktionierenden Weg: **per Chat/KI erzeugter, bereits verschachtelter
Codeblock**. Im QA-Notizbuch per Chat: „Lege einen Stichpunkt ‚QA-Punkt‘
an und darunter, als Teil desselben Punkts, einen Codeblock mit exakt der
Zeile ‚qa code zeile‘.“ (genau 1 API-Aufruf). Erwartet: Im Dokument
erscheint „QA-Punkt“ als Stichpunkt, direkt darunter EIN monospaced
Codeblock, sichtbar eingerückt (Teil des Listenpunkts, nicht bündig mit
dem linken Rand). Editor öffnen (Roundtrip-Probe), ohne etwas zu ändern
speichern (No-op), Editor ein DRITTES Mal öffnen und – diesmal an einer
ANDEREN Stelle im Dokument (z. B. einem späteren Absatz) – eine kleine,
harmlose Änderung vornehmen (z. B. ein Wort ergänzen) und speichern.
Erwartet: Nach allen drei Zyklen zeigt der Codeblock im Listenpunkt
weiterhin GENAU „qa code zeile“ – KEINE zusätzliche Leerzeile zwischen
dem Code und dem unteren Rand des Kastens, unabhängig davon, wie oft
geöffnet/gespeichert wurde, UND weiterhin sichtbar eingerückt als Teil
von „QA-Punkt“. (v7.57.3: Ansicht rückt den Block jetzt ein und entfernt
die Zaun-Einrückung aus dem Code-Text, DECISIONS #133)

**D7 [VERBUNDEN] Link-Dialog im Editor.** Editor öffnen, etwas Text
markieren, Link-Knopf (Kettensymbol) in der Toolbar anklicken. Erwartet:
Popover mit Feldern „Titel“ und „URL“ öffnet sich, Titel ist bereits mit
der Markierung vorbelegt. Titel auf „33487“ (reine Zahl) ändern und
„Einfügen“ klicken. Erwartet: Fehlermeldung, dass reine Zahlen für
Quellen-Fußnoten reserviert sind; es wird NICHTS eingefügt, Popover
bleibt offen. Titel auf „Azure-Ticket“ ändern, als URL
`dev.azure.com/reasult/Reasult/_workitems/edit/33487` (bewusst OHNE
„https://“) eingeben, „Einfügen“ klicken. Erwartet: Der Linktext
erscheint im Editor optisch abgehoben (blau/unterstrichen), NICHT wie
eine kleine hochgestellte Fußnote. Cursor erneut in diesen Link setzen
und den Link-Knopf anklicken. Erwartet: Popover zeigt Titel und URL
vorbelegt (URL jetzt mit ergänztem „https://“) sowie zusätzlich die
Knöpfe „Entfernen“ und „Öffnen“; „Öffnen“ öffnet die URL in einem neuen
Tab. Popover schließen (Link-Knopf erneut klicken oder in den Editor-
Text klicken). An einer ANDEREN Stelle im Dokument einen Textabschnitt
markieren und eine vollständige URL (z. B. `https://example.com`) DARÜBER
einfügen (Einfügen aus der Zwischenablage oder Eintippen samt
folgendem Leerzeichen). Erwartet: Die Auswahl wird automatisch zu einem
Link (Autolink/Einfügen-Erkennung). Eine E-Mail-Adresse (z. B.
`max@example.com`) samt folgendem Leerzeichen eintippen. Erwartet: KEIN
automatischer Link (nur http/https werden verlinkt, siehe DECISIONS.md
#55 Nachbesserung Finding 2). Speichern. Erwartet: neue Version in
der Historie, Ansicht zeigt den Dialog-Link wie in C11, der zweite Link
öffnet ebenfalls in einem neuen Tab. Editor OHNE JEDE weitere Änderung
erneut öffnen und direkt speichern. Erwartet: KEIN Commit/keine neue
Version (No-op-Roundtrip, wie schon bei D5/D6 für Formeln/Codeblöcke) –
außer der zweite Link (`https://example.com`) passt zufällig zu einem
unter Einstellungen konfigurierten Provider MIT Zugangsdaten (v7.12,
siehe D9): dann löst das Speichern erwartungsgemäß EINEN Commit aus
(Titel-Auflösung), das ist KEIN Bug.
⚠️ Bekannte, bewusste Normalisierung (KEIN Bug, bitte nicht melden): Eine
im Link-Dialog eingegebene URL mit Leerzeichen, unbalancierten/
verschachtelten runden Klammern, `"` oder `<`/`>` wird beim Einfügen
automatisch prozent-encodiert (z. B. `%20` für ein Leerzeichen) – eine
einzelne Ebene balancierter Klammern (z. B. ein Wikipedia-Link) bleibt
dagegen unverändert lesbar.

**D7b [OFFEN] Enter am Ende eines Links (v7.56, DECISIONS #116).** Editor
öffnen, ans Dokumentende gehen und dort einen neuen Absatz anlegen.
„QA-Linktext“ tippen, den Text markieren, Link-Knopf klicken, als URL
`https://dev.azure.com/qa/proj` eingeben, „Einfügen“ klicken. DANACH die
computer-tool-Taste „End“ senden und per javascript_tool prüfen, dass
`window.getSelection().isCollapsed === true` ist und der Anker innerhalb
des Linktexts liegt (z. B. `window.getSelection().anchorNode.textContent`
enthält „QA-Linktext“). Hinweis: Enter bei noch MARKIERTEM Linktext
ersetzt die Markierung durch einen Absatzumbruch – das ist
Standardverhalten jedes Editors und KEIN Fehler; die Prüfung oben stellt
sicher, dass tatsächlich ein kollabierter Cursor getestet wird. Erst dann
die computer-tool-Taste „Return“ senden (echtes Tastenereignis, NICHT per
Skript/dispatchEvent ausgelöst). Erwartet (javascript_tool, muss `true`
liefern): `const ed = document.querySelector('.tiptap-doc'); const prev =
ed.children[ed.children.length - 2], last = ed.lastElementChild;
prev.querySelector('a[href="https://dev.azure.com/qa/proj"]')
?.textContent === 'QA-Linktext' && last.textContent === ''`. Hinweis:
„leer“ heißt `textContent === ''` – ein leerer Absatz enthält in
ProseMirror immer ein `<br class="ProseMirror-trailingBreak">`, ein
Vergleich über `children.length === 0`/`innerHTML === ''` wäre deshalb
fälschlich rot. Zusatz 1: denselben Ablauf mit einem Link OHNE
Provider-Icon wiederholen (URL `https://example.com/seite` statt der
Azure-URL) – Erwartung analog (javascript_tool, muss `true` liefern):
`const ed = document.querySelector('.tiptap-doc'); const prev =
ed.children[ed.children.length - 2], last = ed.lastElementChild;
prev.querySelector('a[href="https://example.com/seite"]')?.textContent
=== 'QA-Linktext' && last.textContent === ''`. Zusatz 2: Enter
stattdessen MITTEN im Linktext auslösen – deterministisch per Tastatur
statt Klick per Maus (Pixelposition wäre nicht reproduzierbar): Cursor
mit der computer-tool-Taste „End“ ans Ende des Linktexts setzen, danach
5× „ArrowLeft“ senden (Cursor landet zwischen „Lin“ und „ktext“), per
javascript_tool bestätigen, dass die Selektion kollabiert ist
(`window.getSelection().isCollapsed === true`), dann Return. Erwartet:
Der Linktext teilt sich an der Cursorposition in zwei Absätze auf, BEIDE
Hälften bleiben als Link erhalten (nichts geht verloren) – exakt prüfbar
(javascript_tool, muss `true` liefern): `const ed =
document.querySelector('.tiptap-doc'); const prev = ed.children[
ed.children.length - 2], last = ed.lastElementChild;
prev.querySelector('a')?.textContent === 'QA-Lin' &&
last.querySelector('a')?.textContent === 'ktext'`. Editor über
„Abbrechen“ verlassen (keine der Testeinfügungen wird gespeichert).

**D7c [OFFEN] Link-Popover: Fokus zurück in den Editor und Enter =
Einfügen (v7.58, DECISIONS #135).** ⚠️ Fenster-Fokus (Vorbedingung): Im
Claude-Browser-Pane in einem AKTIVEN, sichtbaren Tab im Vordergrund
ausführen (`document.hasFocus()` muss `true` liefern). Im verdeckten
QA-Chrome (siehe „Hinweise QA-Chrome“ (a)) kann `document.hasFocus()`
`false` sein; Vorbedingung ist dort stattdessen: vor dem Fall einmal `zoom`
ausführen (Renderer wecken) und mit einer Tastenprobe sicherstellen, dass
echte Tasten ankommen – der getippte Text „QA-Link“ muss nach dem Tippen
(vor dem Markieren) per javascript_tool im Absatz stehen; fehlt er, ist das
ein Umgebungsproblem (erneut `zoom`, sonst ÜBERSPRUNGEN), KEIN App-Finding.
Die `activeElement`-Prüfung unten bleibt auch dort gültig (sie misst den
DOM-Fokus im Dokument, nicht den Fenster-Fokus); den `hasFocus()`-Wert im
Bericht vermerken. Editor öffnen, ans Dokumentende gehen, neuen Absatz
anlegen, „QA-Link“ tippen, den Text markieren, Link-Knopf klicken, als URL
`https://example.com/qa` eingeben und „Einfügen“ mit der MAUS klicken.
Erwartet (javascript_tool, muss `true` liefern):
`document.activeElement === document.querySelector('.tiptap-doc')` (der
Fokus liegt im Editor, NICHT auf `body`; vor v7.58 fehlte er dort), und das
Popover ist geschlossen. OHNE weiteren Klick sofort per computer-tool die
Tasten „x“ und „y“ EINZELN senden (echte Tastenanschläge; bewusst
KLEINBUCHSTABEN – „X“/„Y“ per computer-key erzeugt im QA-Chrome ohnehin
„x“/„y“, getippt und erwartet wird daher klein). Erwartet (javascript_tool,
muss `true` liefern): `const p =
document.querySelector('.tiptap-doc').lastElementChild;
p.querySelector('a[href="https://example.com/qa"]')?.textContent ===
'QA-Link' && p.textContent.endsWith('QA-Linkxy')` (gleichwertig
case-insensitiv: `p.textContent.toLowerCase().endsWith('qa-linkxy')`) – der
weitergetippte Text steht HINTER dem Link und ist NICHT Teil des Links.
**Enter im URL-Feld:** neuen Absatz anlegen, „QA-Link2“ tippen und
markieren, Link-Knopf klicken,
URL `https://example.com/qa2` ins URL-Feld tippen und dort die
computer-tool-Taste „Return“ senden (echtes Tastenereignis). Vorher die
Zahl der Kinder von `.tiptap-doc` notieren. Erwartet: Link eingefügt,
Popover zu, Fokus im Editor, die Zahl der Kinder von `.tiptap-doc` ist
UNVERÄNDERT (Enter erzeugt keinen zusätzlichen Absatz im Editor); ein
sofort getipptes „z“ (klein, wie oben) steht hinter dem Link. Ebenso
**Enter im Titelfeld** (neuer Absatz „QA-Link3“, URL `https://example.com/qa3`, Titel um „b“
ergänzen, im TITEL-Feld Return): fügt ebenfalls ein. **Enter mit Fehler:**
neuen Absatz anlegen, „QA-Link4“ tippen und markieren, Link-Knopf klicken,
als URL `https://example.com/qa4` eintragen, dann den Titel auf „33487“
(reine Zahl) ändern und im Titelfeld Return senden.
Erwartet: dieselbe Fehlermeldung wie beim Klick auf „Einfügen“ (D7), es
wird NICHTS eingefügt, das Popover bleibt offen und der Fokus bleibt im Feld
(`document.activeElement` ist `input[placeholder="Sprechender Titel"]`);
ebenso mit leerer URL bzw. `javascript:alert(1)` im URL-Feld (Fehlermeldung,
kein Einfügen). **Entfernen:** den Cursor in den Link aus dem ersten Schritt
setzen, Link-Knopf klicken (Knöpfe „Übernehmen“/„Entfernen“/„Öffnen“),
„Entfernen“ klicken. Erwartet: der Text „QA-Link“ bleibt stehen, ist aber
kein Link mehr, der Fokus liegt im Editor und die Selektion ist zu einem
Cursor am Textende kollabiert (`window.getSelection().isCollapsed ===
true`); ein sofort getipptes „w“ wird ANGEHÄNGT und ersetzt den Text nicht.
Bekannte, bewusste Eigenheiten (KEIN Finding): Direkt nach dem Einfügen ist
der Link-Knopf nicht hervorgehoben, und ein sofortiges erneutes Öffnen zeigt
„Einfügen“ statt „Übernehmen“ (der Cursor steht bewusst außerhalb des Links,
DECISIONS #135); nach einer Cursorbewegung in den Link verhält es sich wie
zuvor. Auf Android-Bildschirmtastaturen kann Enter während einer laufenden
Wortkomposition wirkungslos bleiben (der Knopf funktioniert weiter). Editor
über „Abbrechen“ verlassen (keine der Testeinfügungen wird gespeichert).

**D8 [VERBUNDEN][API] Automatische Titel-Ermittlung im Link-Dialog (v7.12).**
NUR ausführen, wenn unter Einstellungen (siehe A4) bereits ein Provider
MIT Zugangsdaten (PAT bzw. E-Mail+API-Token) hinterlegt ist – der
Tester trägt selbst NIEMALS Zugangsdaten ein; ist keiner konfiguriert,
diesen Fall als ÜBERSPRUNGEN melden (kein Finding). Editor öffnen,
Link-Knopf klicken, als URL ein passendes Ziel des konfigurierten
Providers eintragen (z. B. bei Azure DevOps eine
`https://dev.azure.com/<org>/<projekt>/_workitems/edit/<id>`-URL) –
Zeichen für Zeichen eintippen ODER in einem Zug einfügen. Erwartet: Ein
Knopf „Titel ermitteln“ (Funkeln-Icon) erscheint im Popover, sobald die
URL zum Provider passt – NUR bei diesem Provider, nicht bei einer
beliebigen anderen URL. OHNE weiteren Klick: Nach kurzer Verzögerung
(rund eine halbe bis eine Sekunde, Spinner erscheint kurz im Knopf)
befüllt sich das Titelfeld automatisch – bei Azure DevOps im Format
„{Typ} {ID}: {Titel}“ – ODER es erscheint eine verständliche
Fehlermeldung im Popover. Bei einem GÜLTIGEN PAT: Titel wird automatisch
befüllt. War das hinterlegte PAT ungültig/abgelaufen/falsch zugeordnet:
Erwartet eine KLARE Auth-Meldung, z. B. „PAT ungültig oder abgelaufen,
oder PAT gehört nicht zur Organisation ‚…‘.“ bzw. bei fehlender
Berechtigung ein Hinweis auf den Scope „Work Items: Read“ – NICHT mehr
die frühere, irreführende „Netzwerk/CORS“-Meldung (Auftrag v7.12 Teil A,
DECISIONS.md #58 – DevOps antwortet bei ungültiger Auth mit einem
CORS-losen Redirect statt 401, das wurde jetzt entlarvt). Bei einer
ECHTEN Confluence-CORS-Sperre des Atlassian-Tenants bleibt „Netzwerk/
CORS“ weiterhin die korrekte, dokumentierte Meldung (KEIN Bug). Danach:
Titelfeld manuell überschreiben (z. B. „Mein eigener Titel“), URL
geringfügig ändern (ein Zeichen anhängen und wieder löschen) und kurz
abwarten. Erwartet: Der manuell eingegebene Titel bleibt UNVERÄNDERT –
ein automatischer Fetch überschreibt ihn NIE. Der Knopf „Titel
ermitteln“ bleibt zusätzlich als manueller Retry nutzbar. Bei Erfolg:
Titel vor dem Einfügen bei Bedarf noch anpassen, „Einfügen“ klicken,
speichern. Erwartet: Link erscheint in der Ansicht wie in C11/C12
beschrieben (inkl. Icon).

**D9 [VERBUNDEN][API] Auto-Auflösung beim Speichern/in Chat-Ops (v7.12).**
Nur ausführen, wenn wie bei D8 bereits ein Provider MIT Zugangsdaten
konfiguriert ist (sonst ÜBERSPRUNGEN, kein Finding). (a) Editor-Pfad:
Ein Dokument mit einem noch UNAUFGELÖSTEN Link zum konfigurierten
Provider anlegen – z. B. per Copy-Paste eine nackte
`https://dev.azure.com/<org>/<projekt>/_workitems/edit/<id>`-URL (OHNE
den Link-Dialog zu benutzen) mitten in einen Absatz einfügen, Editor
öffnen falls nötig neu laden, dann OHNE JEDE weitere Änderung direkt
speichern. Erwartet: Anders als der sonstige No-op-Roundtrip (siehe
D5–D7) löst dieses Speichern JETZT einen Commit aus, die nackte URL im
Dokument wird zu einem sprechenden Linktitel aufgelöst. (b) Chat-Pfad:
Im Chat eine Notiz mit genau so einer nackten Provider-URL diktieren
(z. B. „Notiere: <URL> muss noch geprüft werden“). Erwartet: Nach der
Antwort zeigt das Dokument die URL ebenfalls als aufgelösten Link
(Titel statt roher URL) – die Auflösung passiert im Hintergrund, ohne
zusätzliche Nutzeraktion und ohne sichtbaren Fehlertext im Chat, selbst
wenn die Auflösung im Hintergrund scheitern sollte (dann bleibt die URL
schlicht unverändert stehen).

**D10 [VERBUNDEN] Kapitel im Editor (#-Knopf, Gliederungs-Leiste,
Roundtrip, v7.14).** Editor öffnen (Stift-Knopf). Erwartet: ein neuer
Toolbar-Knopf „Kapitel (#)“ (H1-Symbol) erscheint VOR dem
Abschnitts-Knopf (##). Rechts neben dem Editor-Bereich erscheint (NUR auf
Desktop-Breite; auf einem schmalen/mobilen Fenster fehlt sie bewusst –
kein Bug) eine schmale Gliederungs-Leiste in ähnlicher Breite wie die
Dokument-Leiste. Cursor in eine Zeile setzen (z. B. „QA-Kapitel Eins“
eintippen), „Kapitel (#)“ klicken. Erwartet: Die Zeile wird zu einer
großen Kapitel-Überschrift; in der Gliederungs-Leiste erscheint SOFORT ein
neuer, kräftig hervorgehobener Eintrag dafür. Darunter zwei `##`-Abschnitte
anlegen/vorhandene nutzen. Erwartet: Sie erscheinen in der Leiste
eingerückt unterhalb des Kapitel-Eintrags. Cursor an den Dokumentanfang
setzen, dann in der Leiste auf einen weiter unten stehenden Eintrag
klicken. Erwartet: Der Editor scrollt zur entsprechenden Überschrift, der
Cursor springt dorthin (direkt danach getippter Text erscheint an dieser
Stelle, nicht am alten Cursor-Ort). Speichern. Erwartet: neue Version in
der Historie, Dokument-Ansicht zeigt das neue Kapitel wie in C13
beschrieben. Editor OHNE JEDE weitere Änderung erneut öffnen und direkt
speichern. Erwartet: KEIN Commit/keine neue Version (No-op-Roundtrip, wie
bei D5–D7 für Formeln/Codeblöcke/Links) – die `#`-Kapitelzeile bleibt
byte-stabil erhalten.

**D11 [VERBUNDEN] Spitze Klammern und Et-Zeichen im Editor (v7.24
Bugfix).** Editor öffnen (Stift-Knopf), in einen NEUEN, eigenen
Stichpunkt tippen (Cursor zuerst ans Ende einer bestehenden Zeile setzen
und Enter drücken, NICHT mitten in eine bestehende Zeile klicken und dort
tippen – ein Klick mitten in fremden Text plus Tippen ist kein Testziel
dieses Falls): „a < b und Tom & Jerry sowie c > d“. Speichern. Erwartet:
Die Dokument-Ansicht zeigt GENAU diesen Text mit den echten Zeichen „<“,
„&“, „>“ – NICHT als „&lt;“/„&amp;“/„&gt;“. Editor erneut öffnen: Der
Text erscheint dort ebenfalls mit den echten Zeichen (Editor-interne
Anzeige war nie betroffen). Zusätzlich, falls im Dokument bereits ein
farbig markierter Textabschnitt existiert (z. B. aus einem früheren
Test): Prüfen, dass die Farbe weiterhin korrekt angezeigt wird (keine
Regression durch diesen Fix). Beobachtungspunkt (v7.27, Fix eines
inzidentellen 🟡-Fundes aus einem früheren Lauf dieses Falls, HEAD
e0102c9): Falls das bearbeitete Notizbuch frisch angelegt ist und seine
Inbox noch den Einladungstext „_Noch nichts erfasst. …_“ trägt – im
Editor erscheint dieser Platzhalter GAR NICHT mehr (weder les- noch
antippbar); ein versehentliches Tippen mitten in ihn (der ursprüngliche
Auslöser des Fundes) kann seitdem nicht mehr passieren.

**D12 [VERBUNDEN] AutoKorrektur beim Tippen im Editor (v7.25).** Editor
öffnen (Stift-Knopf), in einen neuen Stichpunkt tippen (Leerzeichen nach
jedem Trigger nicht vergessen, einige feuern erst danach): „Pfeil ->
Ziel, Gedanke -- weiter, Pfeil --> Ziel, (c) 2026, a <= b, 1/2 Becher,
Hi :) \alpha.“. Erwartet: Nach dem Tippen stehen dort die ECHTEN Symbole
„→“, „–“, „⟶“, „©“, „≤“, „½“, „😊“, „α“ (NICHT die roh getippten
Zeichenketten) – insbesondere „-->“ muss als „⟶“ erscheinen, NICHT als
„– >“ oder ein anderes kaputtes Zwischenergebnis (Ketten-Konflikt-Test).
Direkt nach einer Ersetzung (z. B. dem Pfeil) EINMAL Backspace drücken:
Erwartet, der getippte Originaltext („->“) erscheint wieder anstelle des
Symbols (Undo der Ersetzung, Word-Verhalten). Codeblock-Knopf, hinein
„->“ tippen: Erwartet bleibt buchstäblich „->“ stehen (keine Ersetzung
in Code). Speichern, Editor erneut öffnen: alle Symbole bleiben
unverändert stehen (Roundtrip). Danach in den Einstellungen (Zahnrad)
zum Abschnitt „AutoKorrektur (Editor & Schnellnotizen)“ (bis v7.57
„AutoKorrektur (Editor)“) scrollen: Kategorie „Pfeile“
abwählen, Dialog schließen, Editor erneut öffnen, „->“ tippen – erwartet
KEINE Ersetzung mehr (Kategorie greift). Kategorie „Pfeile“ wieder
anhaken. Danach unter „Eigene Ersetzungen“ einen Trigger „qatest“ mit
Ersetzung „✅“ hinzufügen, Dialog schließen, Editor erneut öffnen, „Test
qatest Ende“ tippen – erwartet erscheint „✅“ anstelle von „qatest“
(eigene Ersetzung wirkt nach dem Neuöffnen). Eigene Ersetzung „qatest“
danach wieder löschen (Cleanup). Nicht speichern, Editor per „Abbrechen“
schließen (keine Test-Zeile im Dokument hinterlassen).

*Präzisierung nach v7.32-Lauf (Findings D12a/b/c, v7.33 Root-Cause-
Untersuchung, siehe DECISIONS #78):* Brüche und „<=“ feuern per Design erst
NACH einem zusätzlichen, direkt danach getippten Zeichen (Terminator –
Leerzeichen/Satzzeichen genügt), das ist KEIN Bug, sondern dieselbe
Terminator-Logik wie bei „--“/„<-“ (siehe AutoKorrektur-Kopfkommentar in
`src/lib/autocorrect.js`): „1/2 Becher“ bzw. „a <= b“ (jeweils MIT
Leerzeichen danach, wie oben in der Testzeile bereits vorgegeben) sind
gültige, vollständige Repros – „1/2“ bzw. „<=“ ALLEIN ohne folgendes Zeichen
zeigt erwartungsgemäß (noch) KEINE Ersetzung und ist kein Fehlschlag. Für
den Kategorie-Abwahl-Test (Pfeile) gilt zwingend die Reihenfolge „Dialog
schließen, Editor ERNEUT öffnen“ – ein bereits VOR der Abwahl geöffneter,
weiterhin offener Editor zieht die Änderung laut Hinweistext im Dialog
bewusst NICHT nach (kein Fehlschlag, wenn dort trotzdem weiter ersetzt
wird).

**D13 [VERBUNDEN] Kapitel/Abschnitte in der Gliederungs-Leiste per
Drag&Drop umsortieren (v7.26, NUR Editor/Desktop-Breite).** Editor öffnen
(Stift-Knopf), falls nötig zunächst wie in D10 zwei `#`-Kapitel mit je
mindestens einem `##`-Abschnitt anlegen (z. B. „QA-Kapitel Eins“ mit
„QA-Abschnitt A“, „QA-Kapitel Zwei“ mit „QA-Abschnitt B“) und einmal
speichern. Editor erneut öffnen. Erwartet: Jeder Eintrag in der
Gliederungs-Leiste zeigt links einen kleinen Ziehgriff (drei senkrechte
Punkte). Zuerst OHNE zu ziehen auf einen Eintrag klicken (neben dem
Griff): Erwartet wie bisher (D10) springt der Cursor zur Überschrift – der
Griff selbst löst KEINEN Sprung aus. Dann: Maustaste auf dem Griff von
„QA-Kapitel Zwei“ gedrückt halten und den Eintrag über „QA-Kapitel Eins“
ziehen. Erwartet: Der gezogene Eintrag wird während des Ziehens
halbtransparent, an gültigen Zwischenpositionen erscheint eine kurze
farbige Linie als Ablege-Anzeige; lässt man die Maustaste dort los, wo
die Linie VOR „QA-Kapitel Eins“ steht, tauschen die beiden Kapitel im
Dokument die Reihenfolge (Leiste zeigt sofort „QA-Kapitel Zwei“ oben).
Danach: Griff von „QA-Abschnitt A“ (jetzt im unteren Kapitel) gedrückt
halten und in das JEWEILS ANDERE Kapitel ziehen (kapitelübergreifend),
dort loslassen. Erwartet: Der Abschnitt erscheint in der Leiste
eingerückt unter dem NEUEN Kapitel. Speichern. Erwartet: neue Version in
der Historie, die Dokument-Ansicht zeigt exakt die per Ziehen erzeugte
Reihenfolge (Kapitel- und Abschnitts-Überschriften an der erwarteten
Stelle, Inhalte darunter vollständig und unverändert). Editor erneut
öffnen: Reihenfolge bleibt wie gespeichert. Danach eine WEITERE
Verschiebung durchführen, aber NICHT speichern, sondern „Abbrechen“
klicken: Editor erneut öffnen (oder Dokument-Ansicht ansehen) – erwartet
KEINE Änderung gegenüber dem letzten Speicherstand (Abbrechen verwirft
zuverlässig). Auf einem schmalen/mobilen Fenster: Gliederungs-Leiste
bleibt wie bisher (D10) ausgeblendet – kein Drag&Drop dort zu erwarten
(kein Bug).

**D14 [OFFEN] Absoluter Windows-Pfad wird automatisch zu einem
file:-Link (v7.31, Nutzer-Befund Live + Nutzerwunsch; Klick-Feedback
überarbeitet in v7.39).** Editor öffnen (Stift-Knopf, im QA-Notizbuch),
in einen Absatz eine Testzeile mit einem erfundenen absoluten
Windows-Pfad OHNE bestehenden Link tippen, z. B. „Beleg:
C:\Users\test\QA-Beleg.docx im Ordner.“ Speichern. Erwartet: In der
Dokument-Ansicht erscheint „QA-Beleg“ als unterstrichener, blauer Link
genau an der Stelle des Pfads (Linktext = Dateiname OHNE Endung), der
übrige Satz bleibt unverändert; KEIN hochgestelltes Fußnoten-Symbol.
Mit der Maus über den Link fahren: Tooltip zeigt den vollen Windows-Pfad
(Backslash-Form) an (der eigentliche Link-Href ist seit v7.36 NICHT mehr
menschenlesbar, siehe unten). Auf den Link klicken: erwartet erscheint
kurz ein Hinweis „wird geöffnet …“ direkt neben dem Link (verschwindet
nach ~1 s von selbst) – das gilt für einen Laufwerkspfad wie in diesem
Testfall IMMER, unabhängig vom Rest dieses Absatzes. **WICHTIG (v7.39):**
Es wird NICHTS mehr in die Zwischenablage kopiert – bis v7.38 kopierte
JEDER Klick zusätzlich den Windows-Pfad dorthin, das ist bewusst
ERSATZLOS entfernt (überschrieb sonst ungefragt den bisherigen
Zwischenablage-Inhalt des Nutzers), NICHT mehr prüfen/erwarten. Was der
Klick DARÜBER HINAUS auslöst, hängt seit v7.36 vom Testkanal ab:
- **Im eingebetteten Browser-Pane dieses Testlaufs:** Custom-Protocol-
  Navigation (`notizbuch-open:…`) löst dort grundsätzlich NICHTS aus,
  unabhängig vom Mechanismus – das ist KEIN Fehler und wird nicht als
  Finding gemeldet (siehe D14b für den Grund und den echten Testkanal).
- **Im echten Browser des Nutzers** (nicht Teil dieses automatisierten
  Laufs, siehe D14b): Der Klick navigiert direkt zur
  `notizbuch-open:v1?path=…`-Protokoll-URL – mit installiertem Handler
  öffnet sich die Datei im registrierten Programm, ohne installierten
  Handler zeigt der Browser eine eigene Fehlermeldung („keine App für
  dieses Protokoll“ o. Ä.); das „wird geöffnet …“-Feedback erscheint in
  BEIDEN Fällen (die App weiß clientseitig nicht, ob ein Handler
  installiert ist), es ist also KEIN verlässlicher Beleg für ein
  tatsächliches Öffnen.
Editor erneut öffnen: Der Link bleibt als echter, klickbarer Link
erhalten (kein Zerfall in eckige Klammern/Klartext) und lässt sich über
den Link-Knopf (Cursor hineinsetzen, Kettensymbol) als
„file:///C:/Users/test/QA-Beleg.docx“ im Popover ablesen (die im
Dokument gespeicherte Markdown-Syntax bleibt unverändert file:-basiert –
nur der beim Anzeigen gerenderte Link-Href wird zur Protokoll-URL
umgebaut, siehe D14b). Danach die Testzeile wieder entfernen und
speichern (Cleanup).

**D14c [OFFEN] Zitierter Windows-Pfad mit Leerzeichen wird ebenfalls
automatisch verlinkt (v7.37, Nutzer-Befund Live).** Windows liefert
einen Pfad bei „Als Pfad kopieren“ (Explorer, Umschalt+Rechtsklick) IN
doppelten Anführungszeichen – genau so fügt ein Nutzer ihn typischerweise
ein, und genau das erkannte D14 bisher NICHT (weder die Inline- noch die
Ganze-Zeile-Regel dort). Editor öffnen, eine Testzeile mit einem
erfundenen, IN ANFÜHRUNGSZEICHEN eingeschlossenen Pfad MIT Leerzeichen
tippen, z. B. `"C:\Users\test\QA Ordner\QA Beleg mit Leerzeichen.docx"`
(die Anführungszeichen gehören mit zur Testzeile). Speichern. Erwartet:
In der Dokument-Ansicht erscheint „QA Beleg mit Leerzeichen“ als
klickbarer Link – die Anführungszeichen sind dabei VERSCHWUNDEN (werden
beim Verlinken bewusst entfernt, siehe DECISIONS #79). Der übrige Test
(Tooltip, Klick-Verhalten, Editor-Roundtrip) läuft wie in D14. Danach
zusätzlich prüfen: derselbe Pfad OHNE Anführungszeichen, aber mit einem
kurzen (≤ 5 Wörter je Pfadsegment) Leerzeichen-Segment, allein auf einer
Zeile (z. B. „C:\Users\test\QA Ordner\QA Beleg.docx“), wird ebenfalls
verlinkt (bestehende Ganze-Zeile-Regel, D14 – kein neues Verhalten,
schadet aber nicht, das hier nochmal mitzuprüfen). Danach die Testzeile(n)
wieder entfernen und speichern (Cleanup).

**D14b [MANUELL] Protokoll-Klick öffnet die Datei im registrierten
Programm (v7.35, Mechanismus überarbeitet in v7.36, v7.37 UND v7.38).**
NICHT durch den Tester-Agenten ausführbar UND NICHT im eingebetteten
Browser-Pane dieses Testlaufs überprüfbar (siehe Markierungs-Legende
oben) – ein Klick auf eine `notizbuch-open:…`-Protokoll-URL löst dort
GRUNDSÄTZLICH nichts aus (Custom-Protocol-Navigation aus eingebetteten/
automatisierten Browser-Kontexten wird von Chromium unterbunden),
UNABHÄNGIG vom Mechanismus – ein Fehlschlag DORT ist also KEIN Hinweis
auf einen Fehler. Dieser Testfall gilt AUSSCHLIESSLICH im echten,
eigenständig geöffneten Browser des Nutzers (z. B. ein normales
Edge-/Chrome-Fenster, NICHT das Browser-Pane dieses Tools).
**DIAGNOSE-HINWEIS für künftige, ähnliche Fälle:** Ein Protokoll-Ziel,
dessen Registry-Befehl auf eine FRISCH SELBST KOMPILIERTE, dem Rechner
bis dahin unbekannte `.exe` zeigt, wurde auf einem Firmenrechner
nachweislich vom Endpoint-/Reputationsschutz still verworfen (kein
Dialog, kein Aufruf – selbst mit gültiger Signatur), obwohl ETABLIERTE
Binaries (`notepad.exe`, `node.exe`) als Ziel desselben Mechanismus
zuverlässig funktionierten – siehe DECISIONS #79 „Architektur-Wechsel
v7.38“ für die vollständigen Kontrollmessungen (inkl. der zwischenzeitlich
widerlegten Hypothese „Chrome blockiert Skript-Interpreter“). Seit v7.38
zeigt die Registry deshalb DIREKT auf `node.exe` (beim Nutzer bereits
vorhanden) mit `notizbuch-open.js` als Argument – KEIN eigens
kompilierter Launcher, KEIN PowerShell-Handler mehr.
Voraussetzung ist eine EINMALIGE, lokale Einrichtung durch den Nutzer
selbst: `notizbuch-app/tools/notizbuch-open-setup.ps1` einmal per
PowerShell auf dem Testrechner ausführen (Node.js muss dafür bereits
installiert sein – das Setup löst `node.exe` über PATH bzw. Standard-
Installationspfade auf und bricht mit einer klaren Meldung ab, falls
nichts gefunden wird, BEVOR irgendetwas geschrieben wird; registriert
`notizbuch-open:` NUR unter HKCU, keine Adminrechte nötig; `-Uninstall`
entfernt die Installation UND jeden Altbestand einer früheren v7.35-
v7.37-Installation wieder rückstandsfrei). **Wer bereits eine ÄLTERE
Version installiert hatte, MUSS das Setup erneut ausführen** – sonst
zeigt die Registry weiterhin auf den nicht mehr gepflegten alten
Launcher/Handler.
Danach wie in D14 einen file:-Link mit einem TATSÄCHLICH existierenden
Testpfad erzeugen (z. B. eine echte, harmlose Datei wie eine `.txt`) und
im echten Browser anklicken. Erwartet (Mechanismus seit v7.36: der
gerenderte Link-Href IST direkt die `notizbuch-open:v1?path=…`-Protokoll-
URL, ein normaler Linkklick navigiert also direkt dorthin; Windows ruft
dafür `node.exe notizbuch-open.js "<URL>"` auf, das Skript öffnet die
Datei anschließend selbst über `explorer.exe` – dieselbe Doppelklick-
Semantik wie zuvor `Invoke-Item`): Der Browser fragt beim ALLERERSTEN
Klick einmalig, ob „notizbuch-open“-Links geöffnet werden dürfen
(Bestätigen); danach öffnet sich die Datei im dafür unter Windows
registrierten Programm – genau wie ein Explorer-Doppelklick. **Seit
v7.39 GEÄNDERT:** Es wird NICHTS mehr in die Zwischenablage kopiert (das
frühere Clipboard-Copy-Verhalten war der Rückfallweg aus der Zeit, in
der der Protokollstart noch nicht funktionierte – ERSATZLOS entfernt,
siehe DECISIONS #79 „Zwischenablage-Kopie entfernt (v7.39)“); NICHT mehr
prüfen/erwarten.
**Ohne installierten Handler** (nicht Teil dieses Testfalls, aber gut zu
kennen): der Browser zeigt jetzt eine EIGENE Fehlermeldung („Für dieses
Protokoll ist keine Anwendung verknüpft“ o. Ä.) statt still nichts zu
tun – bewusst in Kauf genommen (siehe DECISIONS #79); seit v7.39 gibt es
in diesem Fall KEINEN Rückfallweg mehr in der App selbst (nur noch der
Tooltip mit dem vollen Pfad). Der Handler öffnet automatisch NUR
Dateitypen von einer festen Positivliste gängiger Dokument-/Medien-
formate (u. a. `.pdf`, `.txt`, `.docx`, `.png`, `.mp3` – siehe
`tools/notizbuch-open.js`, `ALLOWED_EXTENSIONS`, für die vollständige
Liste); der Test-Pfad oben sollte deshalb bewusst eine `.txt`-Datei sein.
Ein Link auf eine NICHT existierende Datei oder mit einer NICHT auf
dieser Liste stehenden Endung (z. B. `.exe`, aber auch harmlos wirkende,
nur noch nicht gelistete Formate) wird OHNE sichtbares Feedback
abgelehnt (seit v7.38 KEINE MessageBox mehr, nur ein Log-Eintrag in
`%LOCALAPPDATA%\NotizbuchOpen\notizbuch-open.log` – bewusste
Einschränkung, siehe DECISIONS #79; für den Testfall selbst bedeutet
das: „gar nichts passiert“ ist bei einer ABGELEHNTEN Datei jetzt das
ERWARTETE Verhalten, kein Fehlerbild – seit v7.39 KEIN Zwischenablage-
Trost mehr). Bekannte Grenze (KEIN Fehler, falls beobachtet): Ein sehr
langer Pfad (deutlich über der Windows-`MAX_PATH`-Grenze von 260
Zeichen, insbesondere mit vielen Leerzeichen/Umlauten) wird ab einer
bestimmten Länge NICHT mehr als file:-Link erkannt (Cap in
`FILE_URL_SRC`, `src/lib/filelinks.js`, Begründung dort) – für normale
Testpfade ohne extreme Länge irrelevant.
Danach `-Uninstall` ausführen, falls die Einrichtung nur für diesen
Testlauf vorgenommen wurde (Cleanup, sonst bleibt sie bestehen).

**D15 [VERBUNDEN] Einzug im Editor per Knopf und Tastatur (v7.41,
Nutzerwunsch „Icons wie in Excel“; Doku in v7.41.1 an das reale, bewusst
gewollte Verhalten angepasst, siehe DECISIONS #83).** Editor öffnen
(Stift-Knopf), im QA-Notizbuch einen neuen Stichpunkt „QA-Einzug A“
anlegen. Erwartet: zwei neue Toolbar-Knöpfe neben den Listen-Knöpfen
(Pfeil-Symbole „Einzug verkleinern“/„Einzug vergrößern“); der Knopf
„Einzug verkleinern“ ist ausgegraut/deaktiviert (der Absatz ist noch nicht
eingerückt). Cursor in „QA-Einzug A“ setzen, „Einzug vergrößern“ mehrfach
klicken. Erwartet: Der Absatz rückt bei jedem Klick sichtbar weiter nach
rechts; nach 6 Klicks ist der Knopf „Einzug vergrößern“ ausgegraut
(Obergrenze erreicht), ein 7. Klick tut nichts mehr. **Diese 6-Klicks-
Obergrenze gilt AUSDRÜCKLICH NUR für einen freistehenden Absatz/ein
Bild/eine Formel** (das `indent`-Attribut ist auf 0–6 geklemmt) – für
einen LISTENPUNKT (Stichpunkt/Nummerierung/Checkbox) gibt es KEINE
Tiefenbegrenzung, siehe unten. Danach mit „Einzug verkleinern“ (oder
Umschalt+Tab) wieder auf 0 zurückstellen – bei 0 ist „Einzug verkleinern“
wieder ausgegraut. Cursor erneut in den Absatz setzen und EINMAL `Tab`
drücken: Erwartet, der Absatz rückt genau wie beim Knopf-Klick eine Ebene
ein (gleiche Wirkung). `Umschalt+Tab` macht das rückgängig. Cursor in eine
Überschrift (`##`) setzen, `Tab` drücken: Erwartet KEINE inhaltliche
Änderung (Überschriften werden nie eingerückt) – **der Tastendruck wird
aber geschluckt** (v7.41.1-Nachbesserung, DECISIONS #83, Finding 5): Der
Tastaturfokus bleibt im Editor, statt (wie vor v7.41.1) über den
Browser-Standard aus dem Editor herauszuspringen. `Umschalt+Tab` verhält
sich in der Überschrift symmetrisch (ebenfalls geschluckt, kein
Fokusverlust). Speichern. Erwartet: neue Version in der Historie. Editor
OHNE JEDE weitere Änderung erneut öffnen und direkt speichern. Erwartet:
KEIN Commit/keine neue Version (No-op-Roundtrip, wie bei D5–D10).
Zusätzlich (Tastatur-Priorität, siehe DECISIONS #81): Cursor in eine
Zelle einer Tabelle setzen (bei Bedarf vorher wie in D2 eine kleine
Tabelle anlegen) und `Tab` drücken. Erwartet: Der Cursor springt wie
gewohnt zur nächsten Zelle (unverändertes Bestandsverhalten) – KEINE
Einrückung findet an der Tabelle statt. Danach denselben Zellen-Inhalt
per Überschrift-Knopf zu einer Überschrift machen (v7.41.2-Nachbesserung,
DECISIONS #84) und erneut `Tab` drücken: Erwartet weiterhin, der Cursor
springt zur nächsten Zelle (bzw. legt in der letzten Zelle eine neue
Zeile an) – NICHT wie vor diesem Fix ein wirkungsloses, geschlucktes
`Tab` (die Überschrift-Sonderbehandlung aus D15 gilt ausdrücklich nur für
eine Überschrift auf oberster Ebene, nicht innerhalb einer Tabellenzelle).

**D15c [VERBUNDEN] „Einzug verkleinern“ bei einem Listenpunkt auf
Ebene 0 hebt ihn aus der Liste – GEWOLLTES Verhalten, nicht ausgegraut
(v7.41.1, DECISIONS #83, Finding 3).** Editor öffnen, einen NICHT
eingerückten Stichpunkt anlegen, z. B. „QA-Einzug Liste“. Cursor
hineinsetzen. Erwartet: „Einzug verkleinern“ ist AKTIV (nicht ausgegraut)
– anders als bei einem freistehenden Absatz auf Ebene 0 (siehe D15).
Klicken (oder `Umschalt+Tab`). Erwartet: „QA-Einzug Liste“ wird zu einem
normalen Absatz, die Aufzählung geht verloren – exakt das aus Word
bekannte Verhalten „Listenpunkt aus der Liste heben“, kein Fehler.
Danach eine tiefe Verschachtelung anlegen (einen Stichpunkt per `Tab`
mehr als 6-mal hintereinander unter sich selbst verschachteln lassen,
z. B. durch wiederholtes Anlegen+Einrücken mehrerer Unterpunkte
untereinander): Erwartet, der Knopf „Einzug vergrößern“ graut dabei NIE
aus (im Gegensatz zur 6-Klicks-Grenze bei einem Absatz/Bild aus D15) –
die strukturelle Listen-Tiefe ist bewusst unbegrenzt.

**D15b [VERBUNDEN] Checklisten-Einzug per Tastatur (v7.41).** Editor
öffnen, eine Checkliste mit zwei Punkten anlegen: „QA-Check A“, „QA-Check
B“. Cursor in „QA-Check B“ setzen, `Tab` drücken. Erwartet: „QA-Check B“
rückt unter „QA-Check A“ ein (Checklisten sind jetzt verschachtelbar,
siehe D17). `Umschalt+Tab` macht das rückgängig. Hebt ein `Umschalt+Tab`
einen Unterpunkt aus einer GEMISCHT verschachtelten Checkliste heraus
(Checkbox-Elternpunkt mit einfachen Aufzählungs-Kindern oder umgekehrt):
Erwartet seit v7.41.1 (DECISIONS #83) KEINE Leerzeilen-Normalisierung
mehr beim nächsten Öffnen+Speichern – das in DECISIONS #81/Finding C
dokumentierte Restrisiko wurde als Nebeneffekt der Blocker-2-Korrektur
vollständig behoben, der Roundtrip bleibt ab dem ERSTEN Zyklus stabil.

**D16 [VERBUNDEN] Einzug über eine Mehrfachauswahl (v7.41, Wortlaut nach
Code-Review präzisiert – siehe DECISIONS #81 „bewusst akzeptierte
Grenze“).** Editor öffnen, drei aufeinanderfolgende Stichpunkte anlegen:
„QA-Mehrfach eins“, „QA-Mehrfach zwei“, „QA-Mehrfach drei“ (normale
Aufzählung, kein Checklisten-Punkt). Mit der Maus NUR die ZWEITE und
DRITTE Zeile markieren (Auswahl beginnt in „QA-Mehrfach zwei“, endet in
„QA-Mehrfach drei“ – bewusst NICHT die ganze Liste, siehe unten) und
„Einzug vergrößern“ klicken. Erwartet: BEIDE markierten Punkte rücken
gemeinsam eine Ebene ein (nicht nur der, in dem der Cursor zuletzt
stand), „QA-Mehrfach eins“ bleibt unverändert auf der obersten Ebene.
Einmal „Rückgängig“ (Undo-Knopf oder Strg+Z) drücken. Erwartet: Beide
Punkte springen in EINEM Schritt wieder auf ihre ursprüngliche Ebene
zurück (ein einziger Undo-Schritt für die ganze Auswahl, nicht zwei
einzelne). Danach die GESAMTE Liste markieren (alle drei Punkte,
Auswahl beginnt bereits im ERSTEN Punkt) und „Einzug vergrößern“
anschauen: Erwartet, der Knopf ist ausgegraut/deaktiviert, ein Klick
(falls dennoch möglich) ändert NICHTS. **Das ist kein Bug**: Eine
komplette Liste (bzw. jede Auswahl, die beim ERSTEN Punkt einer Liste
beginnt) lässt sich strukturell nicht weiter einrücken, es gibt keinen
„Vorgänger“, unter den der erste Punkt sinken könnte – exakt dieselbe
Grenze wie beim einzelnen ersten Listenpunkt (siehe D15). Danach eine
Auswahl aufziehen, die von einem normalen Absatz bis IN den ERSTEN
Punkt einer direkt folgenden Aufzählung hineinreicht (z. B. ein
Fließtext-Absatz direkt über „QA-Mehrfach eins“, Auswahl endet in
dessen Zeile). „Einzug vergrößern“ klicken. Erwartet: NUR der Absatz
rückt ein, die Liste bleibt unverändert (der erste Listenpunkt kann
nicht einrücken, siehe oben – nur der Absatz-Teil der Auswahl ist
betroffen). Speichern, Editor erneut öffnen und direkt speichern: KEIN
Commit (No-op-Roundtrip).

**D17 [VERBUNDEN] Checklisten-Verschachtelung, Listentyp eines
verschachtelten Kindpunkts wechseln, Bild+Bildunterschrift einrücken,
Anzeige in der Dokument-Ansicht (v7.41, der konkrete Nutzer-Fall; v7.41.1
korrigiert zwei dabei gefundene Blocker, siehe DECISIONS #83).** Editor
öffnen, eine Checkliste mit EINEM Punkt anlegen, z. B. „QA-Checkliste
Eltern“. Direkt danach (Enter, dann Tab) einen Unterpunkt „QA-Checkliste
Kind eins“ eintippen. Erwartet: Der Unterpunkt lässt sich per `Tab` UNTER
den Checkbox-Punkt einrücken (vorher, ohne diesen Auftrag, war eine
Checkliste im Editor gar nicht verschachtelbar). Noch einen zweiten
Unterpunkt „QA-Checkliste Kind zwei“ auf derselben Ebene ergänzen.
Danach den Listentyp DES ZWEITEN Unterpunkts („Kind zwei“) ändern
(Aufzähl-Knopf statt Checkliste). Erwartet (🔴 Blocker 2, v7.41.1 behoben):
„QA-Checkliste Eltern“ bleibt eine ECHTE Checkbox, „QA-Checkliste Kind
eins“ bleibt eine verschachtelte CHECKBOX, NUR „QA-Checkliste Kind zwei“
wird zu einem verschachtelten, einfachen Aufzählungspunkt OHNE eigene
Checkbox – NICHT (wie vor dem Fix beobachtet) drei getrennte,
unverschachtelte Top-Level-Einträge. Speichern. Erwartet in der
Dokument-Ansicht: Beide Unterpunkte erscheinen SICHTBAR eingerückt UNTER
dem Checkbox-Elternpunkt (nicht bündig auf derselben Ebene). Editor OHNE
weitere Änderung erneut öffnen und direkt speichern: KEIN Commit
(No-op-Roundtrip – insbesondere darf aus den eingerückten Unterpunkten
KEINE zusätzliche Leerzeile zwischen Elternpunkt und Unterpunkten
entstehen und die Ansicht darf sich dadurch nicht ändern). Danach ein
Bild einfügen (Chat: ein Bild anhängen und per Op ins Dokument einfügen
lassen, oder ein bereits vorhandenes Bild im QA-Notizbuch verwenden) und
direkt darunter eine kursive Bildunterschrift eintippen. Beide Zeilen
(Bild + Bildunterschrift) MIT DER MAUS markieren – **wichtig für den
Nachweis von Blocker 1: Klick an das ENDE der Zeile VOR dem Bild** (also
z. B. ans Ende von „QA-Checkliste Kind zwei“, NICHT auf das Bild selbst),
dann mit gehaltener Umschalt-Taste ans Ende der Bildunterschrift klicken
– und „Einzug vergrößern“ klicken. Erwartet (🔴 Blocker 1, v7.41.1
behoben): Bild UND Bildunterschrift erscheinen NACH dem Speichern in der
Ansicht GEMEINSAM eingerückt (gleicher Versatz nach rechts) – NICHT (wie
vor dem Fix beobachtet) nur die Bildunterschrift, während das Bild bündig
bleibt. „QA-Checkliste Kind zwei“ selbst bleibt dabei unverändert auf
seiner bisherigen Ebene (keine zusätzliche, ungewollte Verschachtelung
als Nebeneffekt). Editor erneut öffnen: Bild und Bildunterschrift zeigen
weiterhin denselben Einzug (Roundtrip-stabil), erneutes Speichern ohne
Änderung löst KEINEN Commit aus. Das in DECISIONS #81/Finding C
dokumentierte Restrisiko (Leerzeilen-Normalisierung nach einem
`Umschalt+Tab` aus einer gemischten Checkliste heraus) ist seit v7.41.1
vollständig behoben (siehe D15b) – hier also KEIN Restrisiko mehr zu
erwarten.

GEWOLLTE Über-Dehnung der Markierung (v7.41.1, KEIN Fehler – nicht als
Finding melden): Markiert man NUR die Bildunterschrift und rückt ein,
wird das direkt darüberstehende Bild MIT eingerückt; markiert man NUR
die Zeile ÜBER dem Bild, wird das Bild darunter mit eingerückt. Das ist
unvermeidbar: Der Browser normalisiert eine Mausauswahl, die an einer
Blockgrenze neben einem Bild beginnt oder endet, auf die nächste
Textposition – „Bild + Unterschrift“ und „nur Unterschrift“ ergeben
danach exakt dieselbe Auswahl, sie sind technisch nicht unterscheidbar.
Die Auflösung ist bewusst zugunsten des Nutzer-Falls (Bild wird mit
eingerückt) gewählt, siehe DECISIONS #83.

**D17b [VERBUNDEN] Grenzfall der Listentyp-Umwandlung: ERSTEN Kindpunkt
umwandeln funktioniert jetzt (v7.41.2 – bis v7.41.1 ein bewusster No-op,
seit der Geister-Checkbox-Korrektur ersatzlos behoben, siehe DECISIONS
#83/#84).** Direkt im Anschluss an D17 (oder erneut mit einer frischen
Checkliste „QA-Checkliste Eltern2“ + zwei Checklisten-Unterpunkten
„Kind A“/„Kind B“): Diesmal den Listentyp des ERSTEN Unterpunkts
(„Kind A“ bzw. „QA-Checkliste Kind eins“) ändern (Aufzähl-Knopf), während
der ZWEITE Unterpunkt eine Checkliste bleibt. Erwartet: „Kind A“ wird zu
einem verschachtelten, einfachen Aufzählungspunkt OHNE eigene Checkbox,
„Kind B“ bleibt eine verschachtelte CHECKBOX, der Elternpunkt bleibt
unverändert eine ECHTE Checkbox. Speichern. Erwartet in der Dokument-
Ansicht: Die Struktur zeigt genau diese drei Zeilen, INSBESONDERE OHNE
eine zusätzliche, leere Checkbox irgendwo im Dokument (die „Geister-
Checkbox“, siehe D19 – genau das war die zugrunde liegende Lücke, gegen
die der frühere No-op absicherte). Editor OHNE weitere Änderung erneut
öffnen und direkt speichern: KEIN Commit (No-op-Roundtrip).

Dieselbe Umwandlung funktioniert jetzt AUCH ohne jede Verschachtelung,
überall dort, wo der umgewandelte Punkt VOR einem Punkt steht, der
Checkliste bleibt (bzw. umgekehrt) – konkret geprüfte Fälle (Toolbar-Klick
konvertiert jetzt jeweils sichtbar, KEIN No-op mehr): in `- Eins` /
`- Zwei` den ZWEITEN Punkt zur Checkliste machen; dasselbe bei drei
Punkten mit dem mittleren; dasselbe in einer nummerierten Liste (Ziel
Checkliste); und in `- [ ] A` / `- [ ] B` den ERSTEN Punkt zur Aufzählung
machen. Erwartet in JEDEM dieser Fälle: die Umwandlung greift sofort
sichtbar, das Dokument bleibt nach dem Speichern UND nach erneutem
Öffnen+Speichern ohne weitere Änderung stabil (kein Commit, keine
zusätzliche leere Checkbox). Sollte einer dieser Fälle stattdessen
sichtbar NICHTS tun oder beim erneuten Öffnen eine leere Checkbox zeigen,
ist DAS jetzt als Finding zu melden (umgekehrt zur v7.41.1-Doku dieses
Falls).

**D18 [VERBUNDEN] Bild direkt in den Editor einfügen (v7.41 Teil B,
Nutzerwunsch „Ich würde gerne Bilder direkt in den Editor kopieren
können. Das geht auch, aber ich kann es nicht speichern.“).** Editor
öffnen (Stift-Knopf). Neuer Toolbar-Knopf „Bild einfügen“ (Bild-Symbol,
zwischen Trennlinie und Formel-Knöpfen). Klicken öffnet einen
Dateiauswahl-Dialog; ein kleines Testbild auswählen (JPG/PNG, notfalls
per Screenshot-Tool selbst erzeugen). Erwartet: kurz „Bild wird
hochgeladen …“ (Spinner) unter dem Editor, „Speichern“ ist währenddessen
ausgegraut/deaktiviert. Nach Abschluss steht das Bild sichtbar an der
Cursor-Position im Editor. Speichern klicken. Erwartet: KEINE rote
Fehlermeldung („Bild ohne Referenz“ o. ä.), neue Version in der Historie.
Editor erneut öffnen (oder Seite neu laden): Das Bild ist weiterhin da
(dauerhaft im Daten-Repo abgelegt, keine tote Referenz). Falls die
Testumgebung das Einfügen eines Bildes aus der Zwischenablage per
Strg+V unterstützt (z. B. ein zuvor per Screenshot-Tool kopiertes Bild):
gleiches Bild zusätzlich per Strg+V einfügen – gleiches erwartetes
Ergebnis. Zwei Bilder auf einmal auswählen (Mehrfachauswahl im
Dateidialog): Erwartet, beide erscheinen nacheinander im Dokument.

**D18b [OFFEN] Bild einfügen ohne Verbindung.** Ohne verbundene
Zugangsdaten ein Notizbuch öffnen (der Editor lässt sich auch ohne
Verbindung öffnen) und über den neuen „Bild einfügen“-Knopf ein Bild
auswählen. Erwartet: klare Fehlermeldung („Nicht verbunden – ein
eingefügtes Bild kann nicht dauerhaft gespeichert werden.“), KEIN Bild
erscheint im Dokument, der restliche Text bleibt unverändert
bearbeitbar. „Speichern“ funktioniert für bereits vorhandenen Text
weiterhin normal (die abgelehnte Bild-Aktion blockiert nichts anderes).

**D18c [VERBUNDEN] Normales Einfügen (Text/Link) bleibt unverändert.**
Editor öffnen. Einen Fließtext OHNE URL aus einer anderen Quelle
kopieren und per Strg+V einfügen. Erwartet: Text erscheint unverändert,
keine Bild-bezogene Meldung. Danach einen Text mit einer http(s)-URL
(z. B. „Siehe https://example.com“) einfügen. Erwartet: unverändertes
Verhalten wie vor diesem Auftrag – die URL wird automatisch verlinkt
(siehe D14), keine Bild-bezogene Meldung erscheint.

**D18d [OFFEN] Von einer Webseite kopiertes Bild wird sauber
abgelehnt, begleitender Text bleibt aber erhalten (bewusste Grenze für
das Bild selbst, siehe DECISIONS – der Text-Verlust war ein Bug, siehe
Code-Review-Fix Finding 4).** Best effort, je nach Browser/Kopierquelle
ggf. nicht zuverlässig reproduzierbar (als ÜBERSPRUNGEN melden, falls
nicht nachstellbar): In einem Browser-Tab eine Webseite mit einem
Absatz suchen, der neben Fließtext auch ein eingebettetes Bild/Icon
enthält (z. B. ein Logo mitten im Text), diesen GESAMTEN Absatz per
Rich-Text-Auswahl (Text + Bild gemeinsam markieren, NICHT „Bild
kopieren“ per Rechtsklick) kopieren und im Editor einfügen. Erwartet:
klare Fehlermeldung, dass von einer Webseite kopierte Bilder nicht
direkt übernommen werden können; KEIN kaputter `https://…`-Bildlink
landet im gespeicherten Dokument; der TEXT des Absatzes (vor UND nach
der Bild-Stelle) erscheint aber trotzdem im Editor – ein Paste darf
NIE den kompletten Ausschnitt verwerfen, nur weil irgendwo ein nicht
übernehmbares Bild darin vorkommt. Speichern, Editor erneut öffnen:
Text bleibt erhalten, kein Bildlink im Dokument.

**D19 [VERBUNDEN] Geister-Checkbox: Stichpunktliste gefolgt von einer
Checkliste (v7.41.2, ECHTER Bug, ÄLTER als v7.41, jetzt behoben – siehe
DECISIONS #84).** Editor öffnen, eine GEWÖHNLICHE Stichpunktliste mit
zwei Punkten anlegen („QA-Geister eins“, „QA-Geister zwei“), direkt
darunter (OHNE Leerzeile) eine Checkliste mit zwei Punkten anlegen
(„QA-Geister Aufgabe A“, „QA-Geister Aufgabe B“). Speichern. Erwartet in
der Dokument-Ansicht: GENAU die vier eingegebenen Zeilen – KEINE
zusätzliche, leere Checkbox VOR der Stichpunktliste (das war der Bug:
eine sichtbare leere Checkbox ohne jeden Text). Editor erneut öffnen:
ebenfalls keine leere Checkbox sichtbar, direkt wieder schließen löst
keinen Commit aus (No-op-Roundtrip). Jetzt eine Bearbeitung an GANZ
ANDERER Stelle im Dokument vornehmen (z. B. eine Überschrift umbenennen
oder in einem anderen Abschnitt einen Satz ergänzen – NICHT die beiden
Listen selbst anfassen) und speichern. Erwartet: weiterhin keine leere
Checkbox, „QA-Geister eins/zwei“ und „QA-Geister Aufgabe A/B“ unverändert.
Diesen Zyklus (Editor öffnen, Änderung an anderer Stelle, speichern) noch
DREI weitere Male wiederholen (insgesamt vier Zyklen). Erwartet: Nach
JEDEM der vier Zyklen ist die Stichpunkt-/Checklisten-Struktur
unverändert und zu KEINEM Zeitpunkt erscheint eine leere Checkbox (der
frühere Bug hätte hier nach dem 1./2./3./4. Zyklus ein/zwei/drei/vier
leere Kästchen erzeugt, die sich zusätzlich bei jedem weiteren Speichern
mitcommittet hätten). Falls die Testumgebung ein Notizbuch mit einem
Marker-Wechsel unterstützt: probeweise die Stichpunktliste mit `*` statt
`-` beginnen lassen (z. B. über die Markdown-Quelle, falls zugänglich) –
auch hier darf über mehrere Speicherzyklen hinweg keine leere Checkbox
entstehen.

**D19-Nachtrag [VERBUNDEN] Bewusst LEER angelegte Checkbox bleibt an JEDER
Position dauerhaft eine Checkbox (v7.45, ECHTER Bug, jetzt behoben – siehe
DECISIONS #91).** Anderer Bug als oben (dort: eine leere Checkbox ENTSTAND
ungewollt VOR einer Liste; hier: eine ABSICHTLICH leer gelassene Checkbox
degradierte beim erneuten Laden zu bedeutungslosem Literaltext). Editor
öffnen, eine Checkliste mit mehreren Text-Punkten anlegen
(„QA-Leer eins“, „QA-Leer zwei“, „QA-Leer drei“), dazwischen UND danach
gezielt drei bewusst leere Punkte einfügen (Enter drücken, aber NICHTS
eintippen):
- einen LEEREN Punkt MITTEN in der Liste (z. B. zwischen „QA-Leer eins“
  und „QA-Leer zwei“),
- einen LEEREN Punkt als VERSCHACHTELTEN Unterpunkt (Tab drücken, um ihn
  einzurücken, z. B. unter „QA-Leer zwei“),
- einen LEEREN Punkt als LETZTEN Punkt der gesamten Liste/des Dokuments
  (nichts folgt mehr danach).

Speichern, Seite neu laden. Erwartet in der Dokument-Ansicht: ALLE DREI
leeren Punkte erscheinen weiterhin als echte, leere Checkboxen – NICHT als
normaler Aufzählungspunkt mit dem sichtbaren Text „[ ]“ (das war das
gemeldete Symptom, besonders auffällig beim LETZTEN Punkt). Editor erneut
öffnen (OHNE jede Änderung): alle drei leeren Punkte erscheinen weiterhin
als Checkboxen im Editor selbst (nicht als literaler Text „[ ]“ in einem
normalen Aufzählungspunkt) – schließen löst keinen Commit aus
(No-op-Roundtrip). Jetzt eine Bearbeitung an GANZ ANDERER Stelle im
Dokument vornehmen (z. B. „QA-Leer eins“ in „QA-Leer eins geändert“
umbenennen) und speichern. Erwartet: alle drei leeren Checkboxen bleiben
weiterhin Checkboxen. Diesen Zyklus (Editor öffnen, Änderung an anderer
Stelle, speichern) noch ZWEI weitere Male wiederholen (insgesamt drei
Zyklen) – nach JEDEM Zyklus müssen alle drei leeren Punkte weiterhin
Checkboxen sein (der frühere Bug hätte hier bereits nach dem ERSTEN
erneuten Öffnen alle drei in Literaltext verwandelt, und ab dem nächsten
Speichern wäre das dauerhaft im Daten-Repo persistiert gewesen). Zusätzlich
eine bereits ERLEDIGTE, aber leere Checkbox anlegen (Häkchen setzen, ohne
je Text einzutippen) und denselben Zyklus einmal durchlaufen: bleibt
ebenfalls dauerhaft angehakt UND leer, statt zu einem angehakten Symbol
als Literaltext zu werden.

**D19-Nachtrag 2 [VERBUNDEN] Ein leerer ERSTER Punkt einer Checkliste
bleibt ebenfalls erhalten (v7.45.1, Review-Nachbesserung zu D19-Nachtrag –
siehe DECISIONS #92).** Editor öffnen, per Toolbar-Knopf „Checkliste“ eine
neue Checkliste beginnen. Den ALLERERSTEN Punkt bewusst LEER lassen –
**aber nicht per Enter auf dem leeren Punkt** (E2E-Befund 2026-08-08:
`Enter` auf einem leeren Listenpunkt hebt ihn aus der Liste heraus, es
bleibt ein normaler Absatz und die Checkliste verschwindet ganz. Das ist
dasselbe gewollte Word-Verhalten wie in D15c, KEIN Fehler – auf diesem
Weg entsteht der Testzustand aber nie). Stattdessen: ersten Punkt mit
irgendeinem Text füllen, Enter, zweiten Punkt „QA-LeerErst zwei“ tippen,
dann in den ersten Punkt zurückklicken und dessen Text löschen. Speichern,
Seite neu laden. Erwartet:
Der erste Punkt bleibt eine leere Checkbox (nicht verschwunden, nicht
Literaltext). Editor erneut öffnen und OHNE Änderung schließen: kein
Commit (No-op-Roundtrip). Wiederholen für:
- den leeren ersten Punkt als EINZIGEN Punkt eines ganzen Abschnitts
  (Checkliste anlegen, sofort wieder verlassen, ohne einen zweiten Punkt
  anzulegen) – bleibt nach Speichern/Neuladen weiterhin eine leere
  Checkbox, verschwindet NICHT (auch nicht nach mehrfachem erneuten Öffnen
  ohne Änderung),
- einen leeren ersten Punkt einer VERSCHACHTELTEN Unterliste (Checkbox-
  Elternpunkt mit Text, darunter per Tab eingerückt ein neuer, leer
  gelassener erster Unterpunkt, danach ein zweiter, ausgefüllter
  Unterpunkt) – bleibt ebenfalls über mehrere Speicherzyklen hinweg
  erhalten.

GEWOLLTE Nebenwirkung (v7.41.2, KEIN Fehler – nicht als Finding melden):
Steht in einer Liste, die (an anderer Stelle) eine Checkliste enthält,
eine bewusste Leerzeile zwischen zwei NICHT-Checklisten-Punkten (z. B.
„QA-Geister eins“ / Leerzeile / „QA-Geister zwei“, danach erst die
Checkliste), verschwindet diese Leerzeile beim ERSTEN Speichern und die
beiden Punkte rücken sichtbar zusammen (DocView rendert eine lose Liste
als getrennte `<ul>`-Blöcke mit sichtbarem Abstand – der Nutzer sieht den
Wegfall also tatsächlich). Das ist der bewusst in Kauf genommene Kompromiss
der zugrunde liegenden Korrektur (siehe DECISIONS #84, „geerbte
Lockerheit“) und kein Bug. Eine reine Stichpunktliste OHNE jede Checkliste
im selben Dokument ist davon NICHT betroffen – dort bleibt eine bewusste
Leerzeile zwischen zwei Punkten unverändert erhalten.

**D20 [VERBUNDEN] Toolbar-Knopf klicken und SOFORT weitertippen landet an
der richtigen Stelle (v7.41.3, ECHTER Bug, Bestandsverhalten seit dem
Editor-Grundgerüst v4.1, jetzt behoben – siehe DECISIONS #85).** Für
JEDEN der folgenden Fälle gilt: Knopf anklicken OHNE vorher zurück in den
Editor-Text zu klicken, dann OHNE Pause weitertippen.
- **Liste/Checkliste (exaktes Tester-Repro):** Stichpunktliste anlegen
  („QA-Fokus eins“, Enter, „QA-Fokus zwei“), Enter → neuer leerer dritter
  Stichpunkt. Toolbar-Knopf „Checkliste“ anklicken, sofort
  „QA-Fokus Aufgabe A“ tippen, Enter, „QA-Fokus Aufgabe B“ tippen.
  Erwartet: „QA-Fokus eins“/„QA-Fokus zwei“ bleiben als Stichpunkte
  unverändert stehen, „QA-Fokus Aufgabe A“ und „QA-Fokus Aufgabe B“
  erscheinen darunter als ZWEI neue, LEERE Checklisten-Einträge (nicht an
  „QA-Fokus zwei“ angehängt, keine zusätzliche falsche Aufzählungszeile).
- **Formatierung:** Cursor ans Ende eines Absatzes setzen, „Fett“-Knopf
  anklicken, sofort weitertippen. Erwartet: Der neu getippte Text
  erscheint FETT direkt an der Cursorposition (nicht irgendwo anders im
  Dokument).
- **Überschrift:** Cursor in einen leeren Absatz am Dokumentende setzen,
  „Kapitel (#)“-Knopf anklicken, sofort einen Kapiteltitel tippen.
  Erwartet: Der getippte Text erscheint als NEUES Kapitel genau an dieser
  Stelle.
- **Einzug:** Einen zweiten, bereits eingerückten Listenpunkt anlegen,
  Cursor am Ende dieses Punkts belassen, „Einzug verkleinern“ anklicken,
  sofort weitertippen. Erwartet: Der getippte Text hängt an GENAU diesem
  (jetzt weniger eingerückten) Punkt, nicht an einem anderen.
- **Tabelle über das Größen-Raster:** Cursor in einen leeren Absatz am
  Dokumentende setzen, „Tabelle einfügen“ anklicken, im aufklappenden
  Raster eine 2×2-Tabelle wählen, sofort „QA-Fokus Zelle“ tippen.
  Erwartet: Der Text landet in der ERSTEN Zelle der neuen Tabelle – nicht
  in dem Absatz darüber und nicht an einer anderen Stelle im Dokument.
  (Dieser Weg lief über den Öffner-Knopf UND das Raster; beide waren
  zunächst als ungefährlich eingestuft und wurden erst im Review als
  betroffen erkannt – deshalb hier ausdrücklich mitgeprüft.)
- **Listentyp-Umwandlung eines Folgeblocks, wenn im Dokument WEITER UNTEN
  noch etwas steht (v7.49, 🟡 E2E-Finding, DECISIONS #101 – eigener Fall,
  UNABHÄNGIG vom Repro oben: dort steht die Liste am Dokumentende, hier
  ausdrücklich NICHT).** Voraussetzung: Im Dokument steht (irgendwo weiter
  unten, z. B. eine bereits vorhandene Tabelle/Überschrift/ein Absatz aus
  einem früheren Testfall) noch mindestens ein weiterer Block. Direkt
  DAVOR eine Stichpunktliste anlegen: „QA-Geister eins“, Enter,
  „QA-Geister zwei“, Enter → neuer leerer dritter Stichpunkt. Toolbar-Knopf
  „Checkliste“ anklicken, sofort weitertippen. Erwartet: Der Text erscheint
  im neu entstandenen, LEEREN Checklisten-Eintrag – NICHT im weiter unten
  stehenden Block (z. B. nicht in der Kopfzelle einer Tabelle). Dasselbe
  gilt spiegelbildlich für „Stichpunktliste“/„Nummerierte Liste“ als
  Zielknopf sowie für einen bereits TEXTHALTIGEN (nicht nur leeren)
  Zielpunkt, sofern danach noch etwas im Dokument folgt.

Speichern, Editor erneut öffnen: alle oben genannten Ergänzungen
erscheinen unverändert an der erwarteten Stelle.

**D21 [VERBUNDEN] Einzug ist SOFORT im Editor sichtbar – Absatz, Bild,
Formel (v7.42, Nutzer-Befund „Einzug vergrößern hat keine sichtbare
Auswirkung im Editor, nur in der Anzeige nach dem Speichern“, DECISIONS
#86 Teil A).** Editor öffnen, einen Absatz „QA-Sichtbar Absatz“ anlegen,
Cursor hineinsetzen, „Einzug vergrößern“ zweimal klicken. Erwartet: Der
Absatz rückt BEREITS IM EDITOR (nicht erst nach dem Speichern) bei jedem
Klick sichtbar nach rechts. „Einzug verkleinern“ einmal klicken: Erwartet,
der Absatz rückt sofort wieder ein Stück zurück. Direkt darunter ein Bild
einfügen (Bild-Knopf), Cursor hineinsetzen, „Einzug vergrößern“ klicken:
Erwartet, das Bild rückt SOFORT sichtbar mit ein (nicht erst nach dem
Speichern) – das ist der eigentliche Kern dieses Fixes, vorher passierte
beim Bild optisch GAR NICHTS im Editor. Eine Formel einfügen (Sigma-Knopf,
abgesetzt), Cursor hineinsetzen, „Einzug vergrößern“ klicken: Erwartet,
die Formel rückt ebenfalls SOFORT sichtbar ein (vorher ebenfalls keine
Reaktion im Editor). Speichern, Editor erneut öffnen: alle drei zeigen
exakt denselben Versatz wie unmittelbar vor dem Speichern (kein
sichtbarer Sprung). Zusätzlich (Finding B3, DECISIONS #86 – rein
informativ, NICHT als Fehler melden): Verschachtelte Aufzählungen wirken
seit diesem Fix minimal (ca. 4 px pro Ebene) weiter eingerückt als vorher
– bewusste, leicht rückgängig zu machende Angleichung an den Einzug der
Dokument-Ansicht. Nur melden, falls der Abstand zwischen Aufzählungszeichen
und Text dadurch unangenehm groß wirkt.

**D22 [VERBUNDEN] Formel als Fortsetzung unter einem Listenpunkt bekommt
keinen doppelten Einzug mehr (v7.42, ECHTER Bug, DECISIONS #86 Finding B4;
Reproduktionsschritte in v7.49 präzisiert, DECISIONS #102 – der zuvor hier
verlangte „Enter“ erzeugt technisch einen ANDEREN Fall, siehe Klarstellung
unten).** Editor öffnen, Stichpunkt „QA-Formel-Liste“ anlegen, Cursor am
ENDE dieses Textes belassen (bewusst KEIN Enter – ein Enter würde einen
neuen, EIGENEN Listenpunkt anlegen, siehe Klarstellung unten), direkt
danach eine abgesetzte Formel einfügen (Sigma-Knopf, z. B. `x^2`) OHNE
weitere manuelle Einrückung. Erwartet: Die Formel erscheint auf GLEICHER
Einzugstiefe wie der Text von „QA-Formel-Liste“ (kein zusätzlicher Versatz
nach rechts, obwohl sie technisch als Fortsetzung UNTER dem Listenpunkt
steht). Cursor in die Formel setzen: „Einzug verkleinern“ ist AKTIV (die
Formel verhält sich wie der gesamte Listenpunkt, analog zu einem Absatz an
derselben Stelle), „Einzug vergrößern“ ist AUSGEGRAUT (die Formel ist
strukturell Teil des EINEN, bereits vorhandenen Listenpunkts – es gibt
keinen Vorgänger, unter den sie zusätzlich sinken könnte). Speichern,
Editor erneut öffnen und OHNE weitere Änderung erneut speichern: KEIN
Commit (No-op-Roundtrip).

**Klarstellung (v7.49, E2E-Befund am Code nachgeprüft, KEIN Bug – dieselbe
Regel wie D15/D16/D23):** Drückt man VOR dem Formel-Knopf zusätzlich
Enter (wie in einer früheren Fassung dieses Testfalls beschrieben), landet
die Formel NICHT als Fortsetzung von „QA-Formel-Liste“ selbst, sondern als
Fortsetzung eines NEUEN, EIGENEN (zweiten) Listenpunkts direkt danach. Für
diesen zweiten Punkt gilt dieselbe Regel wie für jeden NICHT-ersten
Listenpunkt einer Liste (siehe D15/D16/D23): Da ein Vorgänger existiert,
unter den er strukturell sinken könnte, bleibt „Einzug vergrößern“ hier
AKTIV (nicht ausgegraut) – das ist KORREKT und kein Widerspruch zum Fall
oben, nur eine andere Ausgangslage (Formel als eigener Listenpunkt statt
als Fortsetzung des vorherigen). Bitte NICHT als Finding melden.

**D23 [VERBUNDEN] Einzug unter einem Listenpunkt bleibt über Speichern+
Neuladen KONSTANT (v7.44, Nutzer-Befund „verhält sich komisch, wenn ich
das in einem Block mache, der eine Checkbox oder Aufzählung hat“,
DECISIONS #90 – löst die vormalige Finding-B1-Dokumentation aus #86 ab).**
Editor öffnen, Stichpunkt „QA-Einzug-Punkt“ anlegen. Direkt danach einen
normalen, NICHT eingerückten Absatz „QA-Einzug-Fortsetzung“ anlegen
(z. B. Enter, dann Umschalt+Tab, um aus der Liste herauszuspringen).
Cursor in diesen Absatz setzen, „Einzug vergrößern“ klicken. Erwartet:
Der Absatz rückt sichtbar unter „QA-Einzug-Punkt“ ein (er wird beim
ERSTEN Klick strukturell Teil des Listenpunkts – kein bloßes optisches
Einrücken). **Berichtigt (v7.47, E2E-Befund gegen v7.45.1 – das
ursprünglich dokumentierte „graut SOFORT nach dem ersten Klick aus“ war
zu eng gefasst, das eigentliche Verhalten ist gewollt):** Ob „Einzug
vergrößern“ danach schon ausgegraut ist, hängt davon ab, ob VOR
„QA-Einzug-Punkt“ bereits (mindestens) ein weiterer Stichpunkt in
DERSELBEN Liste steht – im länger genutzten QA-Test-Notizbuch nach den
vorangehenden Testfällen der Normalfall. Ist das so, bleibt der Knopf
nach dem ersten Klick noch AKTIV: Ein zweiter Klick lässt „QA-Einzug-
Punkt“ samt seiner Fortsetzung eine Ebene TIEFER unter den vorherigen
Stichpunkt sinken (sichtbar an einer weiteren, spürbar größeren
Einrückung – strukturelle Listenverschachtelung kennt bewusst keine feste
Tiefenbegrenzung, siehe D15). Am Code nachgeprüft: Bei GENAU
einem vorangehenden Stichpunkt graut der Knopf GENAU nach diesem zweiten
Klick aus; steht „QA-Einzug-Punkt“ dagegen als ERSTER/EINZIGER Stichpunkt
seiner Liste da, graut er schon nach dem ersten Klick aus. Beide Fälle
sind korrekt – **so oft „Einzug vergrößern“ klicken, bis der Knopf
tatsächlich ausgraut**, und sich die Klickzahl (dafür „Einzug
verkleinern“ gleich oft) für den folgenden Reload-Vergleich merken.
Speichern, Editor erneut öffnen: Erwartet, GENAU derselbe Knopf-Zustand
(„Einzug vergrößern“ ausgegraut, „Einzug verkleinern“ aktiv) UND dieselbe
Optik – KEIN Wechsel zwischen den beiden Sitzungen. Jetzt „Einzug
verkleinern“ genau so oft klicken, wie zuvor „Einzug vergrößern“ nötig
war: Erwartet, jeder Klick macht GENAU eine Verschachtelungsebene
rückgängig (bei mehr als einem vorherigen Vergrößern-Klick sinkt „QA-
Einzug-Punkt“ zwischenzeitlich wieder eine Ebene nach oben, bleibt dabei
aber durchgehend ein Stichpunkt mit sichtbarem Aufzählungszeichen); erst
der LETZTE Klick löst „QA-Einzug-Fortsetzung“ tatsächlich aus dem
Listenpunkt heraus (erscheint danach als eigenständiger Absatz direkt
nach der Liste). Am Ende in jedem Fall: „QA-Einzug-Punkt“ bleibt
UNVERÄNDERT ein Stichpunkt an seiner ursprünglichen Stelle in der Liste
(NICHT der komplette Listenpunkt wird mit angehoben).
Zusätzlich: Ein Bild direkt unter „QA-Einzug-Punkt“ einfügen, gefolgt von
einer kursiven Bildunterschrift, BEIDE zusammen markieren (Mausauswahl
vom Bild bis ans Ende der Unterschrift) und EINMAL „Einzug vergrößern“
klicken – erwartet, BEIDE (Bild UND Unterschrift) rücken gemeinsam unter
den Listenpunkt (der ursprüngliche gemeldete Fall). **Nicht als Fehler
melden:** Eine NUMMERIERTE Liste (`1.`) verhält sich hier bewusst ANDERS
(unverändert wie zuvor, keine Sonderbehandlung) – ein direkt danach per
Knopf eingerückter Absatz bleibt dort ein eigener, unverschmolzener
Absatz, Knopf-Zustand und Optik ändern sich dort auch nach dem Neuladen
nicht. **Ebenfalls nicht als Fehler melden:** Hatte die Liste VOR dem
Einrücken MEHR ALS EINEN Punkt, stehen ihre Punkte nach dem nächsten
Laden mit einer Leerzeile dazwischen (die Liste wird „lose“). Das ist die
bekannte Loose/Tight-Normalisierung von markdown-it/prosemirror-markdown,
passiert EINMALIG, geht mit keinerlei Inhaltsverlust einher und ist ab
dem zweiten Zyklus stabil.

**D24 [OFFEN] Toolbar mobil einzeilig und wischbar (v7.56).** Fenster per
resize_window auf mobile (375×812) stellen, Notizbuch öffnen (im
Konservativ-Modus ein „QA-Test“-Notizbuch, sonst ein beliebiges), Editor
per Stift öffnen. Erwartet: Die Formatierungs-Toolbar ist EINE Zeile
(Höhe des Strip-Containers per `getBoundingClientRect()` < 48 px;
`scrollWidth` > `clientWidth`), KEIN vertikaler Überlauf am Strip (per
javascript_tool prüfen: `scrollHeight === clientHeight` – ein reiner
Sichtbarkeits-Check auf einen Scrollbalken wäre hier NICHT aussagekräftig,
der Strip blendet jeden Scrollbalken per CSS aus, unabhängig davon, ob
vertikal übergelaufen wird oder nicht). Horizontales Scrollen
(`scrollLeft` ans Ende setzen) zeigt Rückgängig/
Wiederholen; solange das Ende noch nicht erreicht ist, erscheint rechts
eine schmale Verlaufs-Blende. Schriftfarbe-Knopf antippen: Farbkästchen-
Popover VOLLSTÄNDIG sichtbar (Bounding-Rect innerhalb des Viewports,
nicht abgeschnitten, unterhalb der Toolbar). Link-Knopf: Formular
sichtbar, Eingabefeld fokussierbar. Tabellen-Knopf: Raster sichtbar.
Popover schließt bei Klick in den Editor-Text. Danach per resize_window
auf desktop zurückstellen: Erwartet, die Toolbar bricht wieder mehrzeilig
um (`flex-wrap`), Popover erscheinen wie bisher direkt unter dem Knopf.
Fenster am Ende zurücksetzen (Preset desktop). Im verdeckten QA-Chrome wirkt
resize_window nicht (siehe „Hinweise QA-Chrome“ (b) oben): Die Mobil-Proben
laufen dann in einem 356-px-iframe, „zurückstellen“ heißt dort den iframe
entfernen, und die Desktop-Gegenprobe läuft im Top-Level-Dokument.

## E. Schnellnotizen

**E1 [OFFEN] Post-it-Lebenszyklus.** „Schnellnotiz“-Knopf (Desktop:
Leiste rechts; mobil: im Drawer). Erwartet: gelbes Post-it erscheint,
Text eintippbar, verschieb-/größenveränderbar; X verwirft; OK übernimmt
den Text als „Neue Schnellnotiz:“ + Zeilenumbruch + Text ins Eingabefeld
(so spezifiziert) und löscht das Post-it (nicht automatisch gesendet).

**E2 [VERBUNDEN] Sync, Positivpfad (präzisiert v7.57.1, DECISIONS #119 –
Live-Befund E2 war ein echter Datenverlust-Pfad, seit v7.57.1 durch einen
3-Wege-Merge behoben).** Schnellnotiz anlegen, „QA-Sync-Test“ eintippen.
Kommen echte Tastatureingaben im Post-it-`<textarea>` nicht an (bekanntes
Automationsproblem, siehe DECISIONS #119): Text über den nativen
Prototyp-Setter + `input`-Event setzen –
`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ta,'QA-Sync-Test'); ta.dispatchEvent(new Event('input',{bubbles:true}))`
(Selektor `textarea[placeholder="Kurz notieren …"]`) – das im Bericht
vermerken. NIEMALS `ta.value = …` allein verwenden (erreicht React nicht)
und NIEMALS localStorage direkt beschreiben. VOR dem Reload abwarten, bis
der Punkt neben der Version grün ist (`span[title="Gespeichert (im
Daten-Repo)"]`, höchstens 10 s; länger oder gar nicht grün ⇒ eigenes
Finding „Speichern hängt“; Ausnahme verdecktes QA-Chrome: gemessene Dauer
vermerken, Einstufung durch den Orchestrator, siehe „Hinweise QA-Chrome“
(d) oben). Erst dann neu laden. Erwartet: Post-it samt
Text wieder da. Zur Kontrolle vor/nach dem Reload die ID aus
`localStorage["notizbuch:quicknotes"]` (Feld `notes`) notieren und den
Zeitstempel dekodieren (`new Date(parseInt(id.slice(0,-5),36)).toISOString()`);
erscheint eine ANDERE ID, im Bericht angeben, ob sie ÄLTER ist als die
erwartete (Hinweis auf ein aus dem Repo wiederbelebtes altes Post-it) oder
JÜNGER als der Reload (per Klick neu angelegt). Danach löschen und
ERNEUT abwarten, bis der Punkt grün ist, bevor die Seite verlassen wird
(sonst ersteht das gelöschte Post-it beim nächsten Lauf wieder auf).

**E2b/E2c/E2d/E2e [VERBUNDEN] Sync, Regressionsfälle zum v7.57-Datenverlust
(neu, DECISIONS #119).** Eingabemethode/Selektor wie bei E2.
- **E2b:** Text setzen und SOFORT (< 1 s) neu laden, während der Punkt noch
  amber ist. Erwartet: Text bleibt (vorher: leeres Post-it mit ggf. anderer
  ID – genau der Live-Befund). Innerhalb einiger Sekunden wird der Punkt
  grün (Nachsynchronisation; im verdeckten QA-Chrome dauert das länger,
  Dauer vermerken, Einstufung durch den Orchestrator, siehe „Hinweise
  QA-Chrome“ (d) oben); ein zweiter Reload zeigt den Text weiterhin.
- **E2c:** Post-it löschen und SOFORT neu laden. Erwartet: bleibt gelöscht
  (vorher konnte ein gerade gelöschtes Post-it wieder auftauchen).
- **E2d (Offline):** DevTools-Netzwerk auf „Offline“, Text ändern, rotes
  Fehler-Banner abwarten, Netz wieder „Online“. Bekanntes, UNVERÄNDERTES
  Restrisiko (DECISIONS #119): es gibt KEINEN automatischen Retry – das ist
  KEIN neues Finding, sondern dokumentiertes Verhalten. Danach einmal
  selbst erneut speichern (z. B. Leerzeichen tippen+löschen) und auf den
  grünen Punkt warten, dann Reload: Text muss da sein.
- **E2e (nur QA-Modus, zwei Tabs/Geräte mit demselben verbundenen Repo):**
  In Tab/Gerät B ein eigenes Post-it anlegen, kurz danach in A ein
  ANDERES Post-it ändern und A synchronisieren lassen (grüner Punkt).
  Erwartet: NACH dem nächsten Sync BEIDER Seiten existieren beide Post-its
  (vorher konnte der Konflikt-Schreibpfad das Post-it des anderen Geräts
  ersatzlos überschreiben).

**E2f [NUTZER] Reconnect auf ein ANDERES Daten-Repo mischt keine Post-its
(DECISIONS #120/#121, Regression-Fix).** Nur ausführbar, wenn der NUTZER
SELBST vorher ZWEI Repos mit Endung „-qa“ und einem PAT für BEIDE
eingerichtet und das Browser-Pane entsprechend verbunden hat – der Tester
trägt dabei NIEMALS einen Token/PAT ein (nur owner/repo im Dialog
umstellen) und verbindet NIE auf ein Repo ohne „-qa“-Endung (Risiko:
Produktiv-Repo). Ohne diese Vorbedingung: als ÜBERSPRUNGEN melden – die
Fehlerklasse ist bereits durch die jsdom-Tests „R4“/„F1“/„F2“ in
tests/quickNotesSync.test.jsx abgedeckt (auch für ein Ziel-Repo OHNE
state.json bzw. ohne „quicknotes“-Feld, seit #121). Falls ausführbar: Ein
Post-it mit unverwechselbarem Text anlegen und mindestens 3 s abwarten
(grüner Punkt). Im Einstellungs-Dialog auf das ZWEITE „-qa“-Repo
umverbinden. Erwartet: Nach dem Verbinden zeigt die Post-it-Fläche
AUSSCHLIESSLICH die Post-its des NEUEN Repos – der eben angelegte Text aus
dem ALTEN Repo taucht NICHT auf und wird auch NICHT ins neue Repo
zurückgeschrieben (kurz `data/state.json` des neuen Repos prüfen). Danach
zurück auf das ursprüngliche Repo verbinden, sicherstellen, dass dessen
Post-it dort unverändert weiter existiert.

**E3 [OFFEN] Tab-Einzug im Post-it (v7.56).** Post-it anlegen, „QA-Tab
eins“ tippen, Enter, Tab, „QA-Tab zwei“ tippen. Erwartet: die zweite Zeile
beginnt mit einem Tabulator – per JavaScript prüfen, dass der Wert des
`<textarea>` den Teilstring „\n\tQA-Tab zwei“ enthält (Wert exakt
„QA-Tab eins\n\tQA-Tab zwei“; Tab per computer-tool-Taste „Tab“ senden,
Wert per javascript_tool auslesen); der Fokus bleibt dabei im
`<textarea>` (`document.activeElement` zeigt weiter auf das Feld, Tab hat
es NICHT verlassen – bewusst so, siehe DECISIONS #114). Danach Escape
drücken: `document.activeElement` zeigt NICHT mehr auf das `<textarea>`
(Ausweg aus der Tab-Fokusfalle, siehe DECISIONS #114), Wert unverändert;
per javascript_tool zurück ins Feld und ans TEXTENDE
(`ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length)` –
der Cursor steht damit in Zeile 2; Umschalt+Tab wirkt bei leerer Auswahl
NUR auf die Cursor-Zeile, in Zeile 1 gäbe es nichts zu entfernen), um
fortzufahren. Umschalt+Tab (Taste „shift+Tab“) entfernt den Tabulator
wieder (Wert jetzt exakt
„QA-Tab eins\nQA-Tab zwei“, KEINE Zeile mehr mit Tabulator). Danach beide
Zeilen markieren und Tab drücken: beide Zeilen werden eingerückt (Wert
jetzt exakt „\tQA-Tab eins\n\tQA-Tab zwei“). **Chat-Eingabefeld
vorher leeren** (sonst steht der Notizblock nach zwei Zeilenumbrüchen
hinter dem Bestand), dann OK klicken. Erwartet: Das Chat-Eingabefeld
enthält exakt „Neue Schnellnotiz:“ + Zeilenumbruch + Tabulator +
„QA-Tab eins“ + Zeilenumbruch + Tabulator + „QA-Tab zwei“ (per
javascript_tool prüfen, dass der Wert des Eingabefelds auf
„\n\tQA-Tab eins\n\tQA-Tab zwei“ endet). Der führende Tabulator der
ERSTEN Zeile bleibt jetzt ERHALTEN (Regression-Fix ggü. früheren
v7.56-Ständen): `submitQuickNote` (App.jsx) nutzt `trimNoteBlock` statt
`text.trim()` – das entfernt nur führende Leerzeilen und Whitespace am
Ende des Blocks, nicht den Einzug der ersten inhaltstragenden Zeile
(siehe DECISIONS #114).

**E4 [OFFEN] AutoKorrektur im Post-it (v7.58, DECISIONS #134).** Post-it
anlegen, das `<textarea>` fokussieren (Klick hinein). ⚠️ Eingabemethode: Die
Zeichen EINZELN als echte Tastenanschläge senden – je Zeichen eine eigene
computer-Aktion „key“ (Zeichen bzw. Tastenname, z. B. `-`, `>`), NICHT die
Aktion „type“ des Claude-Browser-Panes (sie fügt den ganzen String als EIN
`insertText`-Ereignis ein und ersetzt per Design NICHTS; in der Chrome-
Erweiterung „Claude in Chrome“ sendet „type“ dagegen PRO ZEICHEN echte
Tastenereignisse und ersetzt daher wie echtes Tippen, siehe Gegenprobe unten)
und NICHT den E2-Weg (nativer Setter + `new Event('input')`; ein Event ohne
`inputType` ersetzt ebenfalls bewusst nichts) – beides ist KEIN Finding. Erwartungen jeweils per javascript_tool am
Wert von `textarea[placeholder="Kurz notieren …"]` (`.value`,
`.selectionStart`, `.selectionEnd`) prüfen; jede Probe in einer NEUEN, leeren
Zeile beginnen (Enter, Zeilenanfang), damit Text davor keinen Trigger
verlängert:
- „a“, „b“, „-“, „>“ senden -> Wert endet auf „ab→“, `selectionStart` = 3
  (bei leerem Feld, sonst relativ dazu).
- Direkt danach Backspace -> Wert „ab->“ (Rücknahme der Ersetzung wie in
  Word), Cursor 4; ein ZWEITES Backspace -> „ab-“ (löscht normal, ersetzt
  nichts erneut).
- „<“, „=“, Leertaste -> „≤ “ (Symbol plus Leerzeichen; „<=“ feuert per
  Design erst mit dem Folgezeichen, siehe D12).
- „a -- b“ (Zeichen einzeln, mit Leerzeichen) -> „a – b“.
- „-“, „-“, „>“ -> „⟶“ (NICHT „–>“ oder „– >“; Ketten-Konflikt-Test wie D12).
- „(c)“ -> „©“.
- Nach einer Ersetzung („x“, „-“, „>“ -> „x→“) Strg+Z senden -> Rohtext
  „x->“ und die Selektion ist KOLLABIERT (`selectionStart ===
  selectionEnd`; kein markiertes „->“, das der nächste Tastendruck
  überschriebe); danach Strg+Y -> wieder „x→“. Weicht Chromium hier ab
  (z. B. Strg+Z wirkungslos oder lässt „->“ markiert), ist das ein Finding
  (Undo-Verlauf), denn diese Erwartung ist in jsdom NICHT belegbar.
- Enter als Abschlusszeichen samt Undo/Redo (Chromium-Messung, DECISIONS
  #134, Entscheidung 5): in einer NEUEN Zeile „a“, Leertaste, „-“, „-“,
  Enter senden -> Wert dieser Zeile „a –“ plus Zeilenumbruch, Cursor in
  der neuen Zeile dahinter. Strg+Z -> „a --“ plus Umbruch, Selektion
  KOLLABIERT (Cursor HINTER dem Umbruch); Strg+Y -> wieder „a –“ plus
  Umbruch – der Umbruch darf NICHT fehlen (der Wert endet auf `\n`; der
  frühere Aufbau verlor ihn hier). Ebenso in einer neuen Zeile „\alpha“ +
  Enter -> „α“ plus Umbruch, Strg+Z -> „\alpha“ plus Umbruch, Strg+Y ->
  wieder „α“ plus Umbruch (das Symbol darf nicht fehlen). Nach Strg+Y steht
  der Cursor am Ende der Symbol-Zeile vor dem Umbruch (KEIN Finding); die
  nächste Probe mit Enter beginnen. Backspace direkt nach der Ersetzung
  (statt Strg+Z) -> Rohtext samt Umbruch, Cursor dahinter.
- Gegenprobe „Mehrzeichen-Einfügung in EINEM Ereignis bleibt roh“ (kein
  Finding, Design: nur echtes Tippen löst aus). Weg UND Erwartung hängen vom
  Werkzeug ab; die Erwartung des jeweils anderen Werkzeugs gilt dort NICHT:
  - Claude-Browser-Pane: die Aktion „type“ mit „x->“ fügt den String als EIN
    `insertText`-Ereignis ein -> Wert bleibt buchstäblich „x->“ (bestanden).
  - Chrome-Erweiterung („Claude in Chrome“, QA-Chrome): „type“ sendet PRO
    ZEICHEN echte Tastenereignisse, „x->“ wird dort also ERSETZT („x→“) –
    das ist korrekt und KEIN Finding (und zugleich KEINE Gegenprobe).
    Die Gegenprobe dort per javascript_tool nachstellen: das `<textarea>`
    fokussieren (Klick hinein, in einer NEUEN leeren Zeile) und
    `document.execCommand('insertText', false, 'y->')` ausführen -> der Wert
    endet wörtlich auf „y->“ (bestanden).
- Danach: Tab-Einzug funktioniert weiter (wie E3), und **Chat-Eingabefeld
  vorher leeren**, dann OK: die ersetzten Symbole landen unverändert im
  Chat-Eingabefeld (per javascript_tool: der Wert ENTHÄLT „x→“ und „©“ aus
  den Schritten oben). Dass der Wert wegen der Gegenprobe auf den rohen
  Text („x->“ bzw. in der Chrome-Erweiterung „y->“) endet und noch weiteren
  Rohtext aus den Rücknahme-Schritten enthält (z. B. „ab-“), ist erwartet
  und KEIN Finding – das Chat-Feld ersetzt nichts, der Post-it-Text wird
  1:1 übernommen.
⚠️ Kommen echte Tasten im Post-it nicht an (bekanntes Automationsproblem,
siehe E2/DECISIONS #119): je Zeichen den Wert per nativem Prototyp-Setter
setzen, den Cursor DAHINTER setzen (`setSelectionRange`) und `new
InputEvent('input', {bubbles:true, inputType:'insertText', data:'-'})` mit
dem jeweiligen Zeichen als `data` auslösen (nur mit `inputType` greift die
AutoKorrektur) – das im Bericht vermerken. Strg+Z/Strg+Y (auch die Enter-
Probe) und die Backspace-Rücknahme sind dann NICHT prüfbar und werden als
ÜBERSPRUNGEN gemeldet.
Aufräumen wie E2: Post-it löschen und abwarten, bis der Punkt grün ist (nur
im verbundenen Zustand relevant).

**E4b [VERBUNDEN] AutoKorrektur im Post-it: Einstellung wirkt sofort
(v7.58, DECISIONS #134).** Eingabemethode wie E4 (einzelne echte
Tastenanschläge, ersatzweise das InputEvent mit `inputType`). Post-it
anlegen und OFFEN lassen. In den Einstellungen (Zahnrad) zum Abschnitt
„AutoKorrektur (Editor & Schnellnotizen)“ scrollen, die Kategorie „Pfeile“
abwählen, Dialog schließen – OHNE die Seite neu zu laden. Im noch offenen
Post-it in einer neuen Zeile „-“ und „>“ tippen. Erwartet: der Wert bleibt
„->“ (Einstellung greift sofort; anders als im Editor, der sie erst beim
nächsten Öffnen nachzieht, siehe D12). Danach die Kategorie „Pfeile“ wieder
anhaken, Dialog schließen und in einer weiteren neuen Zeile „-“ und „>“
tippen. Erwartet: „→“ (ebenfalls ohne Neuladen). Aufräumen wie E2: die
Kategorie „Pfeile“ MUSS am Ende wieder angehakt sein (Einstellung ist
geräteübergreifend synchronisiert), Post-it löschen und abwarten, bis der
Punkt grün ist.

## F. Anhänge & Wissen

**F1 [VERBUNDEN][API] Bild anhängen.** Kleines Bild anhängen + „Lege das
im QA-Notizbuch ab“. Erwartet: Bild erscheint im Dokument mit KURZER
kursiver Bildunterschrift (kein langer Beschreibungstext); darüber steht
NUR diese eine kursive Zeile – kein zusätzlicher fett gedruckter Titel
direkt unter dem Bild (der Bildtitel steckt nur noch im alt-Attribut/
Tooltip des Bildes).

**F2 [VERBUNDEN][API] Textdatei anhängen.** Eine .txt-Datei mit Inhalt
„QA-Dateitest Gamma“ anhängen + „Was steht in der Datei?“. Erwartet:
Antwort nennt den Inhalt; Datei-Chip in der Nutzernachricht; KEIN
Datei-Eintrag im Dokument.

**F3 [VERBUNDEN] Hintergrundwissen.** Büroklammer im Dokumentkopf →
.txt-Datei hochladen. Erwartet: erscheint in der Liste mit Zähler-Badge;
Löschen entfernt sie wieder.

**F4 [VERBUNDEN][API] Wissen wird genutzt.** Vor dem Löschen aus F3:
Die .txt enthält einen erfundenen Fakt („Der QA-Kennwert Epsilon beträgt
7,3“). Frage im Chat: „Wie hoch ist der QA-Kennwert Epsilon?“ Erwartet:
Antwort nennt 7,3 (kommt nur aus der Wissensdatei).

**F5 [VERBUNDEN][API] Große Wissensdatei per Abruf.** Eine .txt mit
> 80.000 Zeichen hochladen (per JS generierbar: viele „## Seite N“-Blöcke,
ein erfundener Fakt auf „Seite 42“: „Der QA-Tiefenwert Zeta beträgt 9,81“).
Frage: „Wie hoch ist der QA-Tiefenwert Zeta laut der großen Datei?“
Erwartet: Antwort nennt 9,81 – das Modell muss ihn per lookup_wissen
geholt haben (die Datei steht nur als Index-Eintrag im Prompt). Datei
danach löschen.

## G. Historie & Export

**G1 [VERBUNDEN] Historie ansehen.** Historie-Knopf. Erwartet: Liste
echter Versionen mit Zeitstempel/Commit-Text, jüngste als „aktuell“
markiert. NICHT wiederherstellen (verändert Nutzerdaten), außer es
betrifft ausschließlich das QA-Notizbuch.

**G1b [VERBUNDEN] Versionszähler folgt dem Notizbuch-Wechsel (v7.52.2,
DECISIONS #110).** Zwei Notizbücher mit UNTERSCHIEDLICHER Versionszahl
wählen (z. B. ein länger genutztes mit vielen Versionen und ein frisches
QA-Notizbuch mit wenigen). Mehrfach SCHNELL zwischen beiden hin- und
herwechseln (Dropdown, ohne zwischen den Klicks zu warten), danach ca.
3 Sekunden warten. Erwartet: Kopfzeile („Stand … · N Versionen“) UND
Historie-Dialog zeigen für JEDES der beiden Bücher dessen EIGENE Zahl,
identisch zur Anzahl der Einträge in der Historien-LISTE des jeweiligen
Buchs. Während des Ladens (unmittelbar nach einem Wechsel) darf die
Zahl kurz durch „…“ ersetzt sein – sie darf zu KEINEM Zeitpunkt die Zahl
des JEWEILS ANDEREN Notizbuchs zeigen (der ursprüngliche Tester-Befund:
nach A→B→A stand kurzzeitig „2 Versionen“ statt des korrekten Stands von
A, obwohl die Historien-Liste bereits korrekt war).

**G1c [VERBUNDEN] Versionszähler nach Reconnect auf ein ANDERES Daten-Repo
(v7.52.2, Review-Nachbesserung, DECISIONS #110).** NUR ausführbar, wenn
zwei unterschiedliche Daten-Repos bekannt sind (z. B. das reguläre Repo
UND ein „-qa“-Repo); ist nur eines bekannt, als ÜBERSPRUNGEN melden.
Mit dem ERSTEN Repo verbinden, ein Notizbuch mit bereits mehreren
Versionen merken (z. B. „7 Versionen“ in der Kopfzeile). Über
Einstellungen → „Speichern & Verbinden“ auf das ZWEITE Repo wechseln
(andere owner/repo-Kombination, ggf. per Vorbelegungs-URL). Erwartet:
Die Kopfzeile zeigt NACH dem Reconnect entweder „…“ (kurz, während der
erste Abruf noch läuft) oder direkt den korrekten Zähler des ZWEITEN
Repos – zu KEINEM Zeitpunkt die vorher gemerkte Zahl des ERSTEN Repos
(auch nicht kurz aufblitzend). Gilt insbesondere, wenn beide Repos ein
gleichnamiges Notizbuch haben (z. B. die Wissensbasis/„wissensbasis“,
die in jedem Repo existiert).

**G1d [VERBUNDEN][API] Nach Wiederherstellung erscheint die Info-Pille,
Modell antwortet auf dem wiederhergestellten Stand (v7.55.1, DECISIONS
#113, E2E-Fall C32).** NUR im QA-Notizbuch (Konservativ-Modus) bzw. im
QA-Repo (QA-Modus) ausführen – Wiederherstellen verändert echte
Nutzerdaten (schreibt den alten Stand als neuen Commit). Voraussetzung:
im QA-Notizbuch per Chat ein Kapitel „QA-Test Kapitel Alt“ anlegen
(1 API-Aufruf), dann die Version in der Historie merken, danach das
Kapitel per Chat wieder löschen (1 API-Aufruf, neue Version). Historie
öffnen, die GEMERKTE ältere Version (mit „QA-Test Kapitel Alt“)
wiederherstellen. Erwartet: SOFORT danach erscheint im Chat eine graue
Info-Pille (Wiederherstellen-Symbol, KEIN Stift-Symbol – das bleibt der
„manuell bearbeitet“-Pille vorbehalten) „Notizbuch „<Name>“: Stand vom
<Datum/Uhrzeit> wiederhergestellt – der aktuelle Dokumentstand ist
maßgeblich, frühere Chat-Aussagen dazu sind überholt.“ Danach im Chat
fragen: „Welche Kapitel gibt es in diesem Notizbuch?“ (1 API-Aufruf).
Erwartet: Antwort nennt „QA-Test Kapitel Alt“ (den wiederhergestellten
Stand), KEIN Verweis auf eine angebliche vorherige Löschung. 🔴 bei
einem Fehler direkt nach dem Wiederherstellen (z. B. Rollenfolge-Fehler
– die History-Merge-Sicherung in `anthropic.js#callClaude` sollte das
verhindern) ODER wenn das Modell den falschen/gelöschten Stand nennt;
🟡 wenn die Info-Pille fehlt oder das falsche Symbol zeigt, die Antwort
trotzdem korrekt ist. Aufräumen: „QA-Test Kapitel Alt“ nach dem Test
wieder löschen (Chat oder Editor).

**G2 [OFFEN] Markdown kopieren/exportieren.** Kopier- und Download-Knopf
im Dokumentkopf. Erwartet: kein Fehler; Download liefert eine .md-Datei.

## H. Robustheit

**H1 [OFFEN] Modellwahl.** Modell-Dropdown umschalten – Kopfzeile UND im
Einstellungs-Dialog (NICHT nur die Kopfzeile testen). Erwartet: beide zeigen
eine einfache Liste (ohne Gruppen-Überschriften) mit GENAU vier Einträgen in
dieser Reihenfolge: „Sonnet 5.6 · Standard“, „Fable 5.2 · maximale Tiefe“,
„Opus 5.6“, „Haiku 5.5 · schnell“ (v7.62, DECISIONS #142). Auswahl bleibt
nach Reload erhalten (verbunden) bzw. mindestens ohne Fehler (offen). Die
Abbildung gespeicherter alter Modell-IDs prüfen die Unit-Tests
(`normalizeModelId`, `tests/anthropic.test.js`), nicht dieser Fall.

**H2 [OFFEN] Keine Konsolen-Fehler.** Während des gesamten Laufs:
Browser-Konsole am Ende auf Fehler prüfen und diese als Findings melden.

**H3 [MANUELL][VERBUNDEN][API] Firefox: Chat und Notizbuch bleiben nach dem Speichern
aktuell (v7.61, DECISIONS #141).** Nur für den Nutzer, in Firefox (verbunden):
(1) Im Chat eine Frage stellen und die Antwort abwarten. (2) Den Tab ca. 90 s
sichtbar offen lassen (mehrere Hintergrund-Refreshs). Erwartet: die Antwort
bleibt durchgehend sichtbar, verschwindet nicht und taucht nicht erst später
wieder auf. (3) Ein Notizbuch bearbeiten und speichern, dann den Editiermodus
verlassen und ca. 30 s warten (mindestens ein Hintergrund-Refresh; alternativ
kurz den Tab wechseln und zurück), danach innerhalb von 60 s nach dem ersten
Speichern erneut bearbeiten und speichern. Erwartet: keine Warnung „auf einem
anderen Gerät geändert“ und der zuvor gespeicherte Text ist noch da. Hinweis:
Der Tester-Agent bedient nur Chromium und meldet diesen Fall daher als
ÜBERSPRUNGEN; die automatische Absicherung sind die Unit-Tests in
`tests/github.test.js` (Block „cache:no-cache an jedem GitHub-Request“).

## I. Android-App (APK 2.1, DECISIONS #140, #143, #144 und #146)

I0 prüft die Web-Verdrahtung der Brücke und I0c den Update-Hinweis OHNE Gerät
im Browser. I2–I14 laufen am Android-Handy des Nutzers mit der Android-App
(Release „android-apk“, Anleitung `android/README.md`) und sind
[MANUELL][NUTZER]: Der Tester-Agent hat kein Gerät und
meldet sie immer als ÜBERSPRUNGEN, nie als Fehlschlag. Bei Problemen fügt der
Nutzer den Text aus „Diagnose anzeigen“ (I10) in den Chat ein.

**I0 [OFFEN] Brücken-Simulation im Browser (v7.60).** Prüft die
App-Verdrahtung `getDictationCtor` → Brücken-Klasse → Controller, den Hinweis
mit „Einstellungen öffnen“ und den Einstellungs-Abschnitt, NICHT die echte
Android-Erkennung. Vorbereitung wie im Diktat-Vorspann (C35–C40): bei
unverbundener App zuerst den Einstellungs-Dialog über den X-Knopf schließen,
Mikro-Klicks nie ohne Fake, Werte per nativem Setter setzen, Warten per
MessageChannel-Ticks (`__tick`). Ereignisse werden NICHT per Timer, sondern
von Hand eingespielt (im verdeckten Tab sind Timer gedrosselt). Snippet:
```js
window.__fakeCalls = [];
window.__lastSid = null;
window.NotizbuchAndroid = {
  getInfo: () => JSON.stringify({ bridge: 1, sdk: 34, mic: "granted", autoProvider: "com.google.android.tts/x" }),
  getLog: () => JSON.stringify(["+0.1s fake"]),
  speechStart: (sid, json) => { window.__fakeCalls.push(["start", sid, json]); window.__lastSid = sid; },
  speechStop: (sid) => window.__fakeCalls.push(["stop", sid]),
  speechAbort: (sid) => window.__fakeCalls.push(["abort", sid]),
  openSettings: (t) => window.__fakeCalls.push(["settings", t]),
};
window.__bf = (type, x) => window.__notizbuchAndroidSpeech(JSON.stringify({ v: 1, sid: window.__lastSid, type, ...(x || {}) }));
window.__tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
```
Die Brücke gilt erst als vorhanden, wenn ALLE Pflichtmethoden (`getInfo`,
`speechStart`, `speechStop`, `speechAbort`) da sind; der Verteiler
`window.__notizbuchAndroidSpeech` wird erst beim Start einer Sitzung
installiert, `__bf` also erst NACH dem Mikro-Klick aufrufen.
(a) Sichtbarkeit und Start: „QA-Test vorher“ ins Feld setzen, Fake
installieren, Re-Render erzwingen (ein Zeichen ins Feld setzen und wieder
entfernen, wie in C39). Der Mikro-Knopf `button[data-dictation]` ist sichtbar. Klick →
`__fakeCalls[0][0]` ist „start“, die sid passt auf `^[A-Za-z0-9_-]{1,64}$`,
das Options-JSON enthält `"lang":"de-` (z. B. `de-DE`), `"partial":true` und
`"provider":"auto"`; `data-dictation` ist „starting“ (die Brücke hat noch
nicht geantwortet), das Feld `readOnly`.
(b) Ablauf: `__bf('listening')` → „listening“, `__bf('ready')` ändert nichts
Sichtbares. `__bf('partial', { texts: ['hallo'], unstable: ' welt' })` → Feld
„QA-Test vorher hallo welt“ (stabiler Teil plus unsicherer Rest hinter dem
Vortext). `__bf('results', { texts: ['Hallo Welt'] })` → „QA-Test vorher Hallo
Welt“ (Endtext ersetzt den Zwischentext, nichts doppelt). `__bf('end')` →
„idle“, `readOnly` weg, Zahl der Chat-Nachrichten unverändert (nichts
gesendet), kein Hinweis. 🔴 bei überschriebenem Vortext, doppeltem Text oder
automatischem Senden.
(c) Fehler -2 (App darf das Mikrofon nicht verwenden): Klick, `__bf('error', {
code: -2 })`, `__bf('end')` → Hinweis `[data-dictation-hint]` beginnt mit „Die
App darf das Mikrofon nicht verwenden“ und enthält den Knopf
`button[data-dictation-settings]` „Einstellungen öffnen“; Klick darauf →
`__fakeCalls` endet mit `["settings","app"]`. Hinweis per X schließen.
Fehler 9 (Spracherkennung des Geräts ohne Mikrofon-Zugriff): Klick, `__bf(
'error', { code: 9 })`, `__bf('end')` → Hinweis beginnt mit „Der
Spracherkennung des Geräts fehlt der Mikrofon-Zugriff“, ebenfalls mit dem
Knopf; Klick → `["settings","com.google.android.tts"]` (Paket aus
`autoProvider`). Ein Hinweis OHNE `action` (z. B. `__bf('error', { code: 6 })`
→ „Nichts gehört …“) zeigt den Knopf NICHT.
(d) Einstellungen und Diagnose: Zahnrad → Abschnitt `[data-android-speech]`
„Spracheingabe (Android-App)“ ist sichtbar, mit den Auswahlfeldern Erkenner,
Dienst und Satzzeichen sowie „Möglichst ohne Internet erkennen“. „Diagnose
anzeigen“ → `textarea[data-android-speech-diag]` enthält `"bridge":1`, die
Zeile „Einstellungen:“ und „+0.1s fake“, aber KEINEN gesprochenen Text (weder
„hallo“ noch „Hallo Welt“) und keine Zugangsdaten (kein „ghp_“, „github_pat_“,
„sk-ant“); der Knopf „Kopieren“ erscheint. Eine Einstellung ändern (z. B.
Satzzeichen) → die angezeigte Diagnose verschwindet.
(e) Engine „WebView-Erkenner“: Erkenner auf „WebView-Erkenner (Rückfall/Test)“
stellen → `localStorage.getItem('notizbuch.androidSpeech.v1')` enthält
`"engine":"webview"`. Dialog schließen, die Fake-Web-Speech-API aus dem
Diktat-Vorspann installieren (`window.SpeechRecognition = class …`,
`__recs`, `__fire`), `__fakeCalls.length` merken. Mikro-Klick → `__recs.length`
ist 1, `__fakeCalls.length` UNVERÄNDERT (die Brücke wurde nicht benutzt);
`__fire('start')`, `__fire('end')` → „idle“. Zurück auf „Android-
Spracherkennung (empfohlen)“ stellen, Mikro-Klick → `__fakeCalls` hat einen
neuen „start“-Eintrag, `__recs.length` bleibt 1; `__bf('error', { code: -5 })`
und `__bf('end')` beenden die Sitzung still (kein Hinweis).
(f) Ohne Brücke: Fake entfernen (siehe unten „Aufräumen“), Einstellungs-Dialog
schließen und neu öffnen → der Abschnitt `[data-android-speech]` ist NICHT
vorhanden (Normalfall im Browser).

**I0c [OFFEN] Update-Hinweis für eine veraltete App (v7.64, DECISIONS #146).**
Spielt die App in einem 360 px breiten iframe derselben Seite, mit erfundenen
Werten. Der iframe bekommt einen Ersatz für `localStorage` und beantwortet
GitHub/Anthropic selbst mit 401: Die echte Verbindung wird weder gelesen noch
überschrieben, es geht nichts hinaus. Auf der live deployten App ausführen:
```js
window.__warte = async (fn) => {
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try { if (fn()) return true; } catch (e) {}
    await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
  }
  return false;
};
window.__frame = () => document.getElementById('update-frame');
window.__d = () => window.__frame().contentDocument;
window.__start = async (code) => {
  window.__frame()?.remove();
  window.__sp = { 'notizbuch:settings': JSON.stringify({ owner: 'qa-update', repo: 'qa-update-data',
    pat: 'TEST-PAT-123', apiKey: 'TEST-KEY-123' }) };
  const vorlage = function (code) {
    const p = window.parent;
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      qa: true,
      getItem: (k) => (Object.hasOwn(p.__sp, k) ? p.__sp[k] : null),
      setItem: (k, v) => { p.__sp[k] = String(v); },
      removeItem: (k) => { delete p.__sp[k]; },
      clear: () => { p.__sp = {}; },
    } });
    const echt = window.fetch.bind(window);
    window.fetch = (u, o) => (String((u && u.url) || u).match('api[.](github|anthropic)[.]com')
      ? Promise.resolve(new Response('{"message":"QA-Attrappe"}', { status: 401 }))
      : echt(u, o));
    window.NotizbuchAndroid = {
      getInfo: () => JSON.stringify({ bridge: 1, sdk: 34, mic: 'granted', appVersionCode: code }),
      speechStart() {}, speechStop() {}, speechAbort() {},
    };
  };
  const html = await (await fetch(location.pathname, { cache: 'no-store' })).text();
  const f = document.createElement('iframe');
  f.id = 'update-frame';
  f.style.cssText = 'position:fixed;top:0;left:0;width:360px;height:700px;z-index:9999;background:#fff';
  f.srcdoc = html.replace('<head>', () => '<head><script>(' + vorlage + ')(' + code + ')</' + 'script>');
  document.body.appendChild(f);
  await window.__warte(() => window.__d().querySelector('button[title="Einstellungen"]'));
  // Muss true sein, sonst greift der Ersatzspeicher nicht: dann abbrechen.
  return f.contentWindow.localStorage.qa === true;
};
```
Jeder `await __start(…)` muss `true` liefern; bei `false` nichts anklicken, den
iframe entfernen und den Fall als ÜBERSPRUNGEN mit Grund melden. Der
Einstellungs-Dialog mit Verbindungsfehler ist hier normal.
(a) `await __start(2)` → in `__d()`: `[data-app-update-hinweis]` mit „Für die
App gibt es ein Update.“, der Zeile „Danach die heruntergeladene Datei öffnen
…“ und `a[data-app-update]` „Jetzt aktualisieren“ (href
`https://github.com/tschachim/notizbuch-app/releases/download/android-apk/notizbuch.apk`,
NICHT anklicken), mindestens 40 px hoch. Kein Überlauf:
`__d().documentElement.scrollWidth <= 360`. Knopf
`[aria-label="Hinweis ausblenden"]` im Hinweis → der Hinweis verschwindet.
(b) `await __start(3)` → kein `[data-app-update-hinweis]`.
Danach aufräumen (Punkt 8 unten).

**I2 [MANUELL][NUTZER] Erstes Antippen: Dialog und Live-Text (Hauptfall).**
Mikro-Knopf antippen → Android-Dialog „Mikrofon“ erscheint → „Bei Nutzung der
App zulassen“ wählen. Erwartet: Der Dialog bricht das Diktat NICHT ab (Abbruch
gibt es nur beim Unsichtbarwerden der App); der Knopf wird rot und pulsiert
(Signalton), ein deutscher Satz erscheint beim Sprechen live im Feld, eine
Sprechpause (ca. 1 s) beendet den Abschnitt. Der Text wird mit genau einem
Leerzeichen an vorhandenen Text angehängt, NICHTS wird gesendet, die Tastatur
geht nicht auf. Notieren: Beginnt das Diktat direkt nach „Zulassen“ oder muss
erneut angetippt werden?

**I3 [MANUELL][NUTZER] Antippen beendet.** Diktat starten, sprechen, den
Mikro-Knopf während des Zuhörens erneut antippen. Erwartet: Der Abschnitt endet
(„Wird abgeschlossen …“), das Endergebnis bleibt im Feld stehen, die letzten
Wörter gehen nicht verloren.

**I4 [MANUELL][NUTZER] Senden während des Diktats gesperrt (v7.63).** Diktat
starten, einen Satz sprechen, noch während „Hört zu“ den Senden-Knopf
antippen. Erwartet: Der Knopf ist blass und reagiert nicht, nichts wird
gesendet, das Diktat läuft weiter. Nach dem Ende des Abschnitts ist „Senden“
frei; erst der Tipp danach schickt die Nachricht, und der vollständige Satz
kommt an.

**I5 [MANUELL][NUTZER] App-Wechsel während des Diktats.** Diktat starten,
sprechen, per Home-Taste oder Zuletzt-benutzt in eine andere App wechseln,
zurückkehren. Erwartet: Das Diktat ist beendet, der Zwischentext bleibt im
Feld stehen, KEIN Hinweis; ein neues Diktat funktioniert wieder.

**I6 [MANUELL][NUTZER] Mikrofon-Berechtigung: Ablehnen, gesperrt,
freigeben.** Vorher die Berechtigung zurücksetzen (App-Info → Berechtigungen
→ Mikrofon → Nicht zulassen). (a) Antippen, im Dialog ablehnen → Hinweis
„Mikrofon-Zugriff abgelehnt …“. (b) Erneut antippen und erneut ablehnen (bzw.
„Nicht mehr fragen“; auch das Wegwischen des Dialogs zählt ab Android 11 so) →
Hinweis „Die App darf das Mikrofon nicht verwenden …“ MIT dem Knopf
„Einstellungen öffnen“ → öffnet die App-Info der Notizbuch-App. (c)
Mikrofon dort auf „Bei Nutzung der App zulassen“ stellen, zurück in die App,
antippen → Diktat funktioniert.

**I7 [MANUELL][NUTZER] Stille.** Antippen und nichts sagen. Erwartet: Der
Info-Hinweis „Nichts gehört. Mikrofon antippen und direkt lossprechen.“
erscheint und verschwindet nach ca. 6 s.

**I8 [MANUELL][NUTZER] Flugmodus.** Flugmodus einschalten, diktieren.
Erwartet: ein Hinweis zur Netzverbindung („Die Spracherkennung ist nicht
erreichbar …“) oder, je nach installiertem Sprachpaket, ein Offline-Ergebnis.
Notieren, was passiert. Flugmodus danach ausschalten.

**I9 [MANUELL][NUTZER] Gerät drehen.** Während des Diktats das Gerät drehen.
Erwartet: Das Diktat läuft weiter (die Activity wird beim Drehen nicht neu
erzeugt), kein Hinweis.

**I10 [MANUELL][NUTZER] Diagnose kopieren.** Einstellungen → „Spracheingabe
(Android-App)“ → „Diagnose anzeigen“ → „Kopieren“, in eine Notiz einfügen.
Erwartet: Der Text nennt Web-App-Version, Android-/WebView-Version, die
installierten Erkennungsdienste, den gewählten Dienst, die Einstellungen und
das Brücken-Protokoll – aber KEINE Transkripte (kein gesprochener Text) und
KEINE Zugangsdaten. Bei Problemen diesen Text in den Chat einfügen.

**I11 [MANUELL][NUTZER] Umschalten auf den WebView-Erkenner.** Erkenner auf
„WebView-Erkenner (Rückfall/Test)“ stellen, EINMAL diktieren, dann auf „Android-
Spracherkennung (empfohlen)“ zurückstellen. Ergebnis berichten (funktioniert
es, erscheint Live-Text, welcher Hinweis kommt?). Die Umschaltung gilt ohne
App-Neustart beim nächsten Antippen.

**I12 [MANUELL][NUTZER] Satzzeichen (Android 13+).** Satzzeichen auf „Ein
(Qualität)“ stellen, einen Satz mit gesprochenem „Komma“ und Satzende
diktieren. Beobachtung berichten: Erscheinen Satzzeichen und Großschreibung?
(Wirkung je Dienst, laut Android-Doku „may have no effect“; unbelegt.) Bei
Störungen zurück auf „Aus“. Auf Geräten unter Android 13 ist die Einstellung
wirkungslos.

**I13 [MANUELL][NUTZER] Bildschirm aus während des Diktats.** Diktat starten,
sprechen, die Sperrtaste drücken, entsperren. Erwartet wie I5: Das Diktat ist
beendet, der Zwischentext bleibt stehen, kein Hinweis, ein neues Diktat
funktioniert.

**I14 [MANUELL][NUTZER] APK-Update ohne Datenverlust.** Fällig mit dem
Update auf versionCode 3 (APK 2.1, gleicher Download-Link): Datei
öffnen und „Aktualisieren“ wählen, NICHT vorher deinstallieren. Erwartet:
Die Installation klappt, Verbindung, PAT und API-Key bleiben erhalten, die
Diagnose nennt den neuen `appVersionCode`, und der Name unter dem Symbol ist
„Notizbuch“ (manche Startbildschirme zeigen ihn erst nach einem Neustart;
maßgeblich ist die App-Info). Schlägt sie wegen der Signatur fehl, ist das ein Fehler der Release-Kette (Fingerabdruck in den Release-Notes
prüfen).

---

## Aufräumen (Pflicht am Ende jedes Laufs)

1. Alle im Lauf angelegten Notizbücher löschen (inkl. Icon/Wissen) –
   sie tragen in beiden Modi das Präfix „QA-Test“.
2. Angelegte Schnellnotizen löschen.
3. Offene Dialoge/Editor schließen.
4. Konservativ-Modus: Der QA-Chatverlauf (C1–C3, F1–F2) bleibt stehen –
   er ist die Nachvollziehbarkeit des Laufs; im Abschlussbericht
   erwähnen. QA-Modus: Den Test-Chat am Ende über „+“ → „Chat archivieren“
   archivieren (räumt auf UND testet den Erfolgs-Pfad erneut).
5. Wurde C16/C17 (globales Gedächtnis) ausgeführt: in den Einstellungen
   prüfen, dass KEIN QA-Testeintrag mehr im Abschnitt „Globales
   Gedächtnis“ steht (siehe Cleanup-Hinweis dort) – das Gedächtnis ist
   global und überlebt anders als QA-Notizbücher keinen Löschen-Knopf.
6. Wurden C36–C39 oder C41 (Diktat-Fake, auch C37b) ausgeführt: die Fake-Erkennung entfernen
   (`window.SpeechRecognition = window.__origSR`, falls in C39 gesichert
   auch `window.webkitSpeechRecognition = window.__origWebkitSR`), die
   Hilfsfunktionen löschen (`delete window.__recs, window.__rec,
   window.__fire, window.__res, window.__tick`), den Berechtigungs-Stub
   löschen (`delete navigator.permissions.query`), offene Diktat-Hinweise
   schließen und den QA-Text aus dem Chat-Eingabefeld löschen (in C38
   zusätzlich den Einstellungs-Dialog schließen).
7. Wurde I0 (Fake-Brücke) ausgeführt: `delete window.NotizbuchAndroid;`
   `delete window.__fakeCalls;` `delete window.__lastSid;`
   `delete window.__bf;` und `localStorage.removeItem(
   'notizbuch.androidSpeech.v1')`; war in (e) die Fake-Web-Speech-API
   installiert, sie wie unter 6 entfernen. Offene Diktat-Hinweise schließen,
   den QA-Text aus dem Chat-Eingabefeld löschen und den Einstellungs-Dialog
   schließen. Zur Kontrolle den Einstellungs-Dialog neu öffnen: der Abschnitt
   „Spracheingabe (Android-App)“ darf NICHT mehr erscheinen.
8. Wurde I0c ausgeführt: `__frame()?.remove();` und `delete window.__warte,
   delete window.__frame, delete window.__d, delete window.__start,
   delete window.__sp;`. Damit ist auch der Ersatz-`localStorage` weg; der
   echte wurde nicht beschrieben.
