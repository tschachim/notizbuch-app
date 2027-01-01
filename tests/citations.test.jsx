import { describe, it, expect } from "vitest";
import { renderWithCites, stripCiteTags, citeTagsToDocLinks, citeUrlsToIndex } from "../src/lib/citations.jsx";

const SOURCES = [
  { url: "https://a.de/x", title: "Quelle A" },
  { url: "https://b.de/y", title: "Quelle B" },
  { url: "https://a.de/x", title: "Quelle A (Duplikat)" }, // Trefferliste ist bewusst NICHT dedupliziert
];

const textOf = (nodes) => nodes.filter((n) => typeof n === "string").join("");
const sups = (nodes) => nodes.filter((n) => n && n.type === "sup");

describe("renderWithCites", () => {
  it("macht aus cite-Tags Text + hochgestellte Links und dedupliziert Fußnoten per URL", () => {
    const { nodes, footnotes } = renderWithCites(
      'Fakt <cite index="1">eins</cite> und <cite index="3">nochmal A</cite> und <cite index="2">zwei</cite>.',
      SOURCES
    );
    expect(textOf(nodes)).toBe("Fakt eins und nochmal A und zwei.");
    // Index 1 und 3 zeigen auf dieselbe URL → gleiche Fußnote [1]
    expect(footnotes).toHaveLength(2);
    expect(footnotes[0]).toMatchObject({ num: 1, url: "https://a.de/x" });
    expect(footnotes[1]).toMatchObject({ num: 2, url: "https://b.de/y" });
    const links = sups(nodes).map((s) => s.props.children.props.href);
    expect(links).toEqual(["https://a.de/x", "https://a.de/x", "https://b.de/y"]);
  });

  it("kommagetrennte Indizes ergeben mehrere Fußnoten am selben Tag", () => {
    const { nodes, footnotes } = renderWithCites('A <cite index="1,2">belegt</cite>.', SOURCES);
    expect(sups(nodes)).toHaveLength(2);
    expect(footnotes.map((f) => f.url)).toEqual(["https://a.de/x", "https://b.de/y"]);
  });

  it("unauflösbare Indizes, kaputte Tags und Waisen leaken nie als Rohmarkup", () => {
    const { nodes, footnotes } = renderWithCites(
      'a <cite index="99">ohne Quelle</cite> b </cite> c <cite>ohne index</cite> d <cite index="">leer</cite>',
      SOURCES
    );
    const t = textOf(nodes);
    expect(t).toContain("ohne Quelle");
    expect(t).toContain("ohne index");
    expect(t).not.toMatch(/<\/?cite/);
    expect(footnotes).toHaveLength(0);
  });

  it("verlinkt keine javascript:-URLs (Defense-in-Depth)", () => {
    const { footnotes } = renderWithCites('x <cite index="1">y</cite>', [
      { url: "javascript:alert(1)", title: "Böse" },
    ]);
    expect(footnotes).toHaveLength(0);
  });

  it("Fußnoten-Links öffnen extern mit rel-Schutz", () => {
    const { nodes } = renderWithCites('x <cite index="1">y</cite>', SOURCES);
    const a = sups(nodes)[0].props.children.props;
    expect(a.target).toBe("_blank");
    expect(a.rel).toContain("noopener");
  });

  it("Text ohne Tags bleibt unverändert", () => {
    const { nodes, footnotes } = renderWithCites("Nur Text, 100 % harmlos.", SOURCES);
    expect(textOf(nodes)).toBe("Nur Text, 100 % harmlos.");
    expect(footnotes).toHaveLength(0);
  });
});

describe("stripCiteTags", () => {
  it("entfernt alle Tag-Varianten, behält den Inhalt", () => {
    expect(stripCiteTags('a <cite index="1">b</cite> c <cite foo="x" index="2">d</cite> </cite>'))
      .toBe("a b c d ");
  });
  it("lässt Nicht-Strings unangetastet", () => {
    expect(stripCiteTags(null)).toBe(null);
    expect(stripCiteTags(42)).toBe(42);
  });
});

describe("citeTagsToDocLinks", () => {
  it("ersetzt Tags durch [0](url)-Platzhalter direkt hinter der Aussage", () => {
    const out = citeTagsToDocLinks('- Steak <cite index="2">56 °C</cite> garen', SOURCES);
    expect(out).toBe("- Steak 56 °C[0](https://b.de/y) garen");
  });

  it("setzt den Marker VOR abschließenden Weißraum der markierten Stelle", () => {
    const out = citeTagsToDocLinks('- <cite index="1">Fakt.\n</cite>', SOURCES);
    expect(out).toBe("- Fakt.[0](https://a.de/x)\n");
  });

  it("mehrere Indizes ergeben mehrere Marker, unauflösbare werden gestrippt", () => {
    expect(citeTagsToDocLinks('<cite index="1,2">x</cite>', SOURCES))
      .toBe("x[0](https://a.de/x)[0](https://b.de/y)");
    expect(citeTagsToDocLinks('<cite index="99">x</cite>', SOURCES)).toBe("x");
    expect(citeTagsToDocLinks('<cite index="1">x</cite>', [])).toBe("x");
  });

  it("ohne Quellenliste bleiben normale Inhalte byte-identisch", () => {
    const md = "## A\n\n- normaler Eintrag mit [1](https://x.de) Fußnote";
    expect(citeTagsToDocLinks(md, [])).toBe(md);
  });

  it("v7.7: ein Fenced-Codeblock im op-Inhalt bleibt byte-identisch erhalten (kein cite-Tag darin)", () => {
    // cite-Tags markieren laut System-Prompt ausschließlich recherchierte
    // AUSSAGEN, nie Code – ein Codeblock im selben op-Inhalt darf trotzdem
    // nicht angefasst werden, wenn er neben einer echten Zitat-Stelle steht.
    const md = 'Vorher <cite index="1">56 °C Kerntemperatur</cite>.\n\n```bash\necho "$HOME"\n```';
    const out = citeTagsToDocLinks(md, SOURCES);
    expect(out).toContain("```bash\necho \"$HOME\"\n```");
    expect(out).toContain("56 °C Kerntemperatur[0](https://a.de/x)");
    expect(out).not.toContain("<cite");
  });
});

// C3-Nachlauf (v7.54, E2E-Fund v7.53): das Modell schrieb den Zitat-Marker
// vereinzelt mit runder statt spitzer Klammer UND ohne Schluss-Tag - Rohmarkup
// blieb im Chat sichtbar (das Dokument war korrekt, dort landet derselbe Text
// über citeTagsToDocLinks). Modellvarianz, kein Code-Typo im Bestand (siehe
// citations.jsx-Kopfkommentar/DECISIONS #112).
describe("Toleranz gegen Klammer-Variante (C3, v7.54)", () => {
  // Fixture EXAKT aus dem Vorfall (byteweise verifiziert: "(" = 0x28, kein
  // Schluss-Tag nach dem ersten ODER zweiten Marker).
  const INCIDENT_TEXT =
    'Der Eiffelturm ist heute (cite index="1">330 Meter hoch, seitdem 2022 die Antenne per Hubschrauber ausgetauscht wurde. Ohne die Antenne misst die reine Eisenkonstruktion (cite index="2">300,65 Meter.';
  const TWO_SOURCES = [
    { url: "https://a.example/turm", title: "Quelle A" },
    { url: "https://b.example/turm", title: "Quelle B" },
  ];

  it("renderWithCites: kein rohes (cite/<cite mehr in den Text-Knoten, ZWEI Fußnoten", () => {
    const { nodes, footnotes } = renderWithCites(INCIDENT_TEXT, TWO_SOURCES);
    for (const n of nodes) {
      if (typeof n === "string") expect(n).not.toMatch(/[<(]cite/);
    }
    const t = textOf(nodes);
    expect(t).toBe(
      "Der Eiffelturm ist heute 330 Meter hoch, seitdem 2022 die Antenne per Hubschrauber ausgetauscht wurde. Ohne die Antenne misst die reine Eisenkonstruktion 300,65 Meter."
    );
    expect(footnotes).toHaveLength(2);
    expect(footnotes[0]).toMatchObject({ num: 1, url: "https://a.example/turm" });
    expect(footnotes[1]).toMatchObject({ num: 2, url: "https://b.example/turm" });
  });

  it("Fußnote 1 endet vor dem zweiten Marker (der Text-Knoten VOR der ersten Fußnote enthält NICHT die zweite Aussage)", () => {
    const { nodes } = renderWithCites(INCIDENT_TEXT, TWO_SOURCES);
    const firstSupIdx = nodes.findIndex((n) => n && n.type === "sup");
    expect(firstSupIdx).toBeGreaterThan(-1);
    const textBeforeFirstSup = nodes.slice(0, firstSupIdx).filter((n) => typeof n === "string").join("");
    expect(textBeforeFirstSup).toContain("330 Meter hoch");
    expect(textBeforeFirstSup).not.toContain("300,65 Meter");
  });

  it("stripCiteTags erkennt die Klammer-Form", () => {
    const out = stripCiteTags(INCIDENT_TEXT);
    expect(out).not.toMatch(/[<(]cite/);
    expect(out).toContain("330 Meter hoch");
    expect(out).toContain("300,65 Meter.");
  });

  it("Regression: korrekt geschlossene <cite>-Form bleibt unverändert funktionsfähig", () => {
    const { nodes, footnotes } = renderWithCites(
      'Fakt <cite index="1">eins</cite> und <cite index="2">zwei</cite>.',
      TWO_SOURCES
    );
    expect(textOf(nodes)).toBe("Fakt eins und zwei.");
    expect(footnotes).toHaveLength(2);
  });

  it("citeTagsToDocLinks: Dokument-Fußnoten [0](url) auch bei Klammer-Form/fehlendem Schluss-Tag, zweiter Marker nicht verschluckt", () => {
    const out = citeTagsToDocLinks(INCIDENT_TEXT, TWO_SOURCES);
    expect(out).not.toMatch(/[<(]cite/);
    expect(out).toContain("Eisenkonstruktion[0](https://a.example/turm)");
    expect(out).toContain("300,65 Meter.[0](https://b.example/turm)");
    // beide Marker wurden aufgelöst, keiner verschluckt die andere Quelle
    expect((out.match(/\[0\]/g) || []).length).toBe(2);
  });

  it("Sicherheit: normale Prosa mit runden Klammern bleibt unangetastet, kein ')' wird als Schluss gewertet", () => {
    const prose = "Der Wert steht schon im Notizbuch (siehe oben) und ändert sich nicht.";
    expect(stripCiteTags(prose)).toBe(prose);
    const { nodes, footnotes } = renderWithCites(prose, TWO_SOURCES);
    expect(textOf(nodes)).toBe(prose);
    expect(footnotes).toHaveLength(0);
    expect(citeTagsToDocLinks(prose, TWO_SOURCES)).toBe(prose);
  });
});

// Nacharbeit Runde 4 (🟡 Finding B, Review-Fund): die runde Öffner-Variante
// verlangte in stripCiteTags bisher KEIN "index=" und stoppte erst am
// NÄCHSTEN ">" irgendwo im String, nicht nur direkt hinter "cite" - Prosa mit
// einer harmlosen runden Klammer, gefolgt (irgendwo später) von einem "größer
// als"-Zeichen, verlor dadurch den kompletten Text dazwischen. stripCiteTags
// läuft auf JEDEM op.content (auch OHNE Websuche, anthropic.js), der History
// UND dem Archiv - kein Rand-, sondern ein echter Datenverlustpfad. Die drei
// Fixtures decken die drei Auslöser ab: ein Satzende-">" (Vergleichszeichen
// in Prosa), ein Blockquote-"> " nach "cited" (KEIN Leerzeichen zwischen
// "cite" und dem Rest, matcht OPEN_RE/STRIP_ROUND_OPEN_RE deshalb schon
// strukturell nicht) und ein Doppelpunkt statt "index=" ("(cite: …)").
describe("stripCiteTags-Blast-Radius: runde Klammer OHNE index=\"…\" bleibt unangetastet (Finding B, Nacharbeit Runde 4)", () => {
  const PROSE_FIXTURES = [
    "Wir nutzen (cite) als Kürzel. 3 > 2 gilt.",
    '(cited in Meier 2020)\n> Zitat',
    "(cite: Meier 2020)",
  ];

  it.each(PROSE_FIXTURES)("stripCiteTags: byteidentisch – %s", (text) => {
    expect(stripCiteTags(text)).toBe(text);
  });

  it.each(PROSE_FIXTURES)("citeTagsToDocLinks: byteidentisch (ohne Quellen) – %s", (text) => {
    expect(citeTagsToDocLinks(text, [])).toBe(text);
  });

  it.each(PROSE_FIXTURES)("renderWithCites: Text-Knoten byteidentisch, keine Fußnoten – %s", (text) => {
    const { nodes, footnotes } = renderWithCites(text, SOURCES);
    expect(textOf(nodes)).toBe(text);
    expect(footnotes).toHaveLength(0);
  });

  // Das Vorfalls-Fixture (C3-Nachlauf, oben) bleibt von diesem Fix
  // unberührt: "(cite index=\"1\">" trägt weiterhin explizit "index=", die
  // STRIP_ROUND_OPEN_RE-Regel greift dort unverändert (siehe die 19
  // bestehenden Tests in diesem File).
});

// Nacharbeit Runde 4 (🔵 Finding E, Review-Fund): ein erstes, UNGESCHLOSSENES
// cite gefolgt von einem zweiten, geschlossenen cite ließ "nextOpen" bisher
// nur berechnen, wenn GAR KEIN "</cite>" existierte - lag ein "</cite>" (das
// eigentlich zum ZWEITEN Zitat gehört) VOR der eigentlichen Grenze, wurde es
// fälschlich dem ERSTEN zugeschlagen; das zweite Öffner-Tag blieb als
// Rohtext im ersten Zitat-Inhalt stecken, dessen Quelle wurde nie aufgelöst.
describe("Verschachtelte cites: erstes ungeschlossen, zweites geschlossen (Finding E, Nacharbeit Runde 4)", () => {
  const THREE_SOURCES = [
    { url: "https://a.example/quelle-eins", title: "Quelle Eins" },
    { url: "https://b.example/ungenutzt", title: "Quelle Zwei (ungenutzt)" },
    { url: "https://c.example/quelle-drei", title: "Quelle Drei" },
  ];
  const NESTED_TEXT = 'A (cite index="1">eins (cite index="3">drei</cite> Rest.';

  it("renderWithCites: BEIDE Quellen werden Fußnoten (1 und 3), keine wird verschluckt", () => {
    const { nodes, footnotes } = renderWithCites(NESTED_TEXT, THREE_SOURCES);
    expect(textOf(nodes)).toBe("A eins drei Rest.");
    expect(footnotes).toHaveLength(2);
    expect(footnotes[0]).toMatchObject({ num: 1, url: "https://a.example/quelle-eins" });
    expect(footnotes[1]).toMatchObject({ num: 2, url: "https://c.example/quelle-drei" });
    expect(sups(nodes)).toHaveLength(2);
  });

  it("Regressionsschutz: der Text-Knoten VOR der ersten Fußnote enthält NICHT 'drei' (zweite Quelle nicht verschluckt)", () => {
    const { nodes } = renderWithCites(NESTED_TEXT, THREE_SOURCES);
    const firstSupIdx = nodes.findIndex((n) => n && n.type === "sup");
    expect(firstSupIdx).toBeGreaterThan(-1);
    const textBeforeFirstSup = nodes.slice(0, firstSupIdx).filter((n) => typeof n === "string").join("");
    expect(textBeforeFirstSup).toContain("eins");
    expect(textBeforeFirstSup).not.toContain("drei");
  });

  it("citeTagsToDocLinks: beide Quellen als [0](url), keine verschluckt", () => {
    const out = citeTagsToDocLinks(NESTED_TEXT, THREE_SOURCES);
    expect(out).not.toMatch(/[<(]cite/);
    expect(out).toContain("eins[0](https://a.example/quelle-eins)");
    expect(out).toContain("drei[0](https://c.example/quelle-drei)");
    expect((out.match(/\[0\]/g) || []).length).toBe(2);
  });
});

// Nacharbeit Runde 5 (🟡 N1, Review-Fund): OPEN_RE war für die RUNDE
// Öffner-Variante bisher lax (ein gemeinsames "[^>]*" für BEIDE
// Öffner-Zeichen, siehe Kopfkommentar in citations.jsx) und lief bis zum
// NÄCHSTEN ">" irgendwo im restlichen Fließtext - ein Modell-Typo mit
// strayer ")" direkt nach dem index-Attribut fraß dadurch Dokumenttext bis
// zu einem völlig unbeteiligten ">" (Blockquote-Zeichen ODER
// Vergleichszeichen). renderWithCites/citeTagsToDocLinks nutzen OPEN_RE
// DIREKT (nicht die bereits in Runde 4 geschärfte STRIP_ROUND_OPEN_RE) - der
// Runde-4-Fix deckte deshalb nur stripCiteTags ab. Seit Runde 5 ist die
// runde Variante in OPEN_RE selbst genauso streng: ein solches
// verstümmeltes Tag matcht gar nicht mehr und bleibt komplett unangetastet
// (byte-identisch in allen drei Funktionen, keine Fußnote).
describe("OPEN_RE-Härtung der runden Variante: verstümmeltes Tag bleibt unangetastet (Finding N1, Nacharbeit Runde 5)", () => {
  const N1_SOURCES = [
    { url: "https://a.example/turm", title: "Quelle A" },
    { url: "https://b.example/turm", title: "Quelle B" },
  ];
  const N1_PROBES = [
    // stray ")" direkt nach index="1", danach folgt normaler Text, dann ein
    // Blockquote-"> " in einer NEUEN Zeile - verschluckte bisher alles
    // dazwischen bis zu diesem ">".
    'Der Turm ist (cite index="1") 330 Meter hoch.\n> Zitat danach',
    // stray ")" direkt nach index="1", danach ein Vergleichszeichen "3 > 2"
    // im SELBEN Satz - verschluckte bisher den Rest bis dorthin.
    'Wert (cite index="1")330 Meter. 3 > 2 gilt.',
    // Kombinierte Variante aus dem Finding-Text: stray ")" + Zeilenumbruch +
    // Blockquote direkt danach, ohne weiteren Text dazwischen.
    '(cite index="1") 330 Meter\n> Zitat',
  ];

  it.each(N1_PROBES)("stripCiteTags: byteidentisch – %s", (text) => {
    expect(stripCiteTags(text)).toBe(text);
  });

  it.each(N1_PROBES)("citeTagsToDocLinks: byteidentisch – %s", (text) => {
    expect(citeTagsToDocLinks(text, N1_SOURCES)).toBe(text);
  });

  it.each(N1_PROBES)("renderWithCites: Text-Knoten byteidentisch, keine Fußnoten – %s", (text) => {
    const { nodes, footnotes } = renderWithCites(text, N1_SOURCES);
    expect(textOf(nodes)).toBe(text);
    expect(footnotes).toHaveLength(0);
  });

  // Regressionsschutz: das C3-Vorfalls-Fixture (wohlgeformtes rundes Tag,
  // ">" DIREKT hinter dem index-Attribut, siehe "Toleranz gegen
  // Klammer-Variante" oben) bleibt von der Verschärfung unberührt - das ist
  // bereits durch die 19+ bestehenden Tests in dieser Datei abgedeckt, hier
  // nur ein zusätzlicher, expliziter Beleg direkt neben den N1-Sonden.
  it("Regression: wohlgeformtes rundes Tag (direktes '>' nach index=) löst weiterhin eine Fußnote aus", () => {
    const { nodes, footnotes } = renderWithCites('Fakt (cite index="1">belegt</cite>.', N1_SOURCES);
    expect(textOf(nodes)).toBe("Fakt belegt.");
    expect(footnotes).toHaveLength(1);
  });
});

// v7.62 (DECISIONS #142): Modelle, die Suchtreffer per Code filtern, belegen
// Aussagen mit der Adresse statt mit der Position des Treffers.
describe("url-Form der Quellenmarken (citeUrlsToIndex)", () => {
  const HITS = [
    { url: "https://a.example/eins", title: "Eins" },
    { url: "https://b.example/zwei", title: "Zwei" },
  ];
  // Eine Marke um "x" mit dem gegebenen Attributwert, und ihre erwartete Übersetzung.
  const mark = (url) => '<cite url="' + url + '">x</cite>';
  const indexed = (index) => '<cite index="' + index + '">x</cite>';
  const resolve = (url, sources = HITS) => citeUrlsToIndex(mark(url), sources);
  const hit = (...urls) => urls.map((url) => ({ url, title: url }));

  it("ersetzt nur die Öffner, Text und Schluss-Tags bleiben Zeichen für Zeichen gleich", () => {
    const text =
      'Vor  <cite url="https://b.example/zwei">zwei & <b></cite>,\n> dann <cite url="https://a.example/eins">eins</cite> (Ende).';
    expect(citeUrlsToIndex(text, HITS)).toBe(
      'Vor  <cite index="2">zwei & <b></cite>,\n> dann <cite index="1">eins</cite> (Ende).'
    );
  });

  it.each([
    ["http statt https", "http://a.example/p", "https://a.example/p"],
    ["www. nur im Treffer", "https://a.example/p", "https://www.a.example/p"],
    ["www. nur in der Marke", "https://WWW.a.example/p", "https://a.example/p"],
    ["Schluss-Schrägstrich", "https://a.example/p/", "https://a.example/p"],
    ["Fragment", "https://a.example/p", "https://a.example/p#install"],
    ["&amp;", "https://a.example/p?a=1&amp;b=2", "https://a.example/p?a=1&b=2"],
    ["Großschreibung im Host", "https://A.Example/p", "https://a.example/p"],
    ["ohne Schema", "a.example/p", "https://a.example/p"],
    ["Umlaut dekodiert", "https://de.wikipedia.org/wiki/München", "https://de.wikipedia.org/wiki/M%C3%BCnchen"],
    ["kodierte Klammern", "https://en.wikipedia.org/wiki/Mercury_%28planet%29", "https://en.wikipedia.org/wiki/Mercury_(planet)"],
    ["kodiertes Plus", "https://a.example/C%2B%2B", "https://a.example/C++"],
    ["ungültige Folge, sonst normiert gleich", "http://a.example/M%FCnchen/", "https://a.example/M%FCnchen"],
  ])("normierter Vergleich: %s", (_name, written, listed) => {
    expect(resolve(written, hit("https://other.example/", listed))).toBe(indexed("2"));
  });

  it("der Pfad bleibt bei Groß-/Kleinschreibung unterscheidend", () => {
    expect(resolve("https://a.example/P", hit("https://a.example/p"))).toBe(indexed(""));
  });

  it("Abfrageparameter unterscheiden verschiedene Seiten", () => {
    const pages = hit("https://s.example/p?id=1", "https://s.example/p?id=2");
    expect(resolve("https://s.example/p?id=2", pages)).toBe(indexed("2"));
    expect(resolve("https://s.example/p?id=3", pages)).toBe(indexed(""));
    expect(resolve("https://s.example/p", pages)).toBe(indexed(""));
  });

  it("exakt gewinnt vor normiert, bei gleicher Adresse die erste Position", () => {
    const pages = hit("http://a.example/p", "https://a.example/p", "https://a.example/p");
    expect(resolve("https://a.example/p", pages)).toBe(indexed("2"));
    expect(resolve("http://a.example/p", pages)).toBe(indexed("1"));
    expect(resolve("https://a.example/p/", pages)).toBe(indexed("1"));
  });

  it.each([
    ["Leerzeichen", "https://b.example/zwei https://a.example/eins", "2,1"],
    ["Komma und Leerzeichen", "https://a.example/eins, https://b.example/zwei;", "1,2"],
    ["Komma ohne Leerzeichen", "https://a.example/eins,https://b.example/zwei", "1,2"],
    ["Semikolon ohne Leerzeichen", "https://a.example/eins;http://b.example/zwei", "1,2"],
    ["Zeilenumbruch", "https://a.example/eins\nhttps://b.example/zwei", "1,2"],
    ["bekannte und unbekannte", "https://nix.example/ https://b.example/zwei", "2"],
    ["Dublette", "https://a.example/eins http://a.example/eins/", "1"],
  ])("mehrere Adressen: %s", (_name, written, index) => {
    expect(resolve(written)).toBe(indexed(index));
  });

  it("ein Komma innerhalb einer Adresse trennt nicht", () => {
    const pages = hit("https://www.spiegel.de/a-1", "https://www.spiegel.de/a-1,2.html");
    expect(resolve("https://www.spiegel.de/a-1,2.html", pages)).toBe(indexed("2"));
  });

  it.each([
    ["unbekannt", "https://erfunden.example/", HITS],
    ["leer", "", [...HITS, { title: "ohne Adresse" }]],
    ["nur Schema", "https://", [{ title: "ohne Adresse" }]],
    ["javascript:", "javascript:alert(1)", HITS],
    ["leere Trefferliste", "https://a.example/eins", []],
    ["keine Trefferliste", "https://a.example/eins", undefined],
  ])('nicht auflösbar ergibt index="": %s', (_name, written, sources) => {
    expect(citeUrlsToIndex(mark(written), sources)).toBe(indexed(""));
  });

  it.each([
    ["einfache Anführungszeichen", "<cite url='https://b.example/zwei'>"],
    ["„deutsche“", "<cite url=„https://b.example/zwei“>"],
    ["“englische”", "<cite url=“https://b.example/zwei”>"],
    ["weiteres Attribut", '<cite url="https://b.example/zwei" title="Zwei">'],
    ["Großschreibung", '<CITE URL="https://b.example/zwei">'],
    ["rund", '(cite url="https://b.example/zwei">'],
  ])("Öffner-Variante: %s", (_name, opener) => {
    expect(citeUrlsToIndex("A " + opener + "x</cite> B", HITS)).toBe("A " + indexed("2") + " B");
  });

  it("ein Apostroph in der Adresse stört nicht", () => {
    const url = "https://en.wikipedia.org/wiki/Schrödinger's_cat";
    expect(resolve(url, hit(url))).toBe(indexed("1"));
  });

  it.each([
    '(cite url="https://a.example/") 330 Meter hoch.\n> Zitat danach',
    '(cite url="https://a.example/")330 Meter. 3 > 2 gilt.',
    '(cite url="https://a.example/" 330 Meter\n> Zitat',
  ])("verstümmeltes rundes Tag bleibt in allen Funktionen unangetastet – %s", (prose) => {
    expect(citeUrlsToIndex(prose, HITS)).toBe(prose);
    expect(stripCiteTags(prose)).toBe(prose);
    expect(citeTagsToDocLinks(prose, HITS)).toBe(prose);
  });

  it("der ganze Wert gewinnt vor dem Trennen: eine Adresse kann selbst \",http\" enthalten", () => {
    const inner = "https://a.example/go?to=x,https://b.example/zwei";
    expect(resolve(inner, [...HITS, ...hit(inner)])).toBe(indexed("3"));
    // ohne diesen Treffer wird weiter am Komma getrennt
    expect(resolve(inner)).toBe(indexed("2"));
  });

  it.each([
    ["index vor url", '<cite index="1" url="https://b.example/zwei">', "2"],
    ["index nach url", '<cite url="https://b.example/zwei" index="1">', "2"],
    ["rund", '(cite index="1" url="https://b.example/zwei">', "2"],
    ["unbekannte url", '<cite index="1" url="https://erfunden.example/">', ""],
  ])("trägt eine Marke index UND url, gilt die url: %s", (_name, opener, index) => {
    expect(citeUrlsToIndex(opener + "x</cite>", HITS)).toBe(indexed(index));
  });

  it("stripCiteTags entfernt die runde Form mit index und url auch bei Klammern in der Adresse", () => {
    expect(stripCiteTags('a (cite index="1" url="https://a.example/x_(y)">b</cite>')).toBe("a b");
  });

  it("bestehende index-Marken bleiben, auch neben url-Marken", () => {
    const text = '<cite index="7">alt</cite> (cite index="2">rund</cite> <cite url="https://a.example/eins">neu</cite>';
    expect(citeUrlsToIndex(text, HITS)).toBe(
      '<cite index="7">alt</cite> (cite index="2">rund</cite> <cite index="1">neu</cite>'
    );
  });

  it("lässt Nicht-Strings unangetastet", () => {
    expect(citeUrlsToIndex(null, HITS)).toBe(null);
    expect(citeUrlsToIndex(42, HITS)).toBe(42);
  });

  it("renderWithCites: Fußnoten tragen die Adresse aus der Trefferliste, nicht die aus dem Modelltext", () => {
    const text = 'A <cite url="http://www.b.example/zwei/#x">zwei</cite> B <cite url="https://erfunden.example/">frei</cite>.';
    const { nodes, footnotes } = renderWithCites(citeUrlsToIndex(text, HITS), HITS);
    expect(textOf(nodes)).toBe("A zwei B frei.");
    expect(footnotes).toEqual([{ num: 1, url: "https://b.example/zwei", title: "Zwei" }]);
    expect(sups(nodes).map((n) => n.props.children.props.href)).toEqual(["https://b.example/zwei"]);
  });

  it("citeTagsToDocLinks: [0](url) aus der Trefferliste, auch mit Klammern in der Adresse", () => {
    const pages = hit("https://en.wikipedia.org/wiki/Mercury_(planet)");
    const text = '- <cite url="https://en.wikipedia.org/wiki/Mercury_%28planet%29">Merkur</cite> ist klein';
    expect(citeTagsToDocLinks(text, pages)).toBe(
      "- Merkur[0](https://en.wikipedia.org/wiki/Mercury_(planet)) ist klein"
    );
  });

  it("citeTagsToDocLinks: unbekannte Adresse ergibt Text ohne Link", () => {
    expect(citeTagsToDocLinks(mark("https://erfunden.example/"), HITS)).toBe("x");
    expect(citeTagsToDocLinks(mark("javascript:alert(1)"), HITS)).toBe("x");
    expect(citeTagsToDocLinks(mark("https://a.example/eins"), undefined)).toBe("x");
  });

  it("citeTagsToDocLinks: Marke ohne Schluss-Tag, auch vor einer zweiten Marke", () => {
    expect(citeTagsToDocLinks('A <cite url="https://a.example/eins">eins.', HITS)).toBe(
      "A eins.[0](https://a.example/eins)"
    );
    expect(
      citeTagsToDocLinks(
        'A <cite url="https://a.example/eins">eins <cite url="https://b.example/zwei">zwei</cite> Rest',
        HITS
      )
    ).toBe("A eins[0](https://a.example/eins) zwei[0](https://b.example/zwei) Rest");
  });

  it("stripCiteTags entfernt beide url-Formen, der Text bleibt", () => {
    expect(
      stripCiteTags('a <cite url="https://a.example/">b</cite> (cite url="https://a.example/x_(y)">c(/cite> d')
    ).toBe("a b c d");
    const prose = "Das Feld (cite url fehlt) ist leer. 3 > 2.";
    expect(stripCiteTags(prose)).toBe(prose);
    expect(citeUrlsToIndex(prose, HITS)).toBe(prose);
  });

  it("viele nie geschlossene Öffner laufen nicht quadratisch", () => {
    const openers = [
      '<cite url="https://x.example/',
      "<cite url=„https://x.example/",
      '(cite url="https://x.example/" ',
      '<cite url="https://x.example/" ',
    ];
    const text = Array.from({ length: 1500 }, (_, i) => openers[i % openers.length].padEnd(40, "y")).join("");
    const start = performance.now();
    citeUrlsToIndex(text, HITS);
    citeTagsToDocLinks(text, HITS);
    stripCiteTags(text);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
