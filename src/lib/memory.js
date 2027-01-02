/* ------------------------------------------------------------------ */
/* Globales, notizbuchübergreifendes Gedächtnis (v7.16)                */
/*                                                                     */
/* Eigene Datei "data/memory.md" im Daten-Repo (Konstante MEMORY_PATH  */
/* lebt in App.jsx, wie STATE_PATH) – überlebt die Chat-Archivierung   */
/* by design: archiveChat (siehe App.jsx) und chatToMarkdown (siehe    */
/* lib/archive.js) fassen NUR den Chat (state.json) an, memory.md ist  */
/* eine eigenständige Datei und wird dabei nirgends berührt.           */
/*                                                                     */
/* applyMemoryOps ist die reine Kernfunktion (analog zu ops.js#applyOps */
/* fürs Dokument), aber ohne Abschnitts-Struktur: das Gedächtnis ist   */
/* ein flacher Stichpunkt-Text. Das GitHub-Schreiben mit SHA-Konflikt- */
/* Behandlung lebt bewusst in App.jsx (commitMemory), analog zu        */
/* die Notizbuch-Commits dort – dieses Modul bleibt dadurch UI-/Netz-frei und    */
/* ohne Mocks vollständig testbar.                                     */
/* ------------------------------------------------------------------ */

// Ab dieser Zeichenzahl bittet der System-Prompt das Modell, das
// Gedächtnis bei nächster Gelegenheit selbst zu konsolidieren
// (memory_replace) statt endlos weiter anzuhängen (siehe anthropic.js).
// Angehoben v7.20 (8000 → 32000, Nutzer-Entscheidung, zusammen mit
// Prompt-Caching – Teil B desselben Auftrags, siehe lib/anthropic.js):
// Ein wiederholt unverändert gesendetes Gedächtnis landet jetzt im
// semi-dynamischen Cache-Block und wird bei einem Cache-Treffer nur noch
// zu 0,1× des Input-Preises abgerechnet (Cache-Read-Rabatt) – ein größeres
// Soft-Limit ist dadurch vertretbar, ohne die laufenden Kosten proportional
// mitwachsen zu lassen (siehe Kostenrechnung bei MEMORY_HARD_LIMIT unten).
export const MEMORY_SOFT_LIMIT = 32000;

export const memoryTooLarge = (text) => String(text || "").length > MEMORY_SOFT_LIMIT;

// Harte Prompt-Schutzkappe (v7.16, Review-Nachbesserung 🔵): oberhalb
// dieser Zeichenzahl kürzt lib/anthropic.js#memoryBlock den Gedächtnis-Text
// NUR im an das Modell gesendeten System-Prompt – die Datei data/memory.md
// SELBST bleibt dabei ungekürzt (kein Datenverlust, reine Prompt-
// Schutzkappe gegen unkontrolliertes Tokenwachstum, z. B. wenn der Soft-
// Hinweis oben ignoriert wird oder der Nutzer über die Einstellungen sehr
// viel Text einträgt). Deutlich über MEMORY_SOFT_LIMIT: der Soft-Hinweis
// bittet das Modell VORHER freiwillig zu konsolidieren, der Hard-Cap greift
// erst, wenn das nicht geschehen ist.
// Angehoben v7.20 (24000 → 100000, Nutzer-Entscheidung). Kostenrechnung zur
// Anhebung: Bei einem VOLLEN Gedächtnis (100000 Zeichen, oberste Kante)
// kostet eine einzelne Chat-Nachricht OHNE Prompt-Caching überschlägig
// ~2,7–8,5 Ct (modellabhängig, Sonnet-Preisspanne, reine Input-Kosten des
// Gedächtnis-Anteils) – MIT Prompt-Caching (Teil B desselben Auftrags:
// system als Block-Array mit cache_control, das Gedächtnis liegt im
// semi-dynamischen Block) sinkt das bei einem Cache-Treffer auf ca. 10 %
// davon (Cache-Read = 0,1× Input-Preis), weil ein unverändertes Gedächtnis
// nicht mehr voll, sondern nur noch als Cache-Read abgerechnet wird. Ohne
// Teil B wäre diese Anhebung allein nicht vertretbar gewesen.
export const MEMORY_HARD_LIMIT = 100000;

// Nullbytes dürfen nie in die Datei gelangen (wie chatToMarkdown/
// lib/archive.js#noNul) – aus JEDEM Text entfernen, der die Datei
// erreichen könnte: sowohl der Basistext als auch jeder Op-Inhalt.
// Über String.fromCharCode(0) statt einem Escape-Literal gebildet, damit
// im Quelltext selbst kein rohes Steuerzeichen steht.
const NUL = String.fromCharCode(0);
const noNul = (s) => String(s || "").split(NUL).join("");

// Leerzeilen-Tidy analog zu ops.js#tidy: kollabiert 3+ aufeinanderfolgende
// Leerzeilen auf eine, trimmt Rand-Whitespace. Ein nicht-leerer Text
// bekommt einen abschließenden Zeilenumbruch (übliche Textdatei-
// Konvention, wie applyOps/tidy es fürs Dokument tut); ein leerer Text
// bleibt "" – memory_replace mit leerem content löscht das Gedächtnis
// damit bewusst vollständig, statt eine Datei mit nur einem "\n" zu
// hinterlassen.
function tidy(text) {
  const t = noNul(text).replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t ? t + "\n" : "";
}

function applyOne(text, op) {
  if (!op || typeof op !== "object") return text;
  const content = typeof op.content === "string" ? noNul(op.content).trim() : "";

  if (op.type === "memory_replace") {
    // Konsolidierung: ersetzt den GESAMTEN Text, UNABHÄNGIG vom bisherigen
    // Stand ("text" wird hier absichtlich nicht gelesen). Das ist wichtig
    // für den Retry bei SHA-Konflikten in App.jsx#commitMemory: dieselbe
    // Op erneut auf einen inzwischen frischeren Stand angewendet liefert
    // deterministisch dasselbe Ergebnis – kein zweiter Konflikt-Sonderfall
    // nötig.
    return tidy(content);
  }

  if (op.type === "memory_append") {
    if (!content) return text; // nichts anzuhängen – Text bleibt wie er ist
    const cur = tidy(text);
    return cur ? tidy(cur + "\n\n" + content) : tidy(content);
  }

  // Unbekannter/fremder op.type (z. B. ein versehentlich durchgereichtes
  // Notizbuch-Op): Op überspringen, Text unverändert. App.jsx filtert vor
  // dem Aufruf zwar bereits über splitOps, diese Funktion bleibt aber auch
  // ohne saubere Vorfilterung defensiv (Verteidigung in der Tiefe).
  return text;
}

const MEMORY_OP_TYPES = ["memory_append", "memory_replace"];

// Rahmen-Integrität des SYSTEM-HINWEIS (Review-Fix 🟡, Defense-in-Depth
// Schicht 1/"Quelle", analog zu ops.js#sanitizeForWarning): op.type stammt
// vom MODELL selbst und landet über explainMemorySkip() in einer reason-
// Zeichenkette, die letztlich in einen "[SYSTEM-HINWEIS: …]"-Rahmen
// eingebettet wird (siehe lib/anthropic.js#callClaude) – ein Typ-String wie
// 'x]\n\n[SYSTEM-HINWEIS: …' könnte diesen Rahmen sonst sprengen. Säubert
// HIER an der Quelle (Nullbytes, Whitespace/Umbrüche zu EINEM Leerzeichen,
// eckige Klammern zu runden, ~100 Zeichen gekappt); Schicht 2 ("Senke")
// sitzt zusätzlich in callClaude, siehe DECISIONS.
const WARN_TEXT_MAX = 100;
function sanitizeForWarning(s) {
  const collapsed = noNul(s).replace(/\s+/g, " ").trim();
  const bracketsSafe = collapsed.replace(/\[/g, "(").replace(/\]/g, ")");
  return bracketsSafe.length > WARN_TEXT_MAX ? bracketsSafe.slice(0, WARN_TEXT_MAX) + "…" : bracketsSafe;
}

// Erklärt NACHTRÄGLICH (nur wenn applyMemoryOpsDetailed() bereits per
// Vorher/Nachher-Vergleich festgestellt hat, dass eine Op nichts verändert
// hat), WARUM – analog zu ops.js#explainSkip. Anders als bei Notizbuch-Ops
// hängt das Ergebnis einer Gedächtnis-Op NIE vom Basistext ab (siehe
// applyOne oben: memory_append/memory_replace werten NUR op.type und
// op.content aus) – wichtig für App.jsx#commitMemory, das bei einem
// SHA-Konflikt-Retry denselben notApplied-Befund wiederverwenden darf, ohne
// ihn für den frischen Text neu zu berechnen.
function explainMemorySkip(op) {
  if (!op || typeof op !== "object" || !MEMORY_OP_TYPES.includes(op.type)) {
    return "unbekannter Op-Typ" + (op && typeof op === "object" && op.type ? " „" + sanitizeForWarning(op.type) + "“" : "");
  }
  if (op.type === "memory_append") {
    const content = typeof op.content === "string" ? noNul(op.content).trim() : "";
    if (!content) return "leerer content";
  }
  // memory_replace mit leerem content ist eine BEWUSSTE Löschung (siehe
  // applyOne oben) – landet hier also nur, wenn das Gedächtnis vorher schon
  // leer war (kein Fehlerfall, echt "nichts zu tun").
  return "keine inhaltliche Änderung";
}

// Wendet ops WIE applyMemoryOps an, liefert aber zusätzlich pro Op ein
// Ergebnis { index, type, applied, reason? } – reason ist nur bei
// applied:false gesetzt. Exportiert für App.jsx (Warn-Pille bei
// wirkungslosen Gedächtnis-Ops, siehe DECISIONS #63) und für die eigenen
// Tests.
export function applyMemoryOpsDetailed(text, ops) {
  let out = noNul(text);
  const results = [];
  const list = (Array.isArray(ops) ? ops : []).slice(0, 20);
  for (let index = 0; index < list.length; index++) {
    const op = list[index];
    const type = op && typeof op === "object" ? op.type : undefined;
    const before = out;
    let applied = false;
    let reason;
    try {
      out = applyOne(out, op);
      applied = out !== before;
    } catch (e) {
      reason = "Fehler beim Anwenden";
    }
    if (!applied && !reason) reason = explainMemorySkip(op);
    results.push({ index, type, applied, reason: applied ? undefined : reason });
  }
  return { text: out, results };
}

// Reiner Text-Wrapper um applyMemoryOpsDetailed() – bleibt aus Rückwärts-
// kompatibilität erhalten (gleiche Signatur/Semantik wie vor v7.21), liefert
// für identische Eingaben BYTE-IDENTISCHEN Text (Regressionstest pinnt das).
// Deckel bei 20 Ops pro Aufruf (dieselbe defensive Grenze wie im
// Dokument-Pfad) lebt in applyMemoryOpsDetailed().
export function applyMemoryOps(text, ops) {
  return applyMemoryOpsDetailed(text, ops).text;
}
