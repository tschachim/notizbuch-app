import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  BookOpen, Send, Pencil, X, Check, History, Download, Copy,
  RotateCcw, GitCommit, ChevronDown, Loader2, Upload, ImagePlus,
  Settings, AlertTriangle, StickyNote, Paperclip, Trash2, FileUp,
  ArrowUp, ArrowDown, Plus, ListTree, Archive, Info, Mic,
} from "lucide-react";

import { applyOpsDetailed, dispHead, PLACEHOLDER_LINE, stripInboxPlaceholder } from "./lib/ops.js";
// v7.54 (Verify-then-Commit-Gate, Turn-Atomarität, DECISIONS #112): die
// gesamte Entscheidungslogik (Phase 1-4, Verwerfungsregel, Override-Ops) lebt
// in src/lib/turn.js/verify.js (reine Funktionen, siehe dortige Kopf-
// kommentare) - App.jsx ruft sie nur noch auf und kümmert sich um I/O
// (Commit/Rendering), siehe send()/commitPlannedGroups()/applyRejectedTurn()
// unten.
import {
  evaluateTurn, buildRejectWarning, buildTurnDiagnosis, overrideOpsFor, mergeRetryMemoryOps, DESTRUCTIVE_OP_TYPES,
} from "./lib/turn.js";
import { verifyTurn, sanitizeDiagFragment } from "./lib/verify.js";
import { resolveMetaForDisplay, applyMetaResult, metaAfterError, bumpMetaCount, isStaleResponse } from "./lib/meta.js";
import { applyMemoryOps, applyMemoryOpsDetailed } from "./lib/memory.js";
import { diffLines, contextize } from "./lib/diff.js";
import { DocView, IMG_REF_RE, parseTree, renumberCitations, decodeBasicEntities } from "./lib/markdown.jsx";
import { linkifyFilePaths } from "./lib/filelinks.js";
import { taskIntent, applyTaskIntent, applyTaskIntents, taskCommitMessage } from "./lib/tasks.js";
import {
  prepareImage, newImgId, extForMime, mimeForName, dataUrlParts, blobToDataURL,
  makeNotebookIcon, uploadEditorImage,
} from "./lib/images.js";
import { MODELS, callClaude, POINTER_ONLY_RETRY_DIAGNOSIS, shouldRetryPointerOnly, normalizeModelId } from "./lib/anthropic.js";
import { buildFeedbackRequest, isNoFeedback, dedupeFeedbackParagraphs } from "./lib/feedback.js";
import { mergeQuickNotes, parseQuickNotesCache, serializeQuickNotesCache } from "./lib/quicknotes.js";
import {
  ShaConflictError, utf8ToB64, ghGetFile, ghGetBlob, ghListDir, ghPutFile,
  ghDeleteFile, ghListCommits, ghCommitMeta, ghCheckRepo, reconcileNotebooksWithRemote,
  truncateToCurrentIncarnation,
} from "./lib/github.js";
import {
  KNOWLEDGE_EXTS, knowledgeDir, safeFileName, extractPathFor, isExtractPath,
  extractText, fileToBase64,
} from "./lib/knowledge.js";
import { renderWithCites } from "./lib/citations.jsx";
import { renderMathText, expandMathInNodes } from "./lib/math.jsx";
import { expandFencedCodeInNodes } from "./lib/code.jsx";
import { chatToMarkdown, archiveBaseName, mergeChats } from "./lib/archive.js";
import { loadSettings, saveSettings, clearSettings } from "./lib/settings.js";
import { setLinkProviders, resolveProviderLinkTitles } from "./lib/linkProviders.jsx";
import { sanitizeAutocorrectConfig } from "./lib/autocorrect.js";
import { trimNoteBlock } from "./lib/textIndent.js";
import {
  createDictation, dictationStep, getDictationCtor, isDictationAvailable,
  pickDictationLang, queryMicPermission, resolveDictationError,
} from "./lib/dictation.js";
import { getAndroidBridge, openAndroidSettings, readSpeechPrefs } from "./lib/androidSpeech.js";
import SettingsDialog from "./components/SettingsDialog.jsx";
import AppUpdate from "./components/AppUpdate.jsx";
import DocEditor from "./components/DocEditor.jsx";
import QuickNotes from "./components/QuickNotes.jsx";

// Einzige Stelle für den Versions-Bump: Kopfzeile und Diagnose der
// Spracheingabe zeigen diese Konstante (tests/androidSpeech.test.js).
const APP_VERSION = "v7.66";

/* Geräte-lokale UI-Einstellungen (Spaltenbreiten, Schnellnotizen) */
const LAYOUT_KEY = "notizbuch:layout";
const QUICKNOTES_KEY = "notizbuch:quicknotes";

const loadLocal = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === "object" ? v : fallback;
  } catch (e) { return fallback; }
};

// Geräte-Einstellungen der Spracheingabe in der Android-App (DECISIONS #140,
// lib/androidSpeech.js). Der Zugriff auf localStorage kann werfen (gesperrter
// Speicher): dann null, readSpeechPrefs fällt auf die Standardwerte zurück.
const speechPrefsStorage = () => {
  try { return window.localStorage; } catch (e) { return null; }
};

// Schnellnotizen-Cache (v7.57.1, DECISIONS #119): Notizen UND die zugehörige
// Merge-Basis (siehe lib/quicknotes.js) werden IMMER als EIN Paar in einem
// einzigen setItem() geschrieben – sonst könnte ein zweiter Tab zwischen
// beiden Writes lesen und mit einer zur Basis nicht mehr passenden
// Notiz-Liste weiterarbeiten. loadQuickNotesCache()/saveQuickNotesCache()
// sind reine localStorage-Hüllen um die testbare Parse-/Serialisierungs-
// Logik in lib/quicknotes.js.
const loadQuickNotesCache = () => {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(QUICKNOTES_KEY)); } catch (e) { raw = null; }
  return parseQuickNotesCache(raw, ROOT_NB_ID);
};
const saveQuickNotesCache = (notes, base) => {
  try { localStorage.setItem(QUICKNOTES_KEY, JSON.stringify(serializeQuickNotesCache(notes, base))); }
  catch (e) { /* Speicher voll o. ä. – Cache bleibt eben stehen */ }
};

// Mikrofon-Knopf am Chat-Eingabefeld (v7.59, DECISIONS #139): Klassen und
// Titel je Diktat-Zustand. Die Klassen stehen als VOLLSTÄNDIGE Literale hier
// (nie zusammengesetzt), damit der Tailwind-Scanner sie findet. "starting"
// pulsiert bewusst NICHT: dort ist evtl. noch der Berechtigungsdialog offen,
// und pulsierendes Rot soll "jetzt sprechen" heißen.
// v7.63 (DECISIONS #145): alle drei Knöpfe der Eingabezeile sind fest
// 40×40 px, damit kein Zustandswechsel einen Nachbarn verschiebt. Der Rahmen
// um den Mikrofon-Knopf ist im Ruhezustand durchsichtig.
const COMPOSER_BTN_CLASS = "w-10 h-10 shrink-0 flex items-center justify-center rounded-full ";
const DICT_BTN_CLASS = {
  idle: "border border-transparent text-slate-600 hover:bg-slate-100",
  starting: "border border-rose-300 bg-rose-50 text-rose-600",
  listening: "border border-rose-600 bg-rose-600 text-white motion-safe:animate-pulse",
  stopping: "border border-rose-600 bg-rose-600 text-white opacity-60",
};
// Maße, die das Chat-Textfeld und sein unsichtbarer Zwilling (liegt darunter
// und gibt die Höhe vor) GEMEINSAM haben müssen: weicht eines ab, bricht der
// Zwilling anders um als das Feld.
const COMPOSER_TEXT_CLASS = "px-1 py-2.5 text-sm ";
const DICT_TITLE = {
  idle: "Diktieren (Spracherkennung des Browsers, wird an den Text angehängt)",
  starting: "Mikrofon startet … – antippen bricht ab",
  listening: "Diktat beenden",
  stopping: "Diktat wird abgeschlossen …",
};

/* ---------- Multi-Notizbuch-Helfer ---------- */
// Das Root-Notizbuch bleibt aus Kompatibilität die Datei wissensbasis.md;
// alle weiteren liegen unter notizbuecher/<slug>.md. Der Name eines
// Notizbuchs ist seine H1-Titelzeile – die Datei ist die einzige Wahrheit,
// state.json cached nur das aktive Notizbuch.
const ROOT_NB_ID = "wissensbasis";

const slugify = (name) =>
  String(name).toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  || "notizbuch";

const nameFromDoc = (text, fallbackSlug) => {
  const m = /^#\s+(.+)/.exec(String(text || "").split("\n")[0]);
  if (m) return m[1].trim();
  // Fehlende H1: Slug lesbar aufbereiten („koch-rezepte“ → „Koch Rezepte“)
  return String(fallbackSlug)
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
};

// Exportiert (v7.22.1, Re-Review): tests/docEditorPlaceholder.test.jsx
// braucht das ECHTE Anlage-Template, um den Editor-Roundtrip-Beleg gegen den
// tatsächlichen Ausgangszustand statt gegen eine nachgebaute Zeichenkette zu
// führen.
export const initialDocFor = (name) =>
  "# " + name + "\n\n## Inbox\n\n" + PLACEHOLDER_LINE + "\n";

/* ------------------------------------------------------------------ */
/* URL-Vorbelegung Owner/Repo + Sicherheits-Härtung (v7.30)             */
/* Nutzer-Schmerzpunkt: Das Browser-Pane verliert regelmäßig localStorage, */
/* alle vier Verbindungsfelder müssen dann neu eingetippt werden. Owner/  */
/* Repo sind NICHT sensibel – beide stehen ohnehin offen in jeder         */
/* öffentlichen GitHub-URL (github.com/<owner>/<repo>) – deshalb als      */
/* Bequemlichkeits-Vorbelegung per Query-Parameter erlaubt (Nutzer kann   */
/* sie jederzeit überschreiben). PAT/API-Key dagegen NIEMALS aus der URL  */
/* – siehe findSensitiveUrlParams unten und DECISIONS.                   */
/* ------------------------------------------------------------------ */

const GH_NAME_RE = /^[A-Za-z0-9._-]+$/;
const CONNECT_PREFILL_MAX_LEN = 100;

// Defensive Säuberung EINES Feldwerts: trim, Länge <= 100, nur GitHub-
// namenssichere Zeichen (Buchstaben/Ziffern/Punkt/Unterstrich/Bindestrich –
// deckt reguläre Owner-/Repo-Namen ab). Unpassende Werte liefern null
// (still ignorieren, KEIN Fehler-Banner für einen kaputten/manipulierten
// Query-Parameter).
function sanitizeGhName(raw) {
  const v = String(raw || "").trim();
  if (!v || v.length > CONNECT_PREFILL_MAX_LEN || !GH_NAME_RE.test(v)) return null;
  return v;
}

// Liest ?owner=…&repo=… aus einem Such-String (window.location.search) und
// liefert { owner, repo } NUR wenn BEIDE Felder gültig sind – ein
// Teil-Prefill mit nur einem gesetzten Feld wäre eher verwirrend als
// hilfreich (der Nutzer müsste trotzdem nachdenken, was fehlt), deshalb
// bewusst alles-oder-nichts. Reine Funktion, exportiert für Tests und für
// den App.jsx-Prefill-State (siehe dort: initial={settings || connectPrefill}
// am SettingsDialog – "settings" gewinnt IMMER, sobald eine Verbindung
// besteht, die URL-Parameter werden dann schlicht nie ausgewertet).
export function parseConnectPrefill(search) {
  const params = new URLSearchParams(search || "");
  const owner = sanitizeGhName(params.get("owner"));
  const repo = sanitizeGhName(params.get("repo"));
  if (!owner || !repo) return null;
  return { owner, repo };
}

// Sicherheits-Härtung (v7.30, siehe DECISIONS): Zugangsdaten gehören NIE in
// URLs (landen in Browser-Verlauf, Server-Logs, Referrer-Headern, versehentlich
// geteilten Links). Diese Liste erkennt gängige Namen für Zugangsdaten-
// Parameter – werden sie in der URL gefunden, liest die App sie NIE aus
// (parseConnectPrefill oben kennt ausschließlich "owner"/"repo"), sondern
// entfernt sie aus der SICHTBAREN Adresse (siehe stripUrlParams/App-Mount-
// Effekt weiter unten) und warnt in der Konsole. Exakter, case-insensitiver
// Schlüsselvergleich (kein Teilstring-Match) – vermeidet false positives bei
// zufällig ähnlich benannten, aber harmlosen künftigen Parametern (z. B.
// "keyword").
// Re-Review-Ergänzung (🔵, v7.30): weitere gängige Zugangsdaten-Parameter-
// Namen, damit auch sie aus der sichtbaren Adresse entfernt/gemeldet werden
// (reine Defense-in-Depth der kosmetischen Säuberung – der Sicherheitskern
// ist die strukturelle owner/repo-Beschränkung in parseConnectPrefill).
const SENSITIVE_URL_PARAM_KEYS = [
  "pat", "apikey", "api_key", "token", "access_token", "key", "secret", "password",
  "auth", "authorization", "bearer", "credentials", "client_secret",
  "refresh_token", "id_token", "passwd", "pwd", "sig", "signature",
];

// Reine Funktion, exportiert für Tests: liefert die Liste der TATSÄCHLICH in
// search vorhandenen sensiblen Parameter-Schlüssel (Original-Schreibweise,
// nicht lowercased – wird 1:1 zum Entfernen aus der URL UND für die
// Warnmeldung verwendet).
export function findSensitiveUrlParams(search) {
  const params = new URLSearchParams(search || "");
  const found = [];
  for (const k of params.keys()) {
    const lower = k.toLowerCase();
    // Zusätzlich zur exakten Liste eine ENDUNGS-Prüfung (v7.43,
    // Review-Fund): Die Link-Provider-Felder heißen seit den
    // Passwortmanager-Formularen "link-provider-<typ>-pat" bzw.
    // "-token"/"-key"/"-secret"/"-password". Ruft eine Manager-Erweiterung
    // HTMLFormElement.submit() direkt auf (umgeht onSubmit/preventDefault),
    // landen sie unter GENAU diesen Namen in der URL – die exakte Liste
    // oben würde sie nicht erkennen. Nur "-"-getrennte Endungen, damit
    // harmlose Namen wie "keyword" oder "update" weiterhin durchfallen.
    const suffixHit = /-(pat|token|key|apikey|api_key|secret|password|auth|credentials)$/.test(lower);
    if ((SENSITIVE_URL_PARAM_KEYS.includes(lower) || suffixHit) && !found.includes(k)) found.push(k);
  }
  return found;
}

// "Bereits verbundene Sitzungen ignorieren die Parameter" als eigene,
// testbare Entscheidung (v7.30): settings gewinnt IMMER, sobald eine
// Verbindung besteht (settings !== null – lib/settings.js#loadSettings
// liefert ausschließlich ein VOLLSTÄNDIGES {owner,repo,pat,apiKey}-Objekt
// oder null, nie einen Zwischenzustand) – der URL-Prefill kommt NUR zum
// Zug, solange settings null ist (unverbunden), und auch dann nur, wenn er
// selbst gültig ist (sonst null, siehe parseConnectPrefill). Reine
// Funktion, exportiert für Tests UND tatsächlich von der SettingsDialog-
// initial-Prop verwendet (siehe unten) – kein Test-Doppelgänger neben der
// echten Verdrahtung.
export function resolveConnectDialogInitial(settings, connectPrefill) {
  return settings || connectPrefill || null;
}

// Entfernt die genannten Query-Parameter aus der SICHTBAREN Browser-Adresse
// (history.replaceState – kein Reload, kein neuer Verlaufseintrag). Reine
// DOM-Nebenwirkung (deshalb nicht exportiert/nicht "rein") – WELCHE
// Parameter betroffen sind, entscheiden die reinen Funktionen oben. Try/
// catch: URL-API-Eigenheiten (z. B. exotische Embed-Kontexte ohne
// window.location) dürfen die App nie stören, das ist reine Kosmetik.
function stripUrlParams(keys) {
  if (!keys || !keys.length || typeof window === "undefined" || !window.location) return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const k of keys) {
      if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; }
    }
    if (changed) {
      window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
    }
  } catch (e) { /* rein kosmetisch – niemals die App stören */ }
}

/* ------------------------------------------------------------------ */
/* Konstanten (aus der Referenz-App übernommen)                        */
/* ------------------------------------------------------------------ */

const DOC_PATH = "wissensbasis.md";
const STATE_PATH = "data/state.json";
// v7.57.1 (DECISIONS #119, Probe P7): maxWait für den state.json-Debounce –
// ab dieser Wartezeit seit der ERSTEN ungespeicherten Änderung wird sofort
// geschrieben, auch wenn der 2,5-s-Debounce durch Dauertippen (Pausen
// darunter) immer wieder neu gestartet würde.
const STATE_MAX_WAIT = 10000;
const OLD_HISTORY_PATH = "data/alt-historie.json";
// Globales, notizbuchübergreifendes Gedächtnis (v7.16, Nutzerwunsch): eigene
// Datei, unabhängig von state.json – überlebt dadurch by design die
// Chat-Archivierung (archiveChat leert nur state.json, siehe dort). Details
// zur Anwendung der Ops in lib/memory.js.
const MEMORY_PATH = "data/memory.md";

const INITIAL_DOC = "# Wissensbasis\n\n## Inbox\n\n" + PLACEHOLDER_LINE + "\n";

const WELCOME = {
  role: "assistant",
  ts: 0,
  text:
    "Hallo! Ich bin dein Notizbuch. Erzähl mir einfach, was du festhalten willst – " +
    "ich trage es rechts strukturiert in die Wissensbasis ein, ordne es bestehenden Themen zu " +
    "und melde mich, wenn mir Verbindungen, Widersprüche oder offene Punkte auffallen. " +
    "Du kannst auch Screenshots einfügen (einfügen oder über „+“) – ich analysiere sie und " +
    "lege sie mit Titel und Beschreibung im Dokument ab.",
};

/* ------------------------------------------------------------------ */
/* Format-Helfer                                                       */
/* ------------------------------------------------------------------ */

const fmtTime = (ts) =>
  new Date(ts).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

// Exportiert (v7.55.1): tests/appOps.test.js pinnt buildRestoreInfo() gegen
// GENAU dieses Format, statt es im Test zu duplizieren (ein zweiter,
// potenziell abweichender Formatierungspfad wäre ein Pflegerisiko).
export const fmtStamp = (ts) =>
  new Date(ts).toLocaleString("de-DE", {
    day: "2-digit", month: "2-digit", year: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });

// collapsedAll: { notizbuchId: { sectionKey: true } }
// order: Notizbuch-IDs in Dropdown-Reihenfolge (Admin-Seite)
// quicknotes: { notizbuchId: [{ id, text, x, y, w, h }] } – wandert mit
// autocorrect: { enabled, categories:{id:bool}, custom:[{trigger,replacement}] }
// (v7.25, Nutzerwunsch "natürlich global gespeichert" – siehe lib/
// autocorrect.js-Kopfkommentar) – geräteübergreifend über das Daten-Repo
// synchronisiert, weil sie KEINE Zugangsdaten enthält (anders als
// linkProviders, siehe unten). sanitizeAutocorrectConfig läuft HIER
// nochmal defensiv (Defense-in-Depth wie bei linkProviders/
// sanitizeLinkProviders), falls der Aufrufer einen ungeprüften Zustand
// hereinreicht.
//
// SICHERHEIT (v7.9, Link-Provider): Diese Funktion nimmt bewusst NUR die
// sieben Parameter unten entgegen – "settings" (owner/repo/pat/apiKey UND
// die Link-Provider samt PAT/E-Mail) wird ihr NIE übergeben. Das ist
// keine zusätzliche Filterung, sondern strukturell: settings lebt
// ausschließlich in settingsRef/localStorage (siehe lib/settings.js) und
// hat schlicht keinen Pfad in dieses JSON. Exportiert, damit ein Test
// (tests/linkProviders.test.jsx) mit einem realitätsnah befüllten Zustand
// prüfen kann, dass kein Provider-PAT jemals in state.json landen kann –
// bei jeder künftigen Änderung an dieser Funktion soll ein Reviewer diesen
// Kommentar UND den Test sehen, bevor er versehentlich ein settings-Objekt
// hier mit hineinzieht.
export const serializeState = (chat, model, collapsedAll, active, order, quicknotes, autocorrect) =>
  JSON.stringify(
    {
      v: 2, active: active || ROOT_NB_ID, chat, model,
      collapsed: collapsedAll || {}, order: order || [], quicknotes: quicknotes || {},
      autocorrect: sanitizeAutocorrectConfig(autocorrect),
    },
    null, 2
  );

// Ops aus der Modellantwort in zwei Gruppen aufteilen (v7.16, globales
// Gedächtnis): memory_* wirken auf das notizbuchübergreifende Gedächtnis
// (eigene Datei/eigener Commit, siehe commitMemory), alles andere bleibt
// der bisherige Notizbuch-Pfad (applyOpsDetailed). Reihenfolge INNERHALB
// jeder Gruppe bleibt erhalten – nur die Gruppenzugehörigkeit ändert sich.
// Reine Funktion, exportiert für tests/memory.test.js (bzw. wo sinnvoll),
// analog zum serializeState-Exportmuster oben.
export function splitOps(ops) {
  const memoryOps = [];
  const notebookOps = [];
  for (const op of Array.isArray(ops) ? ops : []) {
    if (op && typeof op.type === "string" && op.type.startsWith("memory_")) memoryOps.push(op);
    else notebookOps.push(op);
  }
  return { memoryOps, notebookOps };
}

// Rahmen-Integrität des SYSTEM-HINWEIS (Review-Fix 🟡, Ergänzung/Schicht 1b
// "Quelle"): applyOpsDetailed()/applyMemoryOpsDetailed() liefern type/heading
// UNGEFILTERT aus der Modellantwort (results[].type ist z. B. NICHT auf die
// bekannten Op-Typen beschränkt – ein erfundener op.type landet 1:1 in
// results[].type, siehe ops.js#applyOpsDetailed). explainSkip/
// explainMemorySkip säubern bereits den reason-Text, NICHT aber diese beiden
// separat eingebetteten Felder – ohne Säuberung HIER könnte ein bösartiger
// type/heading/notebook-String den späteren "[SYSTEM-HINWEIS: …]"-Rahmen in
// lib/anthropic.js#callClaude erreichen. Schicht 2 ("Senke", callClaude)
// neutralisiert den kompletten m.warning-String zusätzlich als Sicherheitsnetz
// für genau solche – auch künftig denkbare – vergessenen Einbettungsstellen;
// diese Funktion soll sich aber nicht ALLEIN auf die Senke verlassen.
const WARN_LABEL_MAX = 100;
function sanitizeWarnLabel(s) {
  const collapsed = String(s || "").replace(/\s+/g, " ").trim();
  const bracketsSafe = collapsed.replace(/\[/g, "(").replace(/\]/g, ")");
  return bracketsSafe.length > WARN_LABEL_MAX ? bracketsSafe.slice(0, WARN_LABEL_MAX) + "…" : bracketsSafe;
}

// Gemeinsamer Baustein für buildOpsWarning (⚠️, NICHT angewendete Ops) UND
// das neue buildOpsInfo (v7.52, ℹ️-Kanal, DECISIONS #106: ANGEWENDETE Ops mit
// lesenswertem Nebeneffekt – Kollisions-Umleitung/implizite Kapitel-/
// Abschnitts-Anlage, siehe ops.js#explainNote) – IDENTISCHE Label-/
// Sanitisierungs-Logik für beide Kanäle (DRY, kein zweiter, potenziell
// abweichender Formatierungspfad), NUR das Präfix ("label") unterscheidet
// die beiden dünnen Exporte unten. "items": flache Liste von { type?,
// heading?, notebook?, reason }; reason trägt bei buildOpsWarning den
// Skip-Grund (aus applyOpsDetailed()/applyMemoryOpsDetailed(), NICHT
// angewendete Ops), bei buildOpsInfo den Note-Text (nur ANGEWENDETE Ops mit
// gesetztem note, siehe send()). Liefert null, wenn nichts zu melden ist
// (keine Pille wird dann gerendert). Reine Funktion.
function describeOpItems(items, label) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && it.reason);
  if (!list.length) return null;
  const describe = (it) => {
    if (!it.type) return it.reason; // bare Hinweis ohne konkrete Op
    const opLabel = sanitizeWarnLabel(it.type) + (it.heading ? ' „' + sanitizeWarnLabel(it.heading) + '“' : "");
    const where = it.notebook ? " in „" + sanitizeWarnLabel(it.notebook) + "“" : "";
    return opLabel + where + " (" + it.reason + ")";
  };
  if (list.length === 1) return label + ": " + describe(list[0]);
  return label + ":\n" + list.map((it) => "– " + describe(it)).join("\n");
}

// Baut den Text einer ⚠️-Warn-Pille aus den NICHT angewendeten Ops eines
// Turns (v7.21, Ops-Zuverlässigkeit – siehe DECISIONS #63: das Modell kann
// bisher ohne jede Rückmeldung eine Änderung ankündigen, die stillschweigend
// wirkungslos bleibt). Bündelt MEHRERE nicht angewendete Ops in EINER Pille
// (Auftrag) statt vieler einzelner. Präfix UNVERÄNDERT seit v7.21 (siehe
// tests/appOps.test.js-Pins) – reiner Wrapper um describeOpItems() seit
// v7.52. Reine Funktion, exportiert für tests/appOps.test.js.
export function buildOpsWarning(items) {
  return describeOpItems(items, "⚠️ Nicht angewendet");
}

// v7.52 (ℹ️-Kanal, Live-Vorfall "KPIs"-Duplikat, DECISIONS #106): Pendant zu
// buildOpsWarning für ANGEWENDETE Ops, die aber NICHT wörtlich umgesetzt
// wurden (Kollisions-Umleitung in einen Kapitel-Freitext, implizite Kapitel-/
// Abschnitts-Anlage – siehe ops.js#explainNote/entryScope) – vorher lief so
// eine Op "erfolgreich" (applied:true) OHNE jede sichtbare Meldung (genau der
// Live-Vorfall: ein redundantes "## KPIs"-Duplikat entstand unbemerkt).
// Eigenes Feld (App.jsx#send: m.opsInfo statt m.info – "info" ist bereits als
// BOOLEAN Flag für die separate System-Pillen-Nachricht "Notizbuch manuell
// bearbeitet" vergeben, siehe chat.map/archive.js; ein String hier würde
// diesen bestehenden Rendering-/Archiv-Zweig kollidieren und eine normale
// Assistent-Antwort fälschlich als bloße graue System-Pille ohne Text/
// Commit/Warnung darstellen) – rein additiv, kein bestehendes Verhalten
// geändert.
export function buildOpsInfo(items) {
  return describeOpItems(items, "ℹ️ Hinweis");
}

// v7.55 (B2, In-Turn-Retry, DECISIONS #113): dezenter Hinweis, wenn der
// In-Turn-Retry (send()#planForOps/retryWith, siehe unten) die Antwort
// dieses Turns bereits automatisch nachgebessert hat – EIGENER Builder statt
// eines describeOpItems()-Items ohne "type", weil der feste Wortlaut
// "Automatisch nachgebessert" (anders als buildOpsInfo/buildOpsWarning) NIE
// mit "ℹ️ Hinweis" bzw. "⚠️ Nicht angewendet" beginnen soll – der Nutzer
// soll auf den ersten Blick sehen, dass hier NICHT wieder eine übersprungene
// Op gemeint ist, sondern eine bereits erfolgreich korrigierte Antwort.
// Reine Funktion (kein State-Zugriff), sanitizeWarnLabel() schützt wie bei
// den übrigen Kanälen vor Klammer-/Zeilenumbruch-Injection Richtung des
// "[SYSTEM-HINWEIS: …]"-Rahmens (anthropic.js#callClaude). Liefert null bei
// leerem/fehlendem reason (kein Retry gelaufen), damit [...].filter(Boolean)
// an den Aufrufstellen sauber greift.
export function buildRetryInfo(reason) {
  const r = String(reason || "").trim();
  return r ? "ℹ️ Automatisch nachgebessert: " + sanitizeWarnLabel(r) : null;
}

// v7.55.1 (E2E-Fall C32 🟡, Review-Fix Runde 1, DECISIONS #113 „Abschluss vor
// Commit“): reiner Wortlaut-Builder für die restore()-Info-Pille (analog
// buildRetryInfo oben) – exportiert für tests/appOps.test.js. Live-Befund:
// nach einer Historie-Wiederherstellung (App.jsx#restore, committet den
// alten Stand als NEUEN Commit) glaubte das Modell seiner EIGENEN früheren
// Chat-Aussage ("Kapitel X wurde im vorherigen Schritt entfernt") mehr als
// dem tatsächlichen, bereits korrekten Dokumentstand – obwohl docCache/der
// Prompt längst den wiederhergestellten Stand zeigten. sanitizeWarnLabel()
// NICHT nötig: anders als buildOpsInfo/buildOpsWarning/buildRetryInfo landet
// dieser Text NICHT in einem "[SYSTEM-HINWEIS: …]"-Rahmen (siehe restore()
// unten), sondern als GEWÖHNLICHER Nachrichtentext wie bei der bestehenden
// "manuell bearbeitet"-Pille (requestFeedback oben) – dieselbe, dort bereits
// akzeptierte Konvention. name/ts kommen aus App-State (Notizbuchname/
// Zeitstempel des wiederhergestellten Eintrags), nicht aus Modellantworten.
export function buildRestoreInfo(name, ts) {
  // Review-Fix (🔵 2, DECISIONS #113 Abschluss-Delta): "aktuelle" statt
  // "oben" – die Pille erscheint IMMER im Chat (linke Spalte), "oben"
  // bezog sich implizit auf den Dokumentbereich, der auf Mobilgeräten (nur
  // EINE sichtbare Spalte, siehe "Mobiler Umschalter" oben) zum Zeitpunkt
  // der Pille oft gar nicht sichtbar/"oben" ist – "aktuelle" ist layout-
  // unabhängig eindeutig.
  return "Notizbuch „" + name + "“: Stand vom " + fmtStamp(ts) +
    " wiederhergestellt – der aktuelle Dokumentstand ist maßgeblich, frühere Chat-Aussagen dazu sind überholt.";
}

// v7.57 Review-Fix (Runde 2, gelb, DECISIONS #117): reiner Text-Builder für
// die Fehler-Pille nach einem gescheiterten Chat-Turn (send()#catch weiter
// unten) – ausgelagert, weil der bisherige feste Anhängetext bei einer
// Sicherheits-Ablehnung (anthropic.js#callClaude wirft dann mit
// `e.refusal === true`, siehe dort) zwei Probleme hatte: (1) refusalMessage()
// endete selbst mit einem Satzpunkt, zusammen mit dem hier angehängten "."
// entstand ein doppelter Punkt ("…Sonnet 5).. Deine Nachricht…"); (2) der
// Rat "sende sie einfach noch einmal" widerspricht der API-Doku ("Denselben
// Request erneut senden hilft nicht") UND refusalMessage()s eigenem Rat
// ("Bitte anders formulieren oder ein anderes Modell wählen"). Für alle
// ANDEREN Fehler (Netzwerk, Format, API-Fehler, …) bleibt der bisherige
// Wortlaut Byte für Byte unverändert. Reine Funktion (kein State-Zugriff),
// exportiert für tests/appOps.test.js.
export function buildSendErrorText(e) {
  const msg = (e && typeof e.message === "string" && e.message) || "unbekannter Fehler";
  // Review-Fix (Runde 3, blau/optional, DECISIONS #117): bei einer refusal
  // nennt refusalMessage() (in "msg" bereits enthalten) bereits den
  // vollständigen Rat ("Bitte anders formulieren oder ein anderes Modell
  // wählen (z. B. …)") – ein hier zusätzlich angehängter, gleichlautender
  // Hinweis wäre eine Wiederholung. Nacharbeit (Runde 4): das dort genannte
  // Beispielmodell ist NICHT immer dasselbe – refusalMessage() nennt IMMER
  // ein ANDERES Modell als das gerade abgelehnte (Opus 5.6, wenn Sonnet 5.6
  // selbst abgelehnt hat, sonst Sonnet 5.6), siehe dort. Für alle
  // ANDEREN Fehler bleibt der bisherige Wortlaut Byte für Byte unverändert.
  if (e && e.refusal) {
    return "Anfrage fehlgeschlagen: " + msg + ". Deine Nachricht steht wieder im Eingabefeld.";
  }
  return "Anfrage fehlgeschlagen: " + msg + ". Deine Nachricht steht wieder im Eingabefeld – sende sie einfach noch einmal.";
}

/* ------------------------------------------------------------------ */
/* Override-Wortlaute (v7.54, Verify-then-Commit-Gate, DECISIONS #112)  */
/* Reine Builder-Funktionen (wie buildOpsWarning/buildOpsInfo oben) für  */
/* den Override-Knopf/die Override-Pille eines verworfenen Turns – die   */
/* Entscheidungslogik selbst (rejected/reasons/finalOps) liegt in         */
/* turn.js#evaluateTurn/overrideOpsFor, hier nur noch die Textbausteine   */
/* für die UI (I/O-Schicht, Leitplanke 0.5). Exportiert für               */
/* tests/appOps.test.js ("Pillen-Komposition v7.54").                    */
/* ------------------------------------------------------------------ */

// Kompakte Zusammenfassung je Gruppe ("«NB» (V2, V3)") für die
// Override-Pille (Spec 4.5 "«Kurzform»") – bewusst NUR Name+Codes, nicht der
// volle Diagnosetext (den kennt der Nutzer bereits aus der Verwerfungs-Pille
// direkt darüber, kein Doppel-Feedback).
export function overrideKurzform(plan) {
  return (plan && Array.isArray(plan.reasons) ? plan.reasons : [])
    .map((r) => sanitizeDiagFragment(r.name) + " (" + (r.codes || []).join(", ") + ")")
    .join("; ");
}

// Label des Override-Knopfs (Spec 5.4/TURN-REGELN 5): hard-Gründe nennen die
// Anzahl gelöschter Zeilen (0 → ohne Klammerzusatz), rein atomic-Gründe
// bekommen den entschärften "Ohne Lösch-/Ersetz-Ops"-Wortlaut (K-🟡7 –
// EIGENE ENTSCHEIDUNGEN: Override bei atomic NICHT deaktiviert, sondern
// gefiltert), gemischte Turns nennen beides.
//
// Nacharbeit Runde 3 (🟡, hard+atomic in DERSELBEN Gruppe): "atomicReasons"
// erfasst jetzt auch hard-Gründe mit gesetztem atomic-Flag (turn.js#
// evaluateTurn berechnet (A) seit der Nacharbeit VOR dem hard-Kurzschluss) -
// eine solche Gruppe bekommt automatisch die gemischte Beschriftung, weil
// overrideOpsFor() bei ihr ebenfalls alle Lösch-/Ersetz-Ops herausfiltert.
// Für die Zeilenzahl N zählt in diesem Fall NICHT die volle g.lostLines
// (die bezieht sich auf die UNGEFILTERTEN finalOps), sondern der Verlust
// NACH dem Filter (dieselbe Ops-Auswahl wie turn.js#overrideOpsFor, hier
// lokal statt über das Plan-weite overrideOpsFor(plan) berechnet - das
// würde bei den in tests/appOps.test.js verwendeten Minimal-Fixtures ohne
// volle PlannedGroup-Form (kein "finalOps"/"before") werfen). Fehlen die
// dafür nötigen Felder (Minimal-Fixture ohne echtes evaluateTurn-Ergebnis),
// bleibt der Fallback auf g.lostLines.
export function overrideButtonLabel(plan) {
  const reasons = plan && Array.isArray(plan.reasons) ? plan.reasons : [];
  if (!reasons.length) return "Trotzdem übernehmen";
  const hardReasons = reasons.filter((r) => r.kind === "hard");
  const atomicReasons = reasons.filter((r) => r.kind === "atomic" || r.atomic);
  const lostFor = (r) => {
    const g = (plan.groups || []).find((gr) => gr.nbId === r.nbId);
    if (!g) return 0;
    if (r.atomic && typeof g.before === "string" && Array.isArray(g.finalOps)) {
      const overrideOps = g.finalOps.filter((o) => !(o && DESTRUCTIVE_OP_TYPES.has(o.type)));
      const text = applyOpsDetailed(g.before, overrideOps).text;
      return verifyTurn(g.before, text, overrideOps).stats.lostLines;
    }
    return g.lostLines || 0;
  };
  const n = hardReasons.reduce((s, r) => s + lostFor(r), 0);
  if (hardReasons.length && atomicReasons.length) {
    const names = atomicReasons.map((r) => sanitizeDiagFragment(r.name)).join(", ");
    // Nacharbeit Runde 4 (🔵 Finding F): bei N=0 (z. B. weil der einzige
    // Verlust aus der herausgefilterten Lösch-Op stammt, siehe Probe C in
    // tests/appOps.test.js) KEINEN "löscht 0 Zeilen"-Zusatz zeigen - analog
    // zum reinen hard-Zweig unten, der bei N=0 ebenfalls ohne
    // Klammerzusatz bleibt.
    const lossPart = n > 0 ? ", löscht " + n + " Zeilen" : "";
    return "Trotzdem übernehmen (ohne Lösch-Ops in „" + names + "“" + lossPart + ")";
  }
  if (hardReasons.length) {
    return n > 0 ? "Trotzdem übernehmen (löscht " + n + " Zeilen)" : "Trotzdem übernehmen";
  }
  return "Ohne Lösch-/Ersetz-Ops übernehmen";
}

// Pillentext NACH einem erfolgreichen Override (Spec 4.5/TURN-REGELN 6/7):
// "conflict" = die Basisprüfung (docCache !== before) hat mitten in der
// Commit-Schleife zugeschlagen (K-🟡6) – dann zählt NUR, was tatsächlich in
// "savedNames" committet wurde, der Rest bleibt "nicht gespeichert" (kein
// "ganz oder gar nicht"-Anspruch mehr, da bereits ein Teil-Commit lief).
// "nothingSaved" (Nacharbeit Runde 1, 🟡 2): der Override lief OHNE Konflikt
// durch, aber die verbleibenden (nicht heraus gefilterten) Ops haben nach
// Anwendung keinen Unterschied zum Ausgangstext ergeben (z. B. ein
// atomic-Grund, dessen einzige verbleibende Ziel-Op weiterhin an einem
// Skip-Grund scheitert, siehe K-🟡2) – ohne diesen Fall würde die Pille
// "übernommen" suggerieren, obwohl NICHTS committet wurde (weder Notizbuch
// noch Gedächtnis).
//
// Nacharbeit Runde 4 (🟡 Finding C, Review-Fund): "allAtomic" wird NUR wahr,
// wenn JEDER Reason kind:"atomic" trägt - eine Gruppe mit kind:"hard" UND
// gesetztem atomic-Flag (siehe turn.js#evaluateTurn, Nacharbeit Runde 3)
// machte "allAtomic" damit IMMER false, obwohl overrideOpsFor() für sie
// GENAUSO alle Lösch-/Ersetz-Ops herausfiltert wie bei einem reinen
// atomic-Grund. Die Pille zeigte trotzdem den REINEN "trotz Prüfhinweis
// übernommen"-Wortlaut, OHNE den Hinweis, dass Lösch-/Ersetz-Ops in dieser
// Gruppe gar nicht mitgelaufen sind - der Text geht als SYSTEM-HINWEIS in
// die Modell-History (anthropic.js#sanitizeWarningForHistory) und hätte das
// Modell glauben lassen können, die Löschung sei vollzogen worden, obwohl
// delete_entry/delete_section/replace_*/rewrite herausgefiltert wurden.
// Fix: "anyAtomic" erkennt zusätzlich hard+atomic-Reasons; ist der Plan
// GEMISCHT (nicht allAtomic, aber mindestens ein atomic-Anteil), nennt ein
// zusätzlicher Halbsatz die betroffenen Notizbücher ("ohne Lösch-/Ersetz-Ops
// in «NB»") - exakt wie overrideButtonLabel() es fürs Knopf-Label bereits
// tut. Nacharbeit Runde 5 (🟡 N2, Review-Fund): der Filter hieß hier bisher
// "r.atomic && r.kind === 'hard'" (matcht NUR die Runde-3-Kombination
// hard+atomic in DERSELBEN Gruppe) statt wie bei "atomicReasons" oben
// "r.kind === 'atomic' || r.atomic" - bei ZWEI GETRENNTEN Notizbüchern
// (eines rein hard, eines rein atomic, siehe overrideButtonLabel-Test
// "gemischt (hard + atomic in verschiedenen Notizbüchern)") lieferte der
// alte Filter eine LEERE Namensliste ("... in ): NB A (V3-R); NB B (A)"),
// weil der reine atomic-Grund kein "kind==='hard'" trägt. Fix: dieselbe
// Bedingung wie "atomicReasons" - reine kind:"atomic"-Gründe brauchen den
// Zusatz zwar nicht (siehe allAtomic-Zweig, der bei EINEM einzigen
// hard+reinen-atomic-Mix aber trotzdem NICHT allAtomic ist), tragen aber
// korrekt den betroffenen Notizbuch-Namen bei.
export function buildOverrideWarning(plan, opts = {}) {
  const kurzform = overrideKurzform(plan);
  if (opts.conflict) {
    const saved = (opts.savedNames || []).map((n) => "„" + sanitizeDiagFragment(n) + "“").join(", ");
    const unsaved = (opts.unsavedNames || []).map((n) => "„" + sanitizeDiagFragment(n) + "“").join(", ");
    return "⚠️ Teilweise übernommen (" + saved + ") – " + unsaved +
      " nicht gespeichert; nur den fehlenden Teil neu erfassen, nicht alles erneut senden";
  }
  const reasons = plan && Array.isArray(plan.reasons) ? plan.reasons : [];
  const allAtomic = reasons.length > 0 && reasons.every((r) => r.kind === "atomic");
  const anyAtomic = reasons.some((r) => r.kind === "atomic" || r.atomic);
  const mixedNote = !allAtomic && anyAtomic
    ? " – ohne Lösch-/Ersetz-Ops in " +
      reasons.filter((r) => r.kind === "atomic" || r.atomic).map((r) => "„" + sanitizeDiagFragment(r.name) + "“").join(", ")
    : "";
  if (opts.nothingSaved) {
    const prefix = allAtomic
      ? "⚠️ Ohne Lösch-/Ersetz-Ops übernommen (Nutzer-Entscheidung)"
      : "⚠️ Änderung trotz Prüfhinweis übernommen (Nutzer-Entscheidung" + mixedNote + ")";
    return prefix + " – die verbleibenden Ops haben nicht gewirkt, nichts gespeichert: " + kurzform;
  }
  return allAtomic
    ? "⚠️ Teil ohne Lösch-/Ersetz-Ops übernommen (Nutzer-Entscheidung): " + kurzform
    : "⚠️ Änderung trotz Prüfhinweis übernommen (Nutzer-Entscheidung" + mixedNote + "): " + kurzform;
}

/* ------------------------------------------------------------------ */
/* DiffRows (v7.54): aus dem Historie-Panel extrahiert (vorher inline,   */
/* Z. 3760-3775 in v7.53) - wird jetzt ZWEI Stellen geteilt: dem          */
/* Historie-Panel (Vorgänger-Commit vs. Commit) UND der neuen             */
/* Override-Diff-Vorschau eines verworfenen Turns (Phase-1-Snapshot vs.   */
/* dem Text, den der Override committen würde, siehe overrideTextFor      */
/* unten). diffLines() liefert bei Gleichheit/Fehler null - dann          */
/* schlichtes <pre> statt einer leeren Diff-Liste.                        */
/* ------------------------------------------------------------------ */
// Override-Vorschau/-Commit-Eingabe (v7.54, Spec 4.4/5.4/5.5, K-🟡6/7): EIN
// gemeinsamer Helfer für BEIDE Stellen, die "was würde der Override
// committen" brauchen - die Diff-Vorschau (Rendering unten, oldText=before/
// newText=text) UND applyRejectedTurn() (die "groups" für
// commitPlannedGroups) - dieselbe Berechnung an zwei Stellen zu duplizieren
// hätte bedeutet, dass Vorschau und tatsächlicher Commit bei einer künftigen
// Änderung leise auseinanderlaufen könnten (die Spezifikation verlangt
// ausdrücklich "Vorschau == Commit"). Reine Funktion (turn.js#overrideOpsFor
// + ops.js#applyOpsDetailed, beide bereits importiert), kein React-Zustand.
function buildOverrideGroups(plan) {
  const map = overrideOpsFor(plan);
  return (plan && Array.isArray(plan.groups) ? plan.groups : []).map((g) => {
    const finalOps = map.get(g.nbId) || g.finalOps;
    const detailed = applyOpsDetailed(g.before, finalOps);
    return { nbId: g.nbId, name: g.name, before: g.before, finalOps, text: detailed.text, results: detailed.results };
  });
}

function DiffRows({ oldText, newText }) {
  const d = diffLines(oldText, newText);
  if (!d) return <pre className="font-mono text-xs text-slate-600 whitespace-pre-wrap">{newText}</pre>;
  return contextize(d).map((row, i) => {
    if (row.t === "gap") return <div key={i} className="font-mono text-xs text-slate-300 px-1">···</div>;
    if (row.t === "info") return <div key={i} className="font-mono text-xs text-slate-400 px-1">{row.l}</div>;
    const cls =
      row.t === "a" ? "bg-emerald-50 text-emerald-800"
      : row.t === "d" ? "bg-rose-50 text-rose-700"
      : "text-slate-400";
    const sign = row.t === "a" ? "+ " : row.t === "d" ? "− " : "  ";
    return (
      <div key={i} className={"font-mono text-xs whitespace-pre-wrap px-1 " + cls}>
        {sign}{row.l}
      </div>
    );
  });
}

/* ------------------------------------------------------------------ */
/* Notizbuch-Dropdown (v7.2, Nutzerwunsch)                             */
/* Ersetzt das native <select> im Header: natives select kann keine    */
/* Icons in den Optionen zeigen. Trigger-Button + aufklappende Liste   */
/* mit Icon je Zeile (nbIcons[id] oder Standard-Logo), aktives         */
/* Notizbuch markiert, plus die zwei bisherigen Aktions-Einträge.      */
/* Escape/Klick außerhalb schließen; Pfeiltasten + Enter/Leertaste     */
/* reichen als Grund-Tastaturbedienung, Touch funktioniert wie Klick.  */
/* ------------------------------------------------------------------ */
function NotebookMenu({ notebooks, activeNb, nbIcons, disabled, onSelect, onNew, onAdmin }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1); // per Tastatur/Hover hervorgehobener Index
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const btnRef = useRef(null);
  const itemRefs = useRef([]); // DOM-Knoten je items-Index, für scrollIntoView
  const active = notebooks.find((n) => n.id === activeNb) || { name: "Notizbuch" };

  // Gemeinsame Liste (Notizbücher + die zwei Aktionen) für Pfeiltasten-Navigation.
  const items = [
    ...notebooks.map((n) => ({ kind: "nb", id: n.id, name: n.name })),
    { kind: "new", name: "＋ Neues Notizbuch …" },
    { kind: "admin", name: "⚙ Notizbücher verwalten …" },
  ];

  // Schließen, wahlweise mit Fokus zurück auf den Trigger-Button: bei
  // Escape/Auswahl soll der Fokus nicht auf <body> verloren gehen (die
  // Liste wird unmounted); bei Klick außerhalb NICHT refokussieren – dort
  // hat der Nutzer sein Fokusziel bereits selbst gewählt.
  const close = (refocus) => {
    setOpen(false);
    if (refocus && btnRef.current) btnRef.current.focus();
  };

  useEffect(() => {
    if (!open) return;
    if (listRef.current) listRef.current.focus();
    // Aktive Zeile beim Öffnen sofort in den sichtbaren Bereich holen (kann
    // bei vielen Notizbüchern unter max-h-80 hängen).
    if (itemRefs.current[hi]) itemRefs.current[hi].scrollIntoView({ block: "nearest" });
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") close(true); };
    // mousedown statt click: schließt zuverlässig, bevor ein Klick außerhalb
    // (z. B. auf einen anderen Header-Knopf) dessen eigenen Handler auslöst.
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (item) => {
    close(true);
    if (item.kind === "new") onNew();
    else if (item.kind === "admin") onAdmin();
    else onSelect(item.id);
  };

  // Hervorhebung per Pfeiltaste bewegen und die Zeile mitscrollen, statt sie
  // unsichtbar unter dem Rand von max-h-80 wandern zu lassen.
  const move = (delta) => {
    setHi((h) => {
      const next = Math.min(items.length - 1, Math.max(0, h + delta));
      if (itemRefs.current[next]) itemRefs.current[next].scrollIntoView({ block: "nearest" });
      return next;
    });
  };

  const openAt = () => {
    // Nur echte Notizbuch-Einträge kommen als Ausgangs-Highlight infrage –
    // die Aktions-Einträge haben kein id-Feld (id wäre hier immer undefined).
    setHi(Math.max(0, items.findIndex((i) => i.kind === "nb" && i.id === activeNb)));
    setOpen(true);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        ref={btnRef}
        disabled={disabled}
        onClick={() => (open ? close(false) : openAt())}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") { e.preventDefault(); openAt(); }
        }}
        className={"flex items-center gap-1 min-w-0 max-w-24 sm:max-w-44 font-semibold tracking-tight " +
          "bg-transparent hover:bg-slate-50 rounded-lg pl-1 pr-1.5 py-1 " +
          (disabled ? "opacity-60 cursor-default" : "")}
        title="Notizbuch wählen"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="truncate min-w-0">{active.name}</span>
        <ChevronDown size={14} className="shrink-0 text-slate-500" />
      </button>
      {open && (
        <div
          role="listbox"
          tabIndex={-1}
          ref={listRef}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
            else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
            else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (hi >= 0) choose(items[hi]); }
            else if (e.key === "Escape") { e.preventDefault(); close(true); }
          }}
          className="absolute left-0 top-full mt-1 z-[45] w-56 max-w-[80vw] max-h-80 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-xl py-1 outline-none"
        >
          {notebooks.map((n, i) => (
            <div
              key={n.id}
              ref={(el) => { itemRefs.current[i] = el; }}
              role="option"
              aria-selected={n.id === activeNb}
              title={n.name}
              onClick={() => choose(items[i])}
              onMouseEnter={() => setHi(i)}
              className={"flex items-center gap-2 px-2.5 py-2.5 sm:py-1.5 text-sm cursor-pointer " +
                (i === hi ? "bg-indigo-50 " : "") +
                (n.id === activeNb ? "font-semibold text-indigo-700" : "text-slate-700")}
            >
              <img
                src={nbIcons[n.id] || "icons/logo.png"}
                alt=""
                className={"w-4 h-4 shrink-0 " + (nbIcons[n.id] ? "rounded border border-slate-200" : "opacity-70")}
              />
              <span className="truncate">{n.name}</span>
              {n.id === activeNb && <Check size={13} className="ml-auto shrink-0" />}
            </div>
          ))}
          <div className="my-1 border-t border-slate-200" />
          {items.slice(notebooks.length).map((item, k) => {
            const idx = notebooks.length + k;
            return (
              <div
                key={item.kind}
                ref={(el) => { itemRefs.current[idx] = el; }}
                role="option"
                aria-selected={false}
                title={item.name}
                onClick={() => choose(item)}
                onMouseEnter={() => setHi(idx)}
                className={"px-2.5 py-2.5 sm:py-1.5 text-sm cursor-pointer text-slate-600 truncate " +
                  (idx === hi ? "bg-indigo-50" : "")}
              >
                {item.name}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* „+“-Menü der Chat-Eingabezeile (v7.63, DECISIONS #145)               */
/* Muster wie NotebookMenu; die zwei Einträge sind echte Buttons, eine  */
/* eigene Pfeiltasten-Logik braucht es dafür nicht.                     */
/* ------------------------------------------------------------------ */
function ComposerMenu({ canArchive, onAttach, onArchive }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const btnRef = useRef(null);

  const close = (refocus) => {
    setOpen(false);
    if (refocus && btnRef.current) btnRef.current.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") close(true); };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // action läuft SYNCHRON im Klick: der Datei-Dialog verlangt eine
  // Nutzergeste (auch in der Android-App).
  const choose = (action) => { close(true); action(); };
  const itemClass = "w-full flex items-center gap-2 px-3 py-2.5 text-left text-sm text-slate-700 " +
    "enabled:hover:bg-indigo-50 disabled:opacity-40";

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        type="button"
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        className={COMPOSER_BTN_CLASS + "text-slate-600 hover:bg-slate-100"}
        title="Anhängen und mehr"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Plus size={20} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 bottom-full mb-2 z-[45] w-60 max-w-[80vw] bg-white border border-slate-300 rounded-lg shadow-xl py-1"
        >
          <button type="button" role="menuitem" title="Bild oder Datei anhängen"
            onClick={() => choose(onAttach)} className={itemClass}>
            <ImagePlus size={16} className="shrink-0" />
            <span>Bild oder Datei anhängen</span>
          </button>
          <button type="button" role="menuitem"
            title="Chat archivieren: als Markdown im Daten-Repo ablegen und leeren"
            disabled={!canArchive} onClick={() => choose(onArchive)} className={itemClass}>
            <Archive size={16} className="shrink-0" />
            <span>Chat archivieren</span>
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Haupt-Komponente                                                    */
/* ------------------------------------------------------------------ */

export default function NotizbuchApp() {
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [settings, setSettings] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(null);
  // URL-Vorbelegung (v7.30, siehe DECISIONS): EINMALIG beim ersten Render
  // aus der aktuellen Adresse gelesen (useState-Initializer läuft nur beim
  // Mount) – eine spätere Bereinigung der sichtbaren URL (Sicherheits-
  // Härtung unten, oder nach erfolgreichem Verbinden in connect()) darf den
  // bereits gelesenen Prefill-Wert NICHT wieder verlieren. null, wenn kein
  // gültiges owner/repo-Paar in der URL stand.
  const [connectPrefill] = useState(() =>
    typeof window !== "undefined" && window.location ? parseConnectPrefill(window.location.search) : null
  );

  const [doc, setDoc] = useState(INITIAL_DOC); // Text des AKTIVEN Notizbuchs
  const [notebooks, setNotebooks] = useState([]); // [{ id, path, name }]
  const [activeNb, setActiveNb] = useState(ROOT_NB_ID);
  const [chat, setChat] = useState([]);
  const [model, setModel] = useState(MODELS[0].id);
  // Globales, notizbuchübergreifendes Gedächtnis (v7.16) – eigene Datei
  // MEMORY_PATH, unabhängig von state.json/dem aktiven Notizbuch. "memory"
  // (State) speist die Einstellungen-Anzeige, memoryRef (unten) ist der
  // aktuelle Stand für buildNbCtx/commitMemory außerhalb des Renderns.
  const [memory, setMemory] = useState("");
  // AutoKorrektur-Konfiguration (v7.25) – Teil von state.json (siehe
  // serializeState oben), NICHT von localStorage/settings: enthält keine
  // Zugangsdaten und soll geräteübergreifend gelten. sanitizeAutocorrectConfig
  // liefert bei null/undefined bereits die Defaults (Master-Toggle an, alle
  // defaultEnabled-Kategorien aktiv, keine eigenen Ersetzungen).
  const [autocorrect, setAutocorrect] = useState(() => sanitizeAutocorrectConfig(null));
  const [collapsedAll, setCollapsedAll] = useState({}); // nbId -> Klappzustände
  // v7.52.2 (Review-Finding 1, DECISIONS #110): Start-Default ist der
  // "unbekannt"-Platzhalter (count:null) statt einer geratenen Zahl – vor
  // dem ersten refreshMeta-Abruf gilt "…", nie eine potenziell falsche "0".
  const [meta, setMeta] = useState({ count: null, lastTs: null });
  const [showNewNb, setShowNewNb] = useState(false);
  const [newNbName, setNewNbName] = useState("");
  const [creatingNb, setCreatingNb] = useState(false);
  const [nbError, setNbError] = useState(null);
  const [showNbAdmin, setShowNbAdmin] = useState(false);
  const [nbAdminBusy, setNbAdminBusy] = useState(null); // nbId der laufenden Aktion
  const [nbRenameId, setNbRenameId] = useState(null);
  const [nbRenameValue, setNbRenameValue] = useState("");
  const [nbDeleteId, setNbDeleteId] = useState(null); // Lösch-Bestätigung offen
  const [nbAdminError, setNbAdminError] = useState(null);
  const [navDrawer, setNavDrawer] = useState(false); // mobiler Abschnitts-Drawer
  const edgeSwipe = useRef(null); // Startpunkt des Randwischens
  const [nbIcons, setNbIcons] = useState({}); // nbId -> dataURL („Smart Icons“)
  const iconShas = useRef({}); // nbId -> SHA von icons/<id>.png
  const iconInputRef = useRef(null);
  const iconTargetNb = useRef(null); // Ziel-Notizbuch des Icon-Uploads
  const [showKnowledge, setShowKnowledge] = useState(false);
  const [knowledgeBusy, setKnowledgeBusy] = useState(null); // Fortschrittstext
  const [, setKnowledgeVersion] = useState(0); // Render-Trigger für Ref-Änderungen

  const collapsed = collapsedAll[activeNb] || {};

  const [input, setInput] = useState("");
  // v7.59 (Spracheingabe am Chat-Eingabefeld, DECISIONS #139): Zustand des
  // Diktat-Controllers (lib/dictation.js), der letzte Hinweis dazu (eigene
  // Zeile über dem Eingabefeld statt setBanner, siehe dort) und die Refs, mit
  // denen Effekte/Handler an Controller und Feld kommen. dictErrSeq verwirft
  // Hinweise, die erst nach einem neuen Antippen aufgelöst würden (die
  // Berechtigungsabfrage zum Fehlertext ist asynchron). sendAfterDictRef
  // merkt ein während des Diktats ausgelöstes Senden bis zum Abschnittsende.
  const [dictState, setDictState] = useState("idle");
  const [dictHint, setDictHint] = useState(null); // { kind: "info"|"warn", text, action? } (action: nur Android-App, DECISIONS #140)
  const dictRef = useRef(null);
  const dictErrSeq = useRef(0);
  const chatInputRef = useRef(null);
  const micBtnRef = useRef(null);
  const sendAfterDictRef = useRef(false);
  // Nur während des SYNCHRONEN Teils eines aufgeschobenen Sendens (Effekt auf
  // dictState) gesetzt: send() löscht dann den Diktat-Hinweis nicht. Der
  // Abschnitt kann mit Fehler enden ("timeout", "network" ...); der Hinweis
  // kommt als Microtask im selben Render an und würde sonst sofort von
  // send() gelöscht - der Nutzer sähe nie, warum der letzte Teil fehlt.
  const keepDictHintRef = useRef(false);
  const prevDictStateRef = useRef("idle");
  const dictActive = dictState !== "idle";
  // PRO RENDER, nicht memoisiert: die Abfrage ist billig, und die API kann zur
  // Laufzeit verschwinden/ersetzt werden (E2E-Tests, Browser-Erweiterungen).
  const dictSupported = isDictationAvailable(typeof window !== "undefined" ? window : null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("strukturiert …");
  // v7.54 (Verify-then-Commit-Gate, DECISIONS #112): der zuletzt verworfene
  // Turn (falls einer offen ist) - { id, plan, memoryOps, commitMsg,
  // snapshot: Map<nbId, before> }. NICHT in serializeState (rein lokaler,
  // nicht-persistierter React-State, siehe Spec 5.4/GEÄNDERTE PINS): nur die
  // zugehörige Assistent-Nachricht trägt den harmlosen "rejectedTurnId"-
  // Marker (Feld in chat[], wandert wie commit/warning nach state.json,
  // steuert aber ohne den lokalen State keine Buttons mehr - nach einem
  // Reload sind Diff/Override-Knöpfe also automatisch weg, siehe C33).
  // "snapshot" hält den Phase-1-"before"-Text je betroffenem Notizbuch für
  // die Invalidierungs-Prüfung im Remote-Refresh (K-🟡6, siehe dort) und für
  // die Basisprüfung im Override (docCache.current[nbId] === before).
  const [rejectedTurn, setRejectedTurnState] = useState(null);
  // Zwei Stufen (Spec 5.4/TURN-REGELN 5): "diffShown" ist der aktuelle
  // Sichtbarkeits-Toggle des "Diff ansehen"-Knopfs, "diffOpened" merkt sich
  // (für die Dauer DIESES rejectedTurn), ob die Diff-Ansicht schon MINDESTENS
  // einmal geöffnet wurde - der Override-Knopf bleibt bis dahin disabled
  // (K-🟡7: Nutzer soll erst sehen, was er übernimmt), bleibt aber aktiv,
  // wenn die Diff-Ansicht danach wieder zugeklappt wird.
  const [rejectedDiffShown, setRejectedDiffShown] = useState(false);
  const [rejectedDiffOpened, setRejectedDiffOpened] = useState(false);
  const rejectedTurnRef = useRef(null); // Stale-Closure-Schutz (siehe unten)
  // Setzt/leert rejectedTurn UND setzt die beiden Diff-Toggles synchron
  // zurück - jeder Aufrufer (send()-Start, Invalidierungspunkte, ein neu
  // gesetzter Turn) soll NIE vergessen können, die Toggles mitzuräumen.
  const setRejectedTurn = useCallback((val) => {
    rejectedTurnRef.current = val;
    setRejectedTurnState(val);
    setRejectedDiffShown(false);
    setRejectedDiffOpened(false);
  }, []);
  // v7.54 Nacharbeit Runde 1 (🔵 5): buildOverrideGroups(plan) wendet je
  // Gruppe applyOpsDetailed() an (plus diffLines() beim Rendern) - ohne
  // Memoisierung liefe das bei geöffneter Diff-Ansicht bei JEDEM Render neu
  // (z. B. jedem Tastendruck im Eingabefeld), spürbar bei einem großen
  // rewrite-Dokument. applyRejectedTurn() ruft buildOverrideGroups() separat
  // (einmalig pro Klick, kein Render-Hot-Path) - Vorschau und Commit bleiben
  // trotzdem IDENTISCH, weil beide auf demselben "rejectedTurn.plan" beruhen
  // (Grundgarantie unverändert, siehe buildOverrideGroups-Kopfkommentar).
  const overrideGroups = useMemo(
    () => (rejectedTurn ? buildOverrideGroups(rejectedTurn.plan) : []),
    [rejectedTurn]
  );
  // Nacharbeit Runde 5 (🔵 N4, Review-Fund): derselbe Grund wie beim
  // "overrideGroups"-Memo oben - overrideButtonLabel() ruft für jede
  // atomic-Gruppe applyOpsDetailed() UND verifyTurn() auf (siehe dortiger
  // "lostFor"-Kommentar), im Render-Pfad des Override-Knopf-Labels lief das
  // bisher OHNE Memo bei JEDEM Render neu (z. B. jedem Tastendruck im
  // Eingabefeld, solange ein verworfener Turn angezeigt wird).
  const overrideLabel = useMemo(
    () => (rejectedTurn ? overrideButtonLabel(rejectedTurn.plan) : ""),
    [rejectedTurn]
  );
  const [view, setView] = useState("chat");
  const [notesDirty, setNotesDirty] = useState(false);
  const [chatDirty, setChatDirty] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveState, setSaveState] = useState("off");
  const [storageError, setStorageError] = useState(null);
  const [banner, setBanner] = useState(null); // { kind: "info"|"warn", text }
  const [copied, setCopied] = useState(false);
  const [flash, setFlash] = useState(false);

  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]); // Git-Commits, neueste zuerst
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [expanded, setExpanded] = useState(null); // Commit-SHA
  const [expandedData, setExpandedData] = useState(null); // { sha, text, parentText, error }

  const [pendingImg, setPendingImg] = useState(null); // { dataUrl, mime }
  const [pendingFile, setPendingFile] = useState(null); // { file, name } – Nicht-Bild-Anhang
  const [imgError, setImgError] = useState(null);
  const [imgMap, setImgMap] = useState({}); // id -> dataURL
  const [lightbox, setLightbox] = useState(null);
  const [importing, setImporting] = useState(null); // Fortschrittstext

  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const imgInputRef = useRef(null);
  const firstDoc = useRef(true);
  const failedImgs = useRef(new Set());

  const [activeSec, setActiveSec] = useState(0);
  const docScrollRef = useRef(null);
  const mainRef = useRef(null);

  const [layout, setLayout] = useState(() => {
    const l = loadLocal(LAYOUT_KEY, {});
    return {
      chatPct: typeof l.chatPct === "number" ? Math.min(80, Math.max(20, l.chatPct)) : 50,
      navW: typeof l.navW === "number" ? Math.min(360, Math.max(96, l.navW)) : 148,
    };
  });
  // Lazy-Ref-Init (läuft NUR beim allerersten Render): EIN Cache-Read für
  // Notizen UND Basis statt zwei getrennter loadQuickNotesCache()-Aufrufe.
  const quickNotesCacheRef = useRef(null);
  if (quickNotesCacheRef.current === null) quickNotesCacheRef.current = loadQuickNotesCache();
  const [quickNotesAll, setQuickNotesAll] = useState(() => quickNotesCacheRef.current.notes);
  // Basis für den 3-Wege-Merge (lib/quicknotes.js#mergeQuickNotes) – der
  // zuletzt BESTÄTIGTE Remote-Stand der Schnellnotizen (aus dem Cache beim
  // Start, danach von connect()/maybeRefresh()/flushState() aktuell
  // gehalten). v7.57.1, DECISIONS #119 – siehe dort für die Root-Cause-
  // Analyse (E2E-Befund E2), warum ein simples "Remote gewinnt" ohne Basis
  // einen frisch lokal getippten, noch nicht geschriebenen Text nach einem
  // Reload verschluckte.
  const quickNotesBaseRef = useRef(quickNotesCacheRef.current.base);
  const quickNotes = quickNotesAll[activeNb] || [];

  const settingsRef = useRef(null);
  const docRef = useRef(INITIAL_DOC);
  const notebooksRef = useRef([]);
  const activeNbRef = useRef(ROOT_NB_ID);
  // v7.65 (DECISIONS #147), DIE Regel: docCache[nb] = letzter bestätigter
  // GitHub-Stand (confirmedDocs, gehört zu docShas) plus alle noch nicht
  // gespeicherten Häkchen (pendingTasks) in Klickreihenfolge. Nur
  // deriveDoc() setzt docCache – außer im unverbundenen Fall.
  const docCache = useRef({}); // nbId -> Text
  const docShas = useRef({});  // nbId -> Content-SHA
  const confirmedDocs = useRef({}); // nbId -> Text
  const pendingTasks = useRef({}); // nbId -> [Absicht aus lib/tasks.js + msg]
  const writeChains = useRef({}); // nbId -> Promise: alle Schreiber nacheinander
  const writeGen = useRef(0); // Repo-Wechsel: ältere Jobs verwerfen
  // Zählt, wie oft ein FREMDER Stand übernommen wurde. Wer den ganzen Text
  // ersetzt (Editor, Wiederherstellen, Import), vergleicht mit dem Wert, auf
  // dem sein Text beruht: Ein Häkchen-Konflikt kann fremde Änderungen samt
  // frischer SHA laden, die sonst still überschrieben würden.
  const foreignRev = useRef({});
  // v7.66 (DECISIONS #148): eigene Commits, die KEINE Häkchen sind (Chat,
  // Editor, Umbenennen, Wiederherstellen, Import). Nur der Editor vergleicht
  // damit: Sein Volltext würde sie sonst still ersetzen.
  const ownRev = useRef({});
  // Worauf der Text des offenen Editors beruht: Notizbuch, Repo (writeGen),
  // foreignRev und ownRev beim Öffnen und ob es da einen bestätigten Stand gab.
  const editBase = useRef(null);
  // Häkchen, die gesetzt wurden, während das Modell antwortet:
  // nbId -> [Absicht]; null = es läuft kein Senden.
  const turnTasks = useRef(null);
  const memoryRef = useRef(""); // aktueller Gedächtnis-Text, siehe MEMORY_PATH
  const memorySha = useRef(null); // Content-SHA von data/memory.md, null = noch nicht angelegt
  const knowledgeIndex = useRef({}); // nbId -> [{ name, path, extractPath }]
  const knowledgeTexts = useRef({}); // extractPath -> extrahierter Text
  const knowledgeFileRef = useRef(null);
  // v7.47: erhöht sich bei JEDER lokalen Notizbuch-Änderung – Anlegen,
  // Löschen, Umbenennen UND Verschieben. maybeRefresh (Fokus-Refresh)
  // stempelt seine ghListDir-Momentaufnahme beim Start mit dem aktuellen
  // Wert; weicht er beim Auswerten ab, gilt die Momentaufnahme als zu alt.
  // Sie schützt zwei Pfade (Review-Nachbesserung zu v7.47 – anfangs war nur
  // der erste gesehen, was genau ein Symptom des E2E-Befunds offenließ):
  //  (1) den Reconcile – sonst würde ein lokal frisch angelegtes Notizbuch,
  //      das in der älteren Fernliste noch fehlt, als "remote gelöscht"
  //      gewertet (siehe reconcileNotebooksWithRemote in lib/github.js);
  //  (2) das ZURÜCKSCHREIBEN der Liste am Ende von maybeRefresh: "nbs" ist
  //      dort eine Momentaufnahme von VOR der ghGetFile-Schleife (mit einem
  //      await je Eintrag). Wird währenddessen verschoben oder umbenannt,
  //      schriebe setNotebooks(nbs) die alte Reihenfolge bzw. den alten
  //      Namen zurück. Deshalb erhöhen moveNotebook/renameNotebook die
  //      Epoche mit, obwohl sie die REMOTE-Dateimenge nicht verändern.
  const notebookEpoch = useRef(0);
  const connectedRef = useRef(false);
  const busyRef = useRef(false);
  const editingRef = useRef(false);
  const viewRef = useRef("chat");
  const stateRef = useRef({ chat: [], model: MODELS[0].id, collapsedAll: {}, quickNotesAll: {}, autocorrect: sanitizeAutocorrectConfig(null) });
  const stateSha = useRef(null);
  const stateTimer = useRef(null);
  // v7.57.1 (DECISIONS #119): Zeitpunkt der ERSTEN noch ungeflushten
  // Änderung seit dem letzten gespeicherten Stand – 0 = nichts anhängig.
  // Grundlage für STATE_MAX_WAIT (siehe Save-Effect).
  const statePendingSince = useRef(0);
  const stateFlushing = useRef(0); // Zähler: auch überlappende Flushes abdecken
  const lastSavedState = useRef(null);
  const lastRefresh = useRef(0);
  const imgIndex = useRef({}); // id -> Pfad im Daten-Repo
  const versionCache = useRef(new Map()); // Commit-SHA -> Dokumenttext
  // v7.52.2 (Review-Finding 1, DECISIONS #110): Versionszähler-Cache PRO
  // Notizbuch (nbId -> {count,lastTs}) – "meta" (State, siehe oben) zeigt
  // IMMER nur das aktive Notizbuch; dieser Cache hält daneben auch die
  // Stände aller ANDEREN, bereits einmal geladenen Notizbücher, damit ein
  // Wechsel sofort einen bekannten Wert zeigen kann statt eines fremden
  // (siehe switchNotebook) oder eines geratenen. Die eigentliche
  // Entscheidungslogik (Race-Guard, Fehlerfall, Inkrement) steckt rein
  // lesend/schreibend in lib/meta.js (unit-testbar, siehe tests/meta.test.js).
  const metaCache = useRef(new Map());
  // v7.52.2 (Review-Nachbesserung, Finding 1(d), DECISIONS #110): Epoche der
  // AKTUELLEN Verbindung – connect() erhöht sie bei JEDEM erfolgreichen
  // Reconnect (auch bei gleichbleibenden Zugangsdaten, denn ein anderes
  // Daten-Repo hat eine andere Commit-Historie, selbst bei identischer
  // nbId wie ROOT_NB_ID). refreshMeta() merkt sich die zum Startzeitpunkt
  // gültige Epoche und verwirft die Antwort, falls sich die Epoche bis zur
  // Ankunft geändert hat (siehe lib/meta.js#isStaleResponse) – sonst könnte
  // eine spät eintreffende Antwort aus dem VERLASSENEN Repo den frisch
  // geleerten Cache des neuen Repos wieder mit fremden Werten befüllen.
  const connectEpoch = useRef(0);

  useEffect(() => { connectedRef.current = connected; }, [connected]);
  useEffect(() => { docRef.current = doc; }, [doc]);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => { editingRef.current = editing; }, [editing]);
  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { notebooksRef.current = notebooks; }, [notebooks]);
  useEffect(() => { activeNbRef.current = activeNb; }, [activeNb]);
  useEffect(() => { stateRef.current = { chat, model, collapsedAll, quickNotesAll, autocorrect }; }, [chat, model, collapsedAll, quickNotesAll, autocorrect]);

  /* ---------- Metadaten (Stand & Versionszahl PRO Notizbuch) ---------- */
  // v7.52.2 (Review-Finding 1, DECISIONS #110): Signatur um "nbId" erweitert
  // (Cache-Schlüssel UND Race-Guard, siehe lib/meta.js) – ALLE Aufrufer unten
  // übergeben jetzt explizit, FÜR WELCHES Notizbuch der Abruf lief, statt
  // implizit über den zufälligen Zeitpunkt der Antwort auf das dann gerade
  // aktive Notizbuch zu schließen (das war der Kern der drei a/b/c-Lücken,
  // siehe Kopfkommentar von lib/meta.js).
  const refreshMeta = useCallback(async (cfg, nbId, path) => {
    // v7.52.2 (Review-Nachbesserung, Finding 1(d)): Epoche UND Startzeitpunkt
    // VOR dem await festhalten – "epoch" für den Reconnect-Guard (verwirft
    // Antworten einer bereits verlassenen Verbindung), "startedAt" für den
    // Bump-Schutz in applyMetaResult() (verwirft Antworten, die vor einem
    // zwischenzeitlichen lokalen Commit gestartet sind, siehe lib/meta.js).
    const epoch = connectEpoch.current;
    const startedAt = Date.now();
    try {
      const result = await ghCommitMeta(cfg, path || DOC_PATH);
      if (isStaleResponse(epoch, connectEpoch.current)) return;
      const { displayMeta } = applyMetaResult(metaCache.current, nbId, activeNbRef.current, result, startedAt);
      if (displayMeta) setMeta(displayMeta);
    } catch (e) {
      if (isStaleResponse(epoch, connectEpoch.current)) return;
      // v7.52.2: NICHT mehr still verschluckt (Finding 1c) – zumindest in der
      // Konsole sichtbar, damit ein wiederholter Fehlschlag (Netz,
      // Rate-Limit) nicht spurlos bleibt.
      console.warn("Versionszähler für Notizbuch „" + nbId + "“ nicht ladbar", e);
      const fallback = metaAfterError(metaCache.current, nbId, activeNbRef.current);
      if (fallback) setMeta(fallback);
    }
  }, []);

  const activeNotebook = () =>
    notebooksRef.current.find((n) => n.id === activeNbRef.current) ||
    { id: ROOT_NB_ID, path: DOC_PATH, name: "Wissensbasis" };

  /* ---------- Notizbuch-Stand & Schreiben (v7.65, DECISIONS #147) ---------- */
  // Leitet docCache (und beim aktiven Notizbuch die Anzeige) aus bestätigtem
  // Stand und wartenden Häkchen ab.
  const deriveDoc = useCallback((nbId) => {
    const base = confirmedDocs.current[nbId];
    if (base === undefined) return;
    const text = applyTaskIntents(base, pendingTasks.current[nbId]);
    docCache.current[nbId] = text;
    if (nbId === activeNbRef.current) {
      docRef.current = text;
      setDoc(text);
    }
  }, []);

  // EINZIGE Stelle, die bestätigten Text und SHA setzt.
  const setConfirmed = useCallback((nbId, text, sha) => {
    confirmedDocs.current[nbId] = text;
    docShas.current[nbId] = sha;
    deriveDoc(nbId);
  }, [deriveDoc]);

  // Wie setConfirmed, für einen GELESENEN Stand (anderes Gerät möglich). Nicht
  // fremd ist der eigene: der bestätigte, auch mit den ersten k wartenden
  // Häkchen – nach einer verlorenen PUT-Antwort steht er so schon im Repo
  // (gespeichert wird einzeln).
  const adoptRemote = useCallback((nbId, text, sha) => {
    const before = confirmedDocs.current[nbId];
    if (before !== undefined) {
      let own = before;
      const known = own === text || (pendingTasks.current[nbId] || [])
        .some((task) => (own = applyTaskIntents(own, [task])) === text);
      if (!known) foreignRev.current[nbId] = (foreignRev.current[nbId] || 0) + 1;
    }
    setConfirmed(nbId, text, sha);
  }, [setConfirmed]);

  const dropTasks = useCallback((nbId, tasks) => {
    const list = pendingTasks.current[nbId];
    if (list) pendingTasks.current[nbId] = list.filter((t) => !tasks.includes(t));
  }, []);

  const forgetNotebook = useCallback((nbId) => {
    delete docCache.current[nbId];
    delete docShas.current[nbId];
    delete confirmedDocs.current[nbId];
    delete pendingTasks.current[nbId];
  }, []);

  // Alle Schreiber EINES Notizbuchs nacheinander; Text und SHA berechnet ein
  // Job erst, wenn er dran ist. Ein Job darf nie selbst runInChain für dasselbe
  // Notizbuch aufrufen (er würde auf sich selbst warten).
  const runInChain = useCallback((nbId, job) => {
    const gen = writeGen.current;
    const run = (writeChains.current[nbId] || Promise.resolve())
      .then(() => (gen === writeGen.current ? job(gen) : undefined));
    writeChains.current[nbId] = run.catch(() => {});
    return run;
  }, []);

  const conflictBanner = useCallback((nbId) => {
    const nb = notebooksRef.current.find((n) => n.id === nbId);
    setBanner({
      kind: "warn",
      text: "Das Notizbuch „" + (nb ? nb.name : nbId) + "“ wurde zwischenzeitlich auf einem anderen Gerät geändert. " +
        "Der neue Stand wurde geladen, deine Änderung wurde NICHT gespeichert – bitte noch einmal auslösen.",
    });
  }, []);

  // Ein PUT samt Nachführen des Stands – NUR innerhalb der Kette aufrufen.
  // "replaces": wartende Häkchen, die in newText bereits enthalten bzw. durch
  // ihn ersetzt sind. Ergebnis: "ok" | "conflict" (neuer Stand geladen) |
  // "missing" (Konflikt, Datei gibt es nicht mehr) | "unreadable" (Konflikt,
  // Nachladen gescheitert) | "error" | "stale" (anderes Repo) | "gone"
  // (Notizbuch unbekannt).
  const putNotebook = useCallback(async (cfg, nbId, newText, message, replaces, gen) => {
    const now = settingsRef.current;
    if (gen !== writeGen.current || !now || now.owner !== cfg.owner || now.repo !== cfg.repo) return "stale";
    const nb = notebooksRef.current.find((n) => n.id === nbId);
    if (!nb) return "gone";
    setSaveState("saving");
    try {
      const put = await ghPutFile(cfg, nb.path, utf8ToB64(newText), message, docShas.current[nbId] || undefined);
      if (gen !== writeGen.current) return "stale";
      dropTasks(nbId, replaces);
      setConfirmed(nbId, newText, put.sha);
      // v7.52.2 (Review-Finding 1b, DECISIONS #110): das Inkrement landet
      // IMMER im Cache – auch für ein NICHT-aktives Notizbuch (Cross-
      // Notizbuch-Op über das "notebook"-Feld, siehe send()/"Ops nach
      // Ziel-Notizbuch gruppieren" weiter unten) – angezeigt (setMeta) wird
      // der Wert weiterhin nur, wenn nbId aktiv ist.
      const bumped = bumpMetaCount(metaCache.current, nbId, Date.now());
      if (nbId === activeNbRef.current) setMeta(bumped);
      // v7.52.2 (Review-Nachbesserung, Finding 2, DECISIONS #110): war die
      // Basis unbekannt (kein vorheriger Cache-Eintrag, z. B. Cross-
      // Notizbuch-Commit auf ein in dieser Session nie besuchtes Buch),
      // bleibt "count" bewusst null statt einer geratenen "1" – ein sofortiger
      // Nachhol-Abruf holt den ECHTEN Stand (N+1) statt zu raten.
      if (bumped.count === null) refreshMeta(cfg, nbId, nb.path);
      setSaveState("saved");
      setStorageError(null);
      return "ok";
    } catch (e) {
      if (gen !== writeGen.current) return "stale";
      if (e instanceof ShaConflictError) {
        let found = false;
        try {
          const f = await ghGetFile(cfg, nb.path);
          if (gen !== writeGen.current) return "stale";
          found = !!f;
          if (f) adoptRemote(nbId, f.text, f.sha);
          // v7.52.2 (Review-Finding 1b): "nbId" statt implizit des aktiven
          // Notizbuchs – der Konflikt-Reload betrifft das COMMITTETE Buch,
          // das nicht zwangsläufig das aktive ist; der Race-Guard in
          // refreshMeta() sorgt dafür, dass die Anzeige trotzdem nur bei
          // Übereinstimmung mit dem aktiven Notizbuch aktualisiert wird.
          refreshMeta(cfg, nbId, nb.path);
        } catch (e2) {
          setSaveState("saved");
          return "unreadable";
        }
        setSaveState("saved");
        return found ? "conflict" : "missing";
      }
      setSaveState("error");
      setStorageError(e && e.message ? e.message : String(e));
      return "error";
    }
  }, [refreshMeta, setConfirmed, adoptRemote, dropTasks]);

  // Wartende Häkchen in Klickreihenfolge speichern, je Häkchen ein Commit.
  // Bei echtem SHA-Konflikt EINMAL auf den neuen Stand anwenden; bei einem
  // Netzfehler bleiben sie liegen (nächstes Häkchen bzw. nächster Abgleich).
  const drainTasks = useCallback(async (nbId, gen) => {
    let conflicted = null;
    const giveUp = (task) => {
      dropTasks(nbId, [task]);
      deriveDoc(nbId);
      if (conflicted === task) { conflictBanner(nbId); return; }
      // Ohne SHA-Konflikt kann auch die eigene Änderung (Chat) die Ursache sein.
      const nb = notebooksRef.current.find((n) => n.id === nbId);
      setBanner({
        kind: "warn",
        text: "Ein Häkchen im Notizbuch „" + (nb ? nb.name : nbId) + "“ wurde NICHT gespeichert: " +
          "Der Punkt wurde inzwischen geändert oder gelöscht.",
      });
    };
    while (gen === writeGen.current) {
      const task = (pendingTasks.current[nbId] || [])[0];
      if (!task) return;
      const base = confirmedDocs.current[nbId];
      const next = base === undefined ? null : applyTaskIntent(base, task);
      if (next === null) { giveUp(task); continue; }
      if (next === base) { // schon gespeichert
        dropTasks(nbId, [task]);
        if (!pendingTasks.current[nbId].length) { setSaveState("saved"); setStorageError(null); }
        continue;
      }
      const result = await putNotebook(settingsRef.current, nbId, next, task.msg, [task], gen);
      if (result === "ok") continue;
      if (result === "missing") { giveUp(task); continue; }
      if (result !== "conflict") {
        if (result === "unreadable") {
          setSaveState("error");
          setStorageError("Häkchen noch nicht gespeichert: neuer Stand nicht ladbar");
        }
        return;
      }
      if (conflicted === task) giveUp(task);
      else conflicted = task;
    }
  }, [putNotebook, dropTasks, deriveDoc, conflictBanner]);

  const saveTasks = useCallback((nbId) => {
    runInChain(nbId, (gen) => drainTasks(nbId, gen)).catch(() => {});
  }, [runInChain, drainTasks]);

  // Schreiben eines Notizbuchs durch alle ANDEREN Schreiber (Chat, Editor,
  // Umbenennen, Wiederherstellen, Import): erst die wartenden Häkchen, dann
  // write(commit). commit() liefert true bei Erfolg; bei SHA-Konflikt ist der
  // Remote-Stand geladen und der Nutzer informiert, nichts überschrieben.
  // Text aus docCache erst INNERHALB von write() bauen. Wer den Text schon
  // vorher hat und damit alles ersetzt, übergibt "since" (foreignRev, auf dem
  // er beruht): Kam seither Fremdes dazu, wird nicht geschrieben.
  const writeNotebook = useCallback((nbId, write, since) => runInChain(nbId, async (gen) => {
    await drainTasks(nbId, gen);
    if (since !== undefined && since !== (foreignRev.current[nbId] || 0)) {
      conflictBanner(nbId);
      return false;
    }
    return write(async (cfg, newText, message) => {
      // Ersetzt ist nur, was im bestätigten Stand eine Zeile hat; ein nicht
      // mehr anwendbares Häkchen bleibt und wird beim Speichern gemeldet.
      const base = confirmedDocs.current[nbId];
      const replaced = (pendingTasks.current[nbId] || [])
        .filter((t) => base !== undefined && applyTaskIntent(base, t) !== null);
      const result = await putNotebook(cfg, nbId, newText, message, replaced, gen);
      if (result === "ok") ownRev.current[nbId] = (ownRev.current[nbId] || 0) + 1;
      if (result === "conflict" || result === "missing" || result === "unreadable") conflictBanner(nbId);
      return result === "ok";
    });
  }), [runInChain, drainTasks, putNotebook, conflictBanner]);

  /* ---------- Verbinden & Laden ---------- */
  const connect = useCallback(async (cfg) => {
    setConnecting(true);
    setConnectError(null);
    // v7.57.1-Nachbesserung (Review-Fund 🔴, DECISIONS #120): die Erst-
    // Fassung hat hier die Basis für den Schnellnotizen-Merge bei JEDEM
    // Reconnect (connectEpoch > 0) pauschal auf "unbekannt" ({}) zurück-
    // gesetzt – mit der Absicht, einen Reconnect auf ein ANDERES Daten-Repo
    // nicht mit der Basis des VORHER verbundenen Repos zu mergen. "Basis
    // unbekannt" bedeutet in mergeQuickNotes() aber "reine VEREINIGUNG ohne
    // Löschung" – das mischte die noch im UI stehenden lokalen Post-its des
    // ALTEN Repos per Vereinigung in das NEUE Repo und schrieb sie dort
    // zurück (Live-Beleg Probe R4). Fix: das Ziel-Repo mit dem VORHER
    // verbundenen vergleichen (settingsRef.current ist an dieser Stelle noch
    // der ALTE Stand, siehe Zuweisung weiter unten in dieser Funktion). Bei
    // einem FREMDEN Repo gilt "lokal == Basis" direkt am Merge-Aufruf (siehe
    // unten) – der lokale UI-Stand gehört zum alten Repo und ist für das neue
    // bedeutungslos, Remote entscheidet dann vollständig (inkl. Löschungen).
    // Bei einem Reconnect auf DASSELBE Repo (z. B. nur ein neuer API-Key)
    // bleibt die echte Basis erhalten, damit ein noch nicht geschriebener
    // lokaler Text nicht verloren geht. Der ALLERERSTE connect() einer
    // Sitzung (connectEpoch.current === 0, egal welches Repo) bleibt wie
    // bisher unangetastet – die aus dem localStorage-Cache geladene Basis
    // (quickNotesCacheRef, siehe useRef oben) darf dort nicht verworfen
    // werden (sonst genau der ursprüngliche E2-Bug, siehe DECISIONS #119).
    const prevCfg = settingsRef.current;
    const sameRepo = !!prevCfg && prevCfg.owner === cfg.owner && prevCfg.repo === cfg.repo;
    const foreignRepo = connectEpoch.current > 0 && !sameRepo;
    const shasBefore = { ...docShas.current };
    try {
      await ghCheckRepo(cfg);

      // State laden (Chat, Modell, Klappzustände, aktives Notizbuch)
      let nChat = [WELCOME];
      let nModel = MODELS[0].id;
      let nCollapsedAll = {};
      let wantActive = null;
      let wantOrder = [];
      // null = state.json kennt noch keine Schnellnotizen → lokale
      // (localStorage-)Notizen bleiben und werden beim nächsten Write
      // migriert; sonst gilt der Repo-Stand.
      let nQuick = null;
      // Alt-state.json OHNE "autocorrect"-Feld (vor v7.25): sanitize
      // liefert für data.autocorrect === undefined bereits die Defaults
      // (Master-Toggle an, alle defaultEnabled-Kategorien aktiv).
      let nAutocorrect = sanitizeAutocorrectConfig(null);
      const st = await ghGetFile(cfg, STATE_PATH);
      stateSha.current = st ? st.sha : null;
      if (st) {
        try {
          const data = JSON.parse(st.text);
          if (Array.isArray(data.chat) && data.chat.length) nChat = data.chat;
          // v7.57 (DECISIONS #117): normalizeModelId statt MODELS.some(...) –
          // eine gespeicherte Legacy-ID (z. B. "claude-fable-5" vor dem
          // Modell-Generationswechsel) wählt jetzt automatisch ihren
          // Nachfolger, statt beim Laden stillschweigend auf MODELS[0] zu
          // verspringen (bisheriges Verhalten bei einer unbekannten ID –
          // "nModel" ist bereits mit MODELS[0].id vorbelegt, siehe oben).
          nModel = normalizeModelId(data.model, nModel);
          if (data.collapsed && typeof data.collapsed === "object") {
            // v1: flache Map mit "s:"-Keys → dem Root-Notizbuch zuordnen
            const keys = Object.keys(data.collapsed);
            nCollapsedAll = keys.length && keys.every((k) => k.startsWith("s:"))
              ? { [ROOT_NB_ID]: data.collapsed }
              : data.collapsed;
          }
          if (typeof data.active === "string") wantActive = data.active;
          if (Array.isArray(data.order)) wantOrder = data.order.filter((x) => typeof x === "string");
          if (data.quicknotes && typeof data.quicknotes === "object" && !Array.isArray(data.quicknotes)) {
            // Nur wohlgeformte Einträge (Arrays) übernehmen
            nQuick = Object.fromEntries(
              Object.entries(data.quicknotes).filter(([, v]) => Array.isArray(v))
            );
          }
          nAutocorrect = sanitizeAutocorrectConfig(data.autocorrect);
        } catch (e) { /* defekter State → Defaults */ }
      }

      // Globales Gedächtnis laden (v7.16, notizbuchübergreifend, eigene
      // Datei – siehe MEMORY_PATH). Fehlt sie (frisches/altes Repo ohne
      // Gedächtnis), bleibt sie leer und wird erst beim ersten Schreiben
      // angelegt (siehe commitMemory).
      const memFile = await ghGetFile(cfg, MEMORY_PATH);
      memorySha.current = memFile ? memFile.sha : null;
      memoryRef.current = memFile ? memFile.text : "";
      setMemory(memoryRef.current);

      // Notizbücher entdecken: Root-Datei + notizbuecher/-Ordner.
      // Der Name kommt aus der H1-Titelzeile der Datei (selbstheilend).
      const foundNbs = [];
      const rootFile = await ghGetFile(cfg, "wissensbasis.md");
      if (rootFile) foundNbs.push({ id: ROOT_NB_ID, path: "wissensbasis.md", file: rootFile });
      const nbFiles = await ghListDir(cfg, "notizbuecher");
      for (const f of nbFiles) {
        const m = /^([a-z0-9-]+)\.md$/i.exec(f.name);
        if (!m || m[1].toLowerCase() === ROOT_NB_ID) continue; // Kollision mit Root vermeiden
        const file = await ghGetFile(cfg, f.path);
        if (file) foundNbs.push({ id: m[1].toLowerCase(), path: f.path, file });
      }
      if (!foundNbs.length) {
        const put = await ghPutFile(cfg, "wissensbasis.md", utf8ToB64(INITIAL_DOC), "Initiale Wissensbasis");
        foundNbs.push({ id: ROOT_NB_ID, path: "wissensbasis.md", file: { text: INITIAL_DOC, sha: put.sha } });
      }
      const nbs = [];
      const cache = {};
      const shas = {};
      for (const f of foundNbs) {
        nbs.push({ id: f.id, path: f.path, name: nameFromDoc(f.file.text, f.id) });
        cache[f.id] = f.file.text;
        shas[f.id] = f.file.sha;
      }
      // Dropdown-Reihenfolge aus state.json anwenden; Unbekanntes hinten
      // in Discovery-Reihenfolge (sort ist stabil).
      const pos = new Map(wantOrder.map((id, i) => [id, i]));
      nbs.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
      const active = nbs.some((n) => n.id === wantActive) ? wantActive : nbs[0].id;
      const activePath = nbs.find((n) => n.id === active).path;

      const files = await ghListDir(cfg, "bilder");
      const idx = {};
      for (const f of files) {
        const m = /^([a-zA-Z0-9]+)\.(jpg|jpeg|png|webp|gif)$/i.exec(f.name);
        if (m) idx[m[1]] = f.path;
      }
      imgIndex.current = idx;
      failedImgs.current = new Set();
      versionCache.current = new Map();
      // v7.52.2 (Review-Nachbesserung, Finding 1(d), DECISIONS #110): der
      // Versionszähler-Cache gehört zur VERBINDUNG, nicht zum bloßen
      // Notizbuch-NAMEN – ein anderes Daten-Repo hat eine andere
      // Commit-Historie, selbst wenn eine nbId (z. B. ROOT_NB_ID
      // "wissensbasis") in BEIDEN Repos existiert. Ohne diesen Reset zeigte
      // ein Reconnect auf ein anderes Repo bis zur ersten Antwort (oder bei
      // einem fehlschlagenden ersten Abruf sogar dauerhaft) den Zähler des
      // ALTEN Repos an. Die Epoche wird gleichzeitig erhöht, damit eine noch
      // unterwegs befindliche Antwort AUS der alten Verbindung (die nach
      // diesem Reset erst eintrifft) den frisch geleerten Cache nicht wieder
      // mit einem fremden Wert befüllt (siehe refreshMeta/isStaleResponse).
      metaCache.current = new Map();
      connectEpoch.current += 1;

      // Notizbuch-Icons laden (icons/<nbId>.png, parallel). Icons sind Deko:
      // Fehler hier dürfen das Verbinden nicht verhindern.
      const icons = {};
      iconShas.current = {};
      try {
        const iconFiles = await ghListDir(cfg, "icons");
        await Promise.all(iconFiles.map(async (f) => {
          const m = /^([a-z0-9-]+)\.png$/i.exec(f.name);
          if (!m) return;
          iconShas.current[m[1].toLowerCase()] = f.sha;
          try {
            const blob = await ghGetBlob(cfg, f.path);
            if (blob) icons[m[1].toLowerCase()] = await blobToDataURL(blob.slice(0, blob.size, "image/png"));
          } catch (e) { /* Icon fehlt dann eben – Standard-Logo greift */ }
        }));
      } catch (e) { /* icons/ nicht lesbar – Standard-Logos reichen */ }
      setNbIcons(icons);

      // Hintergrundwissen entdecken: wissen/<nbId>/ pro Notizbuch (parallel)
      const kIdx = {};
      await Promise.all(nbs.map(async (nb) => {
        const kFiles = await ghListDir(cfg, knowledgeDir(nb.id));
        const names = new Set(kFiles.map((f) => f.name));
        const items = kFiles
          .filter((f) => !isExtractPath(f.name))
          .map((f) => ({ name: f.name, path: f.path, extractPath: extractPathFor(f.path) }));
        // Extrakt-only-Dateien (Original war über 25 MB und wurde nicht
        // gespeichert): am Extrakt erkennen, dem kein Original gegenübersteht.
        for (const f of kFiles) {
          if (!isExtractPath(f.name)) continue;
          const orig = f.name.replace(/\.extrakt\.md$/i, "");
          if (!names.has(orig)) items.push({ name: orig, path: null, extractPath: f.path });
        }
        if (items.length) kIdx[nb.id] = items;
      }));
      knowledgeIndex.current = kIdx;
      knowledgeTexts.current = {};

      // v7.57.1 (DECISIONS #119, E2E-Befund E2): 3-Wege-Merge statt "Remote
      // gewinnt pro Notizbuch, komplett" – die alte Regel überschrieb einen
      // lokal bereits getippten, aber wegen des 2,5-s-Debounce/300-ms-Cache-
      // Writes noch nicht ins Repo geschriebenen Text nach einem Reload
      // ersatzlos (siehe mergeQuickNotes/quicknotesBaseRef). lastSavedState
      // spiegelt weiterhin den ROHEN Remote-Stand – weicht der Merge davon
      // ab, erkennt der Save-Effect das (payload !== lastSavedState) und
      // pusht die Nachsynchronisation automatisch.
      // v7.57.1-Nachbesserung (Review-Fund 🟡, DECISIONS #121): der
      // foreignRepo-Schutz griff bisher NUR innerhalb "if (nQuick)" – hatte
      // das NEUE Repo gar keine state.json oder keine quicknotes darin
      // (nQuick === null, frisches/altes Daten-Repo), blieben die lokalen
      // Post-its des ALTEN Repos im UI stehen und wurden vom Save-Effect
      // anschließend IN DAS NEUE Repo zurückgeschrieben (Review-Belege F1/F2
      // – dieselbe Klasse wie R4, nur ohne quicknotes-Feld). Bei einem
      // fremden Repo gilt "kein Feld" wie "Remote hat (noch) nichts", NICHT
      // wie "unverändert" – NUR bei einem Reconnect auf DASSELBE Repo bleibt
      // "null" weiterhin "lokalen Stand unangetastet lassen" (Migrationsfall
      // altes state.json, siehe DECISIONS #119).
      const effQuick = nQuick || (foreignRepo ? {} : null);
      lastSavedState.current = serializeState(nChat, nModel, nCollapsedAll, active, nbs.map((n) => n.id), effQuick || {}, nAutocorrect);
      if (effQuick) {
        // foreignRepo (siehe Kommentar am Funktionsanfang): "lokal == Basis"
        // erzwingt für JEDE ID sameQuickNote(l,b)===true, Remote entscheidet
        // dadurch vollständig (inkl. Löschungen) statt einer Vereinigung. Die
        // Basis MUSS hier (synchron) in eine lokale Konstante kopiert werden
        // – der Updater unten läuft ERST später, quickNotesBaseRef.current
        // ist bis dahin schon auf "effQuick" umgebogen (nächste Zeile).
        const quickBase = quickNotesBaseRef.current;
        setQuickNotesAll((loc) => mergeQuickNotes(foreignRepo ? loc : quickBase, loc, effQuick));
        quickNotesBaseRef.current = effQuick;
      }
      // v7.65 (DECISIONS #147): Stand, Repo-Einstellungen und Verbindung
      // wechseln zusammen (kein await bis settingsRef unten) – sonst träfe ein
      // Häkchen den Text des neuen Repos mit den Zugangsdaten des alten.
      if (!sameRepo) {
        writeGen.current += 1;
        writeChains.current = {};
        pendingTasks.current = {};
        confirmedDocs.current = {};
        docShas.current = {};
        docCache.current = {};
      }
      setNotebooks(nbs);
      notebooksRef.current = nbs;
      setActiveNb(active);
      activeNbRef.current = active;
      for (const id of Object.keys(cache)) {
        // Wurde während des Ladens gespeichert, ist der gelesene Stand
        // womöglich älter als der bestätigte.
        // Ohne bestätigten Stand (währenddessen vergessen) gibt es nichts
        // abzuleiten – dann gilt das Gelesene.
        if (sameRepo && confirmedDocs.current[id] !== undefined && docShas.current[id] !== shasBefore[id]) deriveDoc(id);
        else adoptRemote(id, cache[id], shas[id]);
      }
      setDoc(docCache.current[active]);
      setChat(nChat);
      setModel(nModel);
      setCollapsedAll(nCollapsedAll);
      setAutocorrect(nAutocorrect);
      setSettings(cfg);
      settingsRef.current = cfg;
      setConnected(true);
      setShowSettings(false);
      setSaveState("saved");
      setStorageError(null);
      setBanner(null);
      // Inzwischen gelöschte Notizbücher vergessen; wartende Häkchen melden.
      for (const id of Object.keys(confirmedDocs.current)) {
        if (id in cache) continue;
        if ((pendingTasks.current[id] || []).length) conflictBanner(id);
        forgetNotebook(id);
      }
      // v7.52.2 (Review-Nachbesserung, Finding 1(d)): SOFORT den (nach dem
      // Reset oben stets leeren) Cache-Stand zeigen, VOR dem asynchronen
      // Abruf – wie switchNotebook: der Zähler des ALTEN Repos bleibt dadurch
      // nie auch nur kurz auf dem Bildschirm stehen (UNKNOWN_META → "…").
      setMeta(resolveMetaForDisplay(metaCache.current, active));
      refreshMeta(cfg, active, activePath);
      // Nach erfolgreichem Verbinden (v7.30): owner/repo aus der sichtbaren
      // URL nehmen – saubere Adresse, keine Verwirrung beim Teilen. Läuft
      // bei JEDEM erfolgreichen connect() (auch ohne Prefill-Herkunft), ist
      // aber ein reines No-op, falls die Parameter gar nicht in der URL
      // standen (stripUrlParams prüft das selbst).
      stripUrlParams(["owner", "repo"]);
      return true;
    } catch (e) {
      setConnectError(e && e.message ? e.message : String(e));
      setShowSettings(true);
      return false;
    } finally {
      setConnecting(false);
      setLoaded(true);
    }
  }, [refreshMeta, adoptRemote, deriveDoc, forgetNotebook, conflictBanner]);

  // Sicherheits-Härtung (v7.30, siehe DECISIONS): Zugangsdaten-artige
  // Parameter werden NIE gelesen (findSensitiveUrlParams/parseConnectPrefill
  // oben kennen ausschließlich "owner"/"repo") – stehen sie trotzdem in der
  // URL (z. B. ein versehentlich geteilter Link mit eingebettetem Token),
  // werden sie aus der sichtbaren Adresse entfernt und die Konsole warnt.
  // Läuft UNABHÄNGIG vom Verbindungsstatus (Härtung greift immer, nicht nur
  // im unverbundenen Fall).
  useEffect(() => {
    const sensitive = findSensitiveUrlParams(window.location.search);
    if (sensitive.length) {
      stripUrlParams(sensitive);
      console.warn("Zugangsdaten gehören nie in URLs – Parameter entfernt: " + sensitive.join(", "));
    }
  }, []);

  useEffect(() => {
    const s = loadSettings();
    if (s) {
      settingsRef.current = s;
      setSettings(s);
      // Link-Provider-Registry (v7.9): markdown.jsx/DocEditor.jsx lesen sie
      // über getLinkProviders() – kein neues Prop quer durch beide
      // Komponentenbäume (siehe DECISIONS).
      setLinkProviders(s.linkProviders || []);
      connect(s);
    } else {
      setChat([WELCOME]);
      setSaveState("off");
      setShowSettings(true);
      setLoaded(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveSettings = async (cfg) => {
    const ok = await connect(cfg);
    if (ok) {
      saveSettings(cfg);
      setLinkProviders(cfg.linkProviders || []);
    }
  };

  // Link-Provider SOFORT persistieren (v7.13, E2E-Finding 🟡: bisher wurden
  // Provider-Änderungen NUR beim Klick auf "Speichern & Verbinden" in
  // localStorage geschrieben – schloss der Nutzer den Dialog stattdessen per
  // X, gingen frisch angelegte/bearbeitete/gelöschte Provider still
  // verloren, ohne jeden Hinweis). SettingsDialog ruft diesen Callback bei
  // JEDER Provider-Listenänderung (Hinzufügen/Bearbeiten-Übernehmen/Löschen)
  // auf, unabhängig vom restlichen Verbinden-Formular (owner/repo/pat/
  // apiKey bleiben rein lokaler Dialog-Zustand, wie bisher – nur die
  // Provider-Liste wird hier separat behandelt). NUR wirksam, wenn bereits
  // ein verbundener Settings-Stand existiert (settingsRef.current !== null):
  // ohne bestehendes owner/repo/pat/apiKey gäbe es nichts, in das sich die
  // Provider-Liste sinnvoll einfügen ließe – loadSettings() verlangt
  // zwingend alle vier Felder (lib/settings.js), ein Objekt NUR mit
  // linkProviders würde beim nächsten Laden als "nicht verbunden" verworfen
  // und müsste die gesamte connected-Logik (an vielen Stellen in App.jsx an
  // settingsRef.current/connected geknüpft) unnötig verkomplizieren. Im
  // Erststart-/unverbundenen Fall bleiben Provider deshalb bewusst NUR im
  // Dialog-State (wie vor v7.13) und werden erst mit "Speichern &
  // Verbinden" übernommen – SettingsDialog zeigt dafür einen Hinweistext,
  // solange hasSettings falsch ist (siehe dort).
  const handleProvidersChange = (list) => {
    if (!settingsRef.current) return;
    const next = { ...settingsRef.current, linkProviders: list };
    settingsRef.current = next;
    setSettings(next);
    saveSettings(next);
    setLinkProviders(list);
  };

  const handleLogout = () => {
    clearSettings();
    setLinkProviders([]);
    window.location.reload();
  };

  // AutoKorrektur-Änderungen aus dem SettingsDialog (v7.25) – anders als
  // Link-Provider (v7.13, handleProvidersChange oben) KEIN eigener
  // Sofort-Commit: die Konfiguration ist Teil von state.json, der
  // bestehende debounced Save-Effect (siehe useEffect mit serializeState
  // oben) greift bereits, sobald sich der State-Wert ändert. Der Abschnitt
  // im SettingsDialog erscheint ohnehin NUR bei bestehender Verbindung
  // (hasSettings, siehe dort) – der Erststart-Randfall von
  // handleProvidersChange (Provider bleiben ohne Verbindung nur im
  // Dialog-State) entfällt hier dadurch von vornherein.
  const handleAutocorrectChange = (cfg) => {
    setAutocorrect(sanitizeAutocorrectConfig(cfg));
  };

  // Gedächtnis-Speichern-Knopf im SettingsDialog (v7.16): eigener, vom
  // "Speichern & Verbinden"-Formular UNABHÄNGIGER Schreibpfad (Muster
  // v7.9/v7.13, siehe handleProvidersChange oben) – sofortiges Persistieren
  // bei Klick, X-Schließen des Dialogs verwirft höchstens eine ungespeicherte
  // Textarea-Eingabe (siehe Hinweistext am Knopf in SettingsDialog.jsx).
  // Nutzt DENSELBEN Schreibpfad wie modellgetriebene memory-Ops (siehe
  // commitMemory): eine einzelne memory_replace-Op ersetzt den kompletten
  // Text, SHA-Konflikte werden dort einheitlich behandelt.
  const handleMemorySave = async (text) => {
    if (!connectedRef.current || !settingsRef.current) return;
    await commitMemory(settingsRef.current, [{ type: "memory_replace", content: text }]);
  };

  /* ---------- state.json speichern (debounced, Konflikt = Neuversuch) ---------- */
  const flushState = useCallback(async (cfg, payload) => {
    stateFlushing.current += 1;
    try {
      try {
        const put = await ghPutFile(cfg, STATE_PATH, utf8ToB64(payload), "Chat & Einstellungen aktualisiert", stateSha.current || undefined);
        stateSha.current = put.sha;
      } catch (e) {
        if (e instanceof ShaConflictError) {
          // Parallel geändert (z. B. am Handy): neu lesen. v7.57.1 (DECISIONS
          // #119, Probe P6): Schnellnotizen werden jetzt GEMERGT
          // (mergeQuickNotes) statt den Remote-Stand blind zu überschreiben –
          // vorher gewann hier IMMER der lokale Stand, ein zwischenzeitliches
          // Post-it eines anderen Geräts ging ersatzlos verloren.
          // v7.57.1-NACHBESSERUNG (Review-Fund 🔴🔴, DECISIONS #120): Chat
          // bleibt bewusst Last-Writer-Wins (lokal) wie VOR v7.57.1 – die
          // Erst-Fassung hat den Remote-Chat hier per mergeChats() (reine
          // Vereinigung OHNE Löschsemantik) zurückgemischt. mergeChats holt
          // dadurch einen gerade per "Chat archivieren" geleerten Chat
          // (setChat([WELCOME])) wieder zurück, sobald der anschließende
          // Flush in genau diesen Konfliktpfad läuft (Live-Beleg Probe R2).
          // Modell/collapsed/order/autocorrect bleiben ebenfalls Last-Writer-
          // Wins (lokal) wie bisher – siehe DECISIONS #119, Restrisiko.
          const cur = await ghGetFile(cfg, STATE_PATH);
          let mergedPayload = payload;
          let mergedQuick = null;
          let flushedQuick = null;
          try {
            const remoteData = cur ? JSON.parse(cur.text) : null;
            const localData = JSON.parse(payload);
            flushedQuick = localData.quicknotes || {};
            if (remoteData) {
              // v7.57.1-Nachbesserung: fehlt "quicknotes" im Remote-Stand
              // (altes Gerät/state.json), gilt wie bei connect()/
              // maybeRefresh() "unverändert" (remote=null in mergeQuickNotes)
              // statt einer leeren Liste – eine leere Liste würde sonst als
              // "Remote hat alles gelöscht" gewertet.
              const remoteQuick = remoteData.quicknotes && typeof remoteData.quicknotes === "object" && !Array.isArray(remoteData.quicknotes)
                ? remoteData.quicknotes : null;
              mergedQuick = mergeQuickNotes(quickNotesBaseRef.current, flushedQuick, remoteQuick);
              mergedPayload = serializeState(
                localData.chat, localData.model, localData.collapsed, localData.active,
                localData.order, mergedQuick, localData.autocorrect
              );
            }
          } catch (e2) { /* Remote nicht lesbar/parsebar – lokalen Stand unverändert schreiben */ }
          const put2 = await ghPutFile(cfg, STATE_PATH, utf8ToB64(mergedPayload), "Chat & Einstellungen aktualisiert", cur ? cur.sha : undefined);
          stateSha.current = put2.sha;
          if (mergedQuick) {
            // v7.57.1-NACHBESSERUNG (Review-Fund 🔴🔴, DECISIONS #120): NICHT
            // mehr direkt `setQuickNotesAll(() => mergedQuick)` – das hätte
            // JEDE Eingabe verworfen, die WÄHREND dieser Konfliktauflösung
            // (die drei await oben: PUT/GET/PUT) im UI entstanden ist. Der
            // Updater merged deshalb GEGEN DEN AKTUELLEN State, mit dem zu
            // BEGINN dieses Flushs bekannten Stand ("flushedQuick") als
            // Basis – weicht der aktuelle State davon ab, ist das eine
            // Eingabe NACH dem Payload-Snapshot und gewinnt (Live-Beleg
            // Probe R1: "Text A" -> Konflikt -> währenddessen "Text A und
            // mehr" getippt -> blieb vorher bei "Text A" stehen).
            quickNotesBaseRef.current = mergedQuick;
            setQuickNotesAll((cur2) => mergeQuickNotes(flushedQuick, cur2, mergedQuick));
            // KEIN saveQuickNotesCache() hier – der 300-ms-Cache-Effect (s.
            // dort) schreibt ohnehin den echten (gerade gemergten) State mit
            // der neuen Basis, sobald quickNotesAll sich dadurch ändert.
          }
          lastSavedState.current = mergedPayload;
          setSaveState("saved");
          setStorageError(null);
          return;
        }
        throw e;
      }
      // Basis für den Schnellnotizen-Merge ist jetzt der GESCHRIEBENE Stand
      // (v7.57.1, DECISIONS #119) – "bei Erfolg die Basis setzen".
      try {
        const written = JSON.parse(payload).quicknotes || {};
        quickNotesBaseRef.current = written;
        // v7.57.1-NACHBESSERUNG (Review-Fund 🟡🟡, DECISIONS #120): NICHT
        // mehr `saveQuickNotesCache(written, written)` – "written" ist der
        // Stand zu BEGINN dieses Flushs (payload-Snapshot). Wurde währenddessen
        // (PUT lief noch) weitergetippt, hatte der 300-ms-Cache-Effekt diesen
        // neueren Text zwischenzeitlich schon geschrieben; das Zurückschreiben
        // von "written" hätte ihn wieder auf den ALTEN Stand zurückgesetzt –
        // ohne ein pagehide/visibilitychange DANACH wäre er beim nächsten
        // Laden verloren (dieselbe E2-Fehlerklasse, nur ohne SHA-Konflikt).
        // stateRef.current spiegelt IMMER den aktuellen React-State (Ref-
        // Effect ist vor diesem Save-Effect deklariert, siehe dort) – jede
        // Abweichung von "written" ist damit eine echte, neuere Änderung.
        saveQuickNotesCache(stateRef.current.quickNotesAll, written);
      } catch (e3) { /* payload ist unser eigenes serializeState()-Ergebnis, sollte nie werfen */ }
      lastSavedState.current = payload;
      setSaveState("saved");
      setStorageError(null);
    } catch (e) {
      setSaveState("error");
      setStorageError(e && e.message ? e.message : String(e));
    } finally {
      stateFlushing.current -= 1;
    }
  }, []);

  useEffect(() => {
    if (!connected || !settingsRef.current) return;
    const payload = serializeState(chat, model, collapsedAll, activeNb, notebooks.map((n) => n.id), quickNotesAll, autocorrect);
    if (payload === lastSavedState.current) {
      // Zurück auf dem letzten gespeicherten Stand: geplanten Write verwerfen,
      // sonst schriebe der laufende Timer einen inzwischen veralteten Zustand.
      if (stateTimer.current) { clearTimeout(stateTimer.current); stateTimer.current = null; }
      statePendingSince.current = 0;
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    // v7.57.1-NACHBESSERUNG (Review-Fund 🔴🟡, DECISIONS #120): stateTimer.current
    // MUSS hier auf null gesetzt werden, nicht nur clearTimeout() – sonst
    // hält die Ref bis zum nächsten Timer-Neustart eine bereits gelöschte
    // Timer-ID fest. maybeRefresh() (Fokus-/Poll-Refresh) prüft
    // "!stateTimer.current" als Bedingung dafür, Chat/Post-its/Modell/Reihen-
    // folge eines ANDEREN Geräts zu übernehmen – mit der toten ID blieb das
    // dauerhaft blockiert, sobald einmal der maxWait-Zweig unten gegriffen
    // hatte (Live-Beleg Probe R5b).
    if (stateTimer.current) { clearTimeout(stateTimer.current); stateTimer.current = null; }
    const cfg = settingsRef.current;
    // v7.57.1 (DECISIONS #119, Probe P7): maxWait gegen Dauertippen mit
    // Pausen unter 2,5 s – ohne diese Grenze verschob jede neue Änderung den
    // Debounce beliebig weit in die Zukunft, ein Reload konnte dadurch auch
    // nach vielen Sekunden ununterbrochenen Tippens noch alles verlieren.
    if (statePendingSince.current && Date.now() - statePendingSince.current >= STATE_MAX_WAIT) {
      statePendingSince.current = 0;
      flushState(cfg, payload);
      return;
    }
    if (!statePendingSince.current) statePendingSince.current = Date.now();
    stateTimer.current = setTimeout(() => {
      stateTimer.current = null;
      statePendingSince.current = 0;
      flushState(cfg, payload);
    }, 2500);
  }, [chat, model, collapsedAll, activeNb, notebooks, quickNotesAll, autocorrect, connected, flushState]);

  // v7.57.1 (DECISIONS #119): Best-effort-Flush beim Verlassen/Verstecken der
  // Seite – schließt das Zeitfenster "letzte Eingabe <300ms/<2,5s vor einem
  // Reload" (Live-Befund E2), das sonst weder im Cache noch im Repo stand.
  // ERSETZT NICHT den 3-Wege-Merge beim nächsten Laden (die eigentliche
  // Garantie) – pagehide/visibilitychange sind nicht zuverlässig (Absturz,
  // fetch-Abbruch beim Tab-Schließen), siehe Restrisiko in DECISIONS #119.
  useEffect(() => {
    const flushBeforeUnload = () => {
      saveQuickNotesCache(stateRef.current.quickNotesAll, quickNotesBaseRef.current);
      if (stateTimer.current && settingsRef.current && connectedRef.current) {
        clearTimeout(stateTimer.current);
        stateTimer.current = null;
        statePendingSince.current = 0;
        const payload = serializeState(
          stateRef.current.chat, stateRef.current.model, stateRef.current.collapsedAll,
          activeNbRef.current, notebooksRef.current.map((n) => n.id),
          stateRef.current.quickNotesAll, stateRef.current.autocorrect
        );
        flushState(settingsRef.current, payload); // Best effort, nicht abwartbar
      }
    };
    const onHidden = () => { if (document.visibilityState === "hidden") flushBeforeUnload(); };
    window.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", flushBeforeUnload);
    return () => {
      window.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flushBeforeUnload);
    };
  }, [flushState]);

  /* ---------- Globales Gedächtnis committen (v7.16) ---------- */
  // ops-basiert statt Text-basiert (anders als die Notizbuch-Commits): bei einem
  // SHA-Konflikt (paralleles Gerät oder ein zeitgleicher Speichern-Klick im
  // Einstellungen-Dialog) wird NICHT einfach der alte lokale Stand
  // überschrieben (stiller Verlust der fremden Änderung) – stattdessen wird
  // frisch gelesen und DIESELBEN ops erneut auf den frischen Stand
  // angewendet, dann EINMAL retry-committet. memory_replace ist dabei
  // bewusst basis-unabhängig (siehe lib/memory.js): der "Gedächtnis
  // speichern"-Knopf im SettingsDialog ruft diese Funktion mit genau einem
  // memory_replace-Op auf und nutzt so DENSELBEN Schreibpfad wie
  // Modell-Ops – ein Konflikt dort führt zum selben deterministischen
  // Ergebnis (die volle Retry-Anwendung überschreibt ohnehin alles).
  // Restrisiko (LWW, siehe DECISIONS): gewinnt der Konflikt ein zweites Mal
  // in Folge (zwei fast zeitgleiche Schreiber auf zwei Geräten), wird NICHT
  // endlos weiterversucht – der zweite Schreiber verliert seine Änderung
  // mit einem Banner-Hinweis.
  // Rückgabewert (v7.21, Ops-Zuverlässigkeit – siehe DECISIONS #63): jetzt
  // {committed, notApplied} statt nur eines booleans. "committed" ist true
  // nur bei einem TATSÄCHLICH ausgelösten Commit (für das 🧠-Badge im Chat) –
  // false sowohl bei einem wirkungslosen No-op (ops ergaben keine
  // inhaltliche Änderung) als auch bei einem Fehlschlag (dann steht bereits
  // ein Banner). "notApplied" listet einzelne NICHT angewendete Ops
  // (unbekannter memory_*-Typ, leerer content – siehe lib/memory.js#
  // applyMemoryOpsDetailed) für die ⚠️-Warn-Pille in send(), UNABHÄNGIG vom
  // Gesamt-Ausgang: auch wenn ANDERE Ops im selben Aufruf erfolgreich
  // committet wurden, sollen die wirkungslosen einzelnen Ops nicht
  // stillschweigend untergehen. notApplied hängt bei Gedächtnis-Ops NIE vom
  // Basistext ab (siehe applyMemoryOpsDetailed/applyOne: memory_append/
  // memory_replace werten NUR op.type/op.content aus) – beim SHA-Konflikt-
  // Retry unten auf frischem Text bleibt die Liste deshalb bewusst
  // unverändert gültig, statt ein zweites Mal berechnet zu werden.
  const commitMemory = useCallback(async (cfg, ops) => {
    const before = memoryRef.current;
    const detailed = applyMemoryOpsDetailed(before, ops);
    const notApplied = detailed.results
      .filter((r) => !r.applied)
      .map((r) => ({ type: r.type, reason: r.reason }));
    const applied = detailed.text;
    if (applied === before) return { committed: false, notApplied };
    try {
      const put = await ghPutFile(cfg, MEMORY_PATH, utf8ToB64(applied), "Gedächtnis aktualisiert", memorySha.current || undefined);
      memorySha.current = put.sha;
      memoryRef.current = applied;
      setMemory(applied);
      return { committed: true, notApplied };
    } catch (e) {
      if (e instanceof ShaConflictError) {
        try {
          const fresh = await ghGetFile(cfg, MEMORY_PATH);
          const reapplied = applyMemoryOps(fresh ? fresh.text : "", ops);
          const put2 = await ghPutFile(cfg, MEMORY_PATH, utf8ToB64(reapplied), "Gedächtnis aktualisiert", fresh ? fresh.sha : undefined);
          memorySha.current = put2.sha;
          memoryRef.current = reapplied;
          setMemory(reapplied);
          return { committed: true, notApplied };
        } catch (e2) {
          setBanner({
            kind: "warn",
            text: "Gedächtnis konnte nicht gespeichert werden (zweimal in Folge ein Konflikt): " +
              (e2 && e2.message ? e2.message : e2),
          });
          return { committed: false, notApplied };
        }
      }
      setBanner({ kind: "warn", text: "Gedächtnis konnte nicht gespeichert werden: " + (e && e.message ? e.message : e) });
      return { committed: false, notApplied };
    }
  }, []);

  /* ---------- Notizbuch-Gruppen eines NICHT verworfenen Turns committen ---------- */
  // v7.54 (Verify-then-Commit-Gate, DECISIONS #112, Spec 5.3): Auslagerung des
  // bisherigen Ergebnis-Teils der Drei-Phasen-Schleife (v7.53 Z. 1690-1740) -
  // die Entscheidung, WAS committet wird ("finalOps"/"text" je Gruppe),
  // steht bereits in "groups" (turn.js#evaluateTurn-Ergebnis bzw. die per
  // overrideOpsFor() gefilterte Override-Variante, siehe applyRejectedTurn
  // unten); diese Funktion kümmert sich NUR noch um das I/O (Commit) je
  // Gruppe, den Live-Cache-Race-Schutz (v7.53 Nacharbeit Runde 3) UND die
  // Basisprüfung des Overrides (K-🟡6).
  //
  // "groups": PlannedGroup[] mit { nbId, name, before, finalOps, text,
  // results }. "opts.requireIdenticalBase" (Override-Pfad, Spec 5.3/K-🟡6):
  // NUR committen, wenn der Live-Cache-Stand exakt dem Phase-1-"before"
  // entspricht - KEIN Re-Apply, KEIN Re-Gate (die Diff-Vorschau muss exakt
  // dem entsprechen, was committet wird). Im Normalpfad dagegen wird bei
  // einer Abweichung (toggleTask-Race) NEU angewendet und per verifyTurn()
  // gegengeprüft - eine Hard-Invariante auf dem NEUEN Zwischenstand bricht
  // die Schleife ab (Konflikt-Banner), statt eine potenziell destruktive
  // Überraschung zu committen.
  //
  // v7.66 (DECISIONS #148), nur im Normalpfad: "opts.sentRev" ist foreignRev
  // zu dem Zeitpunkt, als der Text ans Modell ging (Fremdes seither = nicht
  // speichern); "opts.lateTasks" sind die seither gesetzten Häkchen, sie gehen
  // dem Inhalt des Modells vor.
  //
  // Rückgabe { changed, conflict, notApplied2, infos2 }: "notApplied2"/
  // "infos2" sind IMMER frisch aus den TATSÄCHLICH committeten (bzw. beim
  // No-op unveränderten) Ergebnissen dieser Funktion gebildet - anders als
  // plan.notApplied/plan.infos (die auf dem Phase-1-"before" beruhen und nur
  // für die Verwerfungs-Pille/den Override-Kurzform-Text gebraucht werden,
  // siehe evaluateTurn/turn.js) spiegeln sie den tatsächlichen Commit wider.
  const commitPlannedGroups = useCallback(async (cfg, groups, commitMsg, opts = {}) => {
    const requireIdenticalBase = !!opts.requireIdenticalBase;
    const changed = []; // { id, name, ops }
    const notApplied2 = [];
    const infos2 = [];
    let conflict = false;
    for (const g of groups) {
      const outcome = await writeNotebook(g.nbId, async (commit) => {
        const base = docCache.current[g.nbId] || "";
        let text = g.text;
        let results = g.results;
        if (base !== g.before) {
          if (requireIdenticalBase) {
            // Override-Pfad (K-🟡6): die Vorschau (DiffRows) beruhte auf
            // "g.before" - ein inzwischen abweichender Live-Cache-Stand darf
            // NIE blind überschrieben werden (kein Re-Apply/Re-Gate).
            setBanner({
              kind: "warn",
              text: "Notizbuch „" + g.name + "“ hat sich seit dem Prüfhinweis geändert – bitte erneut senden.",
            });
            return "conflict";
          }
          // Normalpfad (v7.53 Nacharbeit Runde 3, Review-Fund 🟡 1): erneut
          // anwenden UND gegen den NEUEN Zwischenstand verifizieren - ein
          // zwischenzeitlicher toggleTask()-Schreibzugriff darf weder ein
          // frisch gesetztes Häkchen stillschweigend überschreiben noch (neu
          // in v7.54) eine Hard-Invariante auf dem neuen Stand auslösen.
          //
          // Nacharbeit Runde 5 (🔵 N5, Review-Fund): der bisherige direkte
          // applyOpsDetailed()+verifyTurn()-Aufruf prüfte NUR v.hard, NICHT die
          // Atomaritätsregel (A, evaluateTurn#reasons) - ein Skip UND eine
          // gewirkte destruktive Op IN DERSELBEN Gruppe auf dem NEUEN
          // Zwischenstand (das #65-Muster) hätte auf diesem speziellen
          // Re-Apply-Race-Pfad unbemerkt durchrutschen können, obwohl derselbe
          // Fall im Normalpfad (Phase 4 in evaluateTurn) längst erkannt wird.
          // Fix: evaluateTurn() für die EINZELNE Gruppe wiederverwenden statt
          // die Prüfung zu duplizieren - bei WENIGER ALS 2 Gruppen ist
          // planTurn() (turnGuard.js#planCrossNotebookHold) ohnehin ein No-op
          // ("leere Map bei <2 Gruppen ... wenn nirgends eine TARGET_WRITE-Op
          // scheitert", siehe dortiger Kommentar) - "text"/"results" bleiben
          // dadurch IDENTISCH zum bisherigen einfachen applyOpsDetailed-Aufruf,
          // "rejected" deckt jetzt zusätzlich (A) mit ab.
          const singlePlan = evaluateTurn([{ nbId: g.nbId, name: g.name, ops: g.finalOps, before: base }]);
          if (singlePlan.rejected) {
            setBanner({
              kind: "warn",
              text: "Notizbuch „" + g.name + "“ hat sich während des Speicherns geändert – Änderung nicht gespeichert, bitte erneut senden.",
            });
            return "conflict";
          }
          text = singlePlan.groups[0].text;
          results = singlePlan.groups[0].results;
        }
        for (const r of results) {
          if (!r.applied) notApplied2.push({ type: r.type, heading: r.heading, notebook: g.name, reason: r.reason });
          else if (r.note) infos2.push({ type: r.type, heading: r.heading, notebook: g.name, reason: r.note });
        }
        // Wie v7.53 (Z. 1710-1724): dokumentweite Selbstheilung NACH dem
        // Anwenden, VOR dem Commit.
        // v7.66: VOR dem Neunummerieren, damit der Inhalt des Punktes noch
        // so lautet wie beim Klick. Nicht mehr zu finden → Text des Modells.
        const ticked = applyTaskIntents(text, opts.lateTasks && opts.lateTasks[g.nbId]);
        const applied = linkifyFilePaths(renumberCitations(ticked));
        if (applied === base) return "unchanged";
        const toCommit = stripInboxPlaceholder(applied);
        return (await commit(cfg, toCommit, commitMsg)) ? "saved" : "conflict"; // Banner setzt commit()
      }, opts.sentRev ? opts.sentRev[g.nbId] || 0 : undefined);
      if (outcome === "saved") changed.push({ id: g.nbId, name: g.name, ops: g.finalOps });
      else if (outcome !== "unchanged") { conflict = true; break; }
    }
    return { changed, conflict, notApplied2, infos2 };
  }, [writeNotebook]);

  /* ---------- Bilder nachladen (aus dem Daten-Repo) ---------- */
  useEffect(() => {
    if (!loaded || !connected) return;
    const cfg = settingsRef.current;
    const ids = new Set();
    let m;
    IMG_REF_RE.lastIndex = 0;
    while ((m = IMG_REF_RE.exec(doc))) ids.add(m[1]);
    chat.forEach((c) => { if (c.imgId) ids.add(c.imgId); });
    const missing = [...ids].filter((id) => !imgMap[id] && !failedImgs.current.has(id));
    if (!missing.length) return;
    (async () => {
      const updates = {};
      for (const id of missing) {
        const path = imgIndex.current[id];
        if (!path) { failedImgs.current.add(id); continue; }
        try {
          const blob = await ghGetBlob(cfg, path);
          if (blob) updates[id] = await blobToDataURL(blob.slice(0, blob.size, mimeForName(path)));
          else failedImgs.current.add(id);
        } catch (e) { failedImgs.current.add(id); }
      }
      if (Object.keys(updates).length) setImgMap((prev) => ({ ...prev, ...updates }));
    })();
  }, [doc, chat, loaded, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- Beim Fokuswechsel Remote-Stand nachziehen ---------- */
  useEffect(() => {
    const maybeRefresh = async () => {
      const cfg = settingsRef.current;
      if (!cfg || !connectedRef.current) return;
      if (busyRef.current || editingRef.current) return;
      if (Date.now() - lastRefresh.current < 15000) return;
      lastRefresh.current = Date.now();
      const gen = writeGen.current;
      // Nach einem Netzfehler liegen gebliebene Häkchen erneut versuchen.
      for (const [id, list] of Object.entries(pendingTasks.current)) if (list.length) saveTasks(id);
      try {
        // Alle Notizbuch-Dateien nachziehen: neue entdecken, geänderte laden.
        // Die Root-SHA kommt aus dem Wurzel-Listing – so lädt der Poll das
        // Root-Dokument nur bei echter Änderung statt bei jedem Durchgang.
        // "nbReadEpoch" hält fest, auf welchem lokalen Notizbuch-Stand DIESE
        // Momentaufnahme beruht (siehe notebookEpoch-Deklaration oben) – erst
        // NACH beiden Listings gelesen wäre bereits zu spät (ein Anlegen
        // GENAU zwischen den beiden ghListDir-Aufrufen bliebe unentdeckt).
        const nbReadEpoch = notebookEpoch.current;
        const rootList = await ghListDir(cfg, "");
        const rootEntry = rootList.find((f) => f.name === "wissensbasis.md");
        const entries = [{ id: ROOT_NB_ID, path: "wissensbasis.md", sha: rootEntry ? rootEntry.sha : null }];
        const nbFiles = await ghListDir(cfg, "notizbuecher");
        for (const f of nbFiles) {
          const m = /^([a-z0-9-]+)\.md$/i.exec(f.name);
          if (m && m[1].toLowerCase() !== ROOT_NB_ID) {
            entries.push({ id: m[1].toLowerCase(), path: f.path, sha: f.sha });
          }
        }
        // Seit dem ghListDir-await kann ein send()/edit gestartet sein –
        // dann docCache/aktives Notizbuch nicht mehr anfassen. GENAUSO, wenn
        // zwischenzeitlich ein Notizbuch angelegt/gelöscht wurde (v7.47-Fix,
        // siehe DECISIONS): "entries" ist dann eine zu alte Momentaufnahme,
        // die das neue/gelöschte Notizbuch naturgemäß noch nicht kennt – ein
        // darauf gestützter Abgleich würde es fälschlich als "anderswo
        // gelöscht" behandeln (und ggf. das aktive Notizbuch wegschalten).
        // Der nächste, 15s-gedrosselte Durchlauf holt eine frische Liste.
        if (busyRef.current || editingRef.current || notebookEpoch.current !== nbReadEpoch || gen !== writeGen.current) return;
        let nbsChanged = false;
        const reconciled = reconcileNotebooksWithRemote(
          notebooksRef.current, activeNbRef.current, entries.map((e) => e.id)
        );
        // Immer eine FRISCHE Kopie (auch im "changed:false"-Fall liefert
        // reconcileNotebooksWithRemote dieselbe Referenz wie
        // notebooksRef.current zurück) - der Schleife unten mutiert "nbs"
        // ggf. per push/Index-Zuweisung; träfe das die IDENTISCHE Referenz,
        // die React bereits als "notebooks"-State kennt, würde
        // "setNotebooks(nbs)" unten wegen Object.is-Gleichheit KEINEN
        // Re-Render auslösen, selbst wenn "nbsChanged" true ist.
        let nbs = [...reconciled.notebooks];
        if (reconciled.changed) {
          nbsChanged = true;
          for (const rid of reconciled.removedIds) {
            if ((pendingTasks.current[rid] || []).length) conflictBanner(rid);
            forgetNotebook(rid);
          }
          setCollapsedAll((prev) => {
            const next = { ...prev };
            for (const rid of reconciled.removedIds) delete next[rid];
            return next;
          });
          setQuickNotesAll((prev) => {
            const next = { ...prev };
            for (const rid of reconciled.removedIds) delete next[rid];
            return next;
          });
          if (reconciled.activeId !== activeNbRef.current) {
            const nextActive = nbs.find((n) => n.id === reconciled.activeId);
            setActiveNb(reconciled.activeId);
            activeNbRef.current = reconciled.activeId;
            setDoc(docCache.current[reconciled.activeId] ?? INITIAL_DOC);
            setActiveSec(0);
            // v7.52.2 (Review-Finding 1, DECISIONS #110): sofort den
            // gecachten (oder "unbekannt")-Stand zeigen, wie bei
            // switchNotebook (siehe dort) – dieser Reconcile kann das aktive
            // Notizbuch wegschalten (remote gelöscht), der bis dahin
            // angezeigte Zähler gehörte sonst kurz zum WEGGESCHALTETEN Buch.
            setMeta(resolveMetaForDisplay(metaCache.current, reconciled.activeId));
            if (nextActive) refreshMeta(cfg, reconciled.activeId, nextActive.path);
          }
        }
        for (const en of entries) {
          // Läuft gerade ein Senden/Bearbeiten los, mitten im Refresh abbrechen,
          // damit docCache/docShas nicht unter einem laufenden Commit mutieren.
          if (busyRef.current || editingRef.current) return;
          if (gen !== writeGen.current) return;
          if (en.sha && en.sha === docShas.current[en.id]) continue; // Blob-SHA unverändert
          // v7.65 (DECISIONS #147): ändert sich die bestätigte SHA während
          // des GET (Häkchen gespeichert), ist das Gelesene womöglich älter
          // – dann beim nächsten Abgleich.
          const shaBefore = docShas.current[en.id];
          const f = await ghGetFile(cfg, en.path);
          if (!f || f.sha === docShas.current[en.id] || docShas.current[en.id] !== shaBefore) continue;
          if (gen !== writeGen.current || busyRef.current || editingRef.current) return;
          adoptRemote(en.id, f.text, f.sha);
          // v7.54 (DECISIONS #112, Spec 5.4, K-🟡6): nur invalidieren, wenn
          // DIESES Notizbuch überhaupt Teil des offenen verworfenen Turns
          // ist UND sich sein Text seit dem Phase-1-Snapshot TATSÄCHLICH
          // geändert hat - ein Refresh anderer, unbeteiligter Notizbücher
          // soll die Diff-/Override-Vorschau nicht unnötig wegräumen.
          if (
            rejectedTurnRef.current &&
            rejectedTurnRef.current.snapshot.has(en.id) &&
            docCache.current[en.id] !== rejectedTurnRef.current.snapshot.get(en.id)
          ) {
            setRejectedTurn(null);
          }
          const name = nameFromDoc(f.text, en.id);
          const i = nbs.findIndex((n) => n.id === en.id);
          if (i === -1) { nbs.push({ id: en.id, path: en.path, name }); nbsChanged = true; }
          else if (nbs[i].name !== name) { nbs[i] = { ...nbs[i], name }; nbsChanged = true; }
          if (en.id === activeNbRef.current) {
            refreshMeta(cfg, en.id, en.path);
          } else {
            // v7.52.2 (Review-Nachbesserung, Finding 5, DECISIONS #110): der
            // Blob-SHA eines INAKTIVEN Notizbuchs hat sich remote geändert
            // (anderes Gerät ODER Cross-Notizbuch-Commit) – der gecachte
            // Versionszähler gehört zum ALTEN Stand und macht beim nächsten
            // Wechsel dorthin kurz einen veralteten Wert sichtbar. Löschen
            // statt stehen lassen zeigt stattdessen "…", bis switchNotebook
            // den frischen Stand nachlädt.
            metaCache.current.delete(en.id);
          }
        }
        // Epoche ERNEUT prüfen (Review-Nachbesserung zu v7.47): Die Schleife
        // oben enthält pro Eintrag ein await, "nbs" ist eine Momentaufnahme
        // von VOR der Schleife. Hat der Nutzer währenddessen verschoben,
        // umbenannt, angelegt oder gelöscht (alle vier erhöhen die Epoche,
        // siehe Deklaration), schriebe setNotebooks(nbs) hier den ALTEN
        // Stand zurück – genau das dritte Symptom des E2E-Befunds
        // ("angelegt UND SOFORT VERSCHOBEN"). Die Prüfung VOR der Schleife
        // allein reicht dafür nicht, weil das Fenster erst danach entsteht.
        // Verworfen wird nur dieser eine Durchlauf; der nächste (15 s
        // gedrosselt) holt eine frische Liste.
        if (notebookEpoch.current !== nbReadEpoch || gen !== writeGen.current) return;
        if (nbsChanged) { setNotebooks(nbs); notebooksRef.current = nbs; }

        // Chat/Modell/Klappzustände nur übernehmen, wenn lokal weder eine
        // Speicherung geplant ist noch gerade eine läuft. Das aktive
        // Notizbuch bleibt lokal (kein Überraschungs-Wechsel beim Fokus).
        if (!stateTimer.current && !stateFlushing.current) {
          const st = await ghGetFile(cfg, STATE_PATH);
          if (st && st.sha !== stateSha.current) {
            stateSha.current = st.sha;
            try {
              const data = JSON.parse(st.text);
              const nChat = Array.isArray(data.chat) && data.chat.length ? data.chat : [WELCOME];
              // v7.57 (DECISIONS #117): normalizeModelId statt MODELS.some(...)
              // – siehe Begründung beim Erstladen oben; Fallback bleibt der
              // bisherige lokale Modellwert (unverändert übernehmen statt auf
              // MODELS[0] zu springen).
              const nModel = normalizeModelId(data.model, stateRef.current.model);
              let nCollapsedAll = {};
              if (data.collapsed && typeof data.collapsed === "object") {
                const keys = Object.keys(data.collapsed);
                nCollapsedAll = keys.length && keys.every((k) => k.startsWith("s:"))
                  ? { [ROOT_NB_ID]: data.collapsed }
                  : data.collapsed;
              }
              // Auch die Dropdown-Reihenfolge vom anderen Gerät übernehmen,
              // sonst überschreibt der nächste lokale Write sie wieder.
              if (Array.isArray(data.order)) {
                const ord = data.order.filter((x) => typeof x === "string");
                const pos2 = new Map(ord.map((oid, oi) => [oid, oi]));
                const sorted = [...notebooksRef.current].sort((a, b) =>
                  (pos2.has(a.id) ? pos2.get(a.id) : 1e9) - (pos2.has(b.id) ? pos2.get(b.id) : 1e9));
                if (sorted.some((n, si) => n.id !== notebooksRef.current[si].id)) {
                  setNotebooks(sorted);
                  notebooksRef.current = sorted;
                }
              }
              // Schnellnotizen vom anderen Gerät übernehmen: 3-Wege-Merge
              // (v7.57.1, DECISIONS #119, wie bei connect() oben). Fehlt das
              // Feld im Remote-Stand (altes Gerät), lokale behalten – sie
              // migrieren beim nächsten Write.
              const nQuick =
                data.quicknotes && typeof data.quicknotes === "object" && !Array.isArray(data.quicknotes)
                  ? Object.fromEntries(Object.entries(data.quicknotes).filter(([, v]) => Array.isArray(v)))
                  : null;
              // AutoKorrektur (v7.25): fehlt das Feld im Remote-Stand (altes
              // Gerät/state.json vor v7.25), lokalen Stand behalten – wie bei
              // Schnellnotizen oben (kein Zurücksetzen auf die Defaults nur
              // weil ein anderes Gerät noch nicht auf v7.25 aktualisiert ist).
              const nAutocorrect = data.autocorrect !== undefined
                ? sanitizeAutocorrectConfig(data.autocorrect)
                : stateRef.current.autocorrect;
              lastSavedState.current = serializeState(nChat, nModel, nCollapsedAll, activeNbRef.current,
                notebooksRef.current.map((n) => n.id), nQuick || stateRef.current.quickNotesAll, nAutocorrect);
              setChat(nChat);
              setModel(nModel);
              setCollapsedAll(nCollapsedAll);
              if (nQuick) {
                const quickBase = quickNotesBaseRef.current;
                setQuickNotesAll((loc) => mergeQuickNotes(quickBase, loc, nQuick));
                quickNotesBaseRef.current = nQuick;
              }
              setAutocorrect(nAutocorrect);
            } catch (e) { /* defekter State – ignorieren */ }
          }
        }
      } catch (e) { /* stiller Hintergrund-Refresh */ }
    };
    const onVis = () => { if (document.visibilityState === "visible") maybeRefresh(); };
    window.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    // Zusätzlich aktives Polling: Fokus-Events feuern nicht, wenn die Seite
    // durchgehend sichtbar bleibt (z. B. PC-Monitor, während am Handy
    // gearbeitet wird). GitHub bietet keinen Browser-Push (WebSocket) –
    // Polling alle 25 s ist der ehrlichste Ersatz; die 15-s-Drossel und die
    // busy/editing-Guards in maybeRefresh gelten weiter.
    const poll = setInterval(onVis, 25000);
    return () => {
      window.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      clearInterval(poll);
    };
  }, [refreshMeta, saveTasks, adoptRemote, forgetNotebook, conflictBanner]);

  /* ---------- Spracheingabe: Controller (v7.59, DECISIONS #139) ---------- */
  // Einmalig angelegt; die Callbacks benutzen nur stabile Setter/Refs (deshalb
  // leere Abhängigkeiten). Jedes Zwischen-/Endergebnis wird per FUNKTIONALEM
  // setInput in den aktuellen Feldtext eingespleißt (dictationStep ersetzt nur
  // das eigene, unveränderte Endstück) - kein Schnappschuss, damit
  // submitQuickNote und die Fehler-Wiederherstellung in send(), die ebenfalls
  // auf input schreiben, nicht überschrieben werden.
  useEffect(() => {
    const d = createDictation({
      // DECISIONS #140: In der Android-App (Brücke window.NotizbuchAndroid)
      // liefert getDictationCtor die native Brücken-Klasse, sonst die Web
      // Speech API. Die Geräte-Einstellungen werden bei JEDEM Start frisch
      // gelesen (Umschalten wirkt beim nächsten Antippen, ohne Neuladen).
      getCtor: () => getDictationCtor(window, () => readSpeechPrefs(speechPrefsStorage())),
      lang: pickDictationLang(navigator.languages),
      onText: (prev, next) => setInput((cur) => dictationStep(cur, prev, next)),
      onState: (s) => {
        setDictState(s);
        if (s === "starting") { dictErrSeq.current++; setDictHint(null); }
      },
      onError: (code) => {
        const seq = dictErrSeq.current;
        resolveDictationError(code, () => queryMicPermission(navigator)).then((info) => {
          if (info && seq === dictErrSeq.current) setDictHint(info); // kein veralteter Hinweis
        });
      },
    });
    dictRef.current = d;
    return () => { d.dispose(); if (dictRef.current === d) dictRef.current = null; };
  }, []);

  /* ---------- Chat-Autoscroll ---------- */
  useEffect(() => {
    if (chatEndRef.current) chatEndRef.current.scrollIntoView({ behavior: "smooth" });
  }, [chat, busy]);

  /* ---------- Aufblitzen bei Dokument-Änderung ---------- */
  useEffect(() => {
    if (firstDoc.current) { firstDoc.current = false; return; }
    if (editing) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- Bild anhängen ---------- */
  const attachImage = async (file) => {
    if (!file) return;
    setImgError(null);
    try {
      const p = await prepareImage(file);
      setPendingImg(p);
    } catch (e) {
      setImgError(e && e.message ? e.message : "Bild konnte nicht übernommen werden");
    }
  };

  // Anhang beliebigen Typs: Bilder gehen den Bild-Weg (Analyse + Ablage im
  // Dokument), alles andere wird als Datei-Anhang mitgeschickt und im
  // Daten-Repo archiviert (nicht im Dokument verlinkt).
  const attachAny = (file) => {
    if (!file) return;
    if (file.type && file.type.startsWith("image/")) { attachImage(file); return; }
    setImgError(null);
    if (file.size > 25 * 1024 * 1024) {
      setImgError("Datei ist größer als 25 MB");
      return;
    }
    setPendingFile({ file, name: safeFileName(file.name) });
  };

  // Bild direkt im WYSIWYG-Editor einfügen (v7.41 Teil B, Nutzerwunsch
  // "Bilder direkt in den Editor kopieren können"): wird DocEditor als
  // onAddImage-Prop gereicht (siehe dort für Paste/Drop/Toolbar-Knopf). Die
  // eigentliche Logik (Upload + imgMap/imgIndex-Pflege) steckt in
  // lib/images.js#uploadEditorImage – testbar ohne React/DOM; hier nur noch
  // der Anschluss an den aktuellen App-Zustand. Wirft bei jedem Fehler
  // (nicht verbunden, Upload fehlgeschlagen) – DocEditor zeigt die Meldung
  // in seiner bestehenden Fehleranzeige.
  const addEditorImage = async (file) => {
    // v7.66: wer nicht speichern darf, legt auch kein Bild ab
    const blocked = editorBlockReason(connectedRef.current);
    if (blocked) throw new Error(blocked + " Bitte den Editor mit „Abbrechen“ schließen.");
    return uploadEditorImage(file, {
      connected,
      cfg: settingsRef.current,
      imgIndex: imgIndex.current,
      setImgMap,
    });
  };

  const handlePaste = (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) { e.preventDefault(); attachImage(f); }
        return;
      }
    }
  };

  /* ---------- Senden ---------- */
  const send = async () => {
    const text = input.trim();
    // archiving-Guard: sonst könnte eine während des Archivierens gesendete
    // Nachricht vom anschließenden setChat([WELCOME]) verschluckt werden.
    if ((!text && !pendingImg && !pendingFile) || busy || archiving) return;
    // v7.59 (Spracheingabe, DECISIONS #139): aufgeschobenes Senden. Läuft ein
    // Diktat, wird NICHT sofort gesendet, sondern das Diktat beendet; der
    // Effekt auf dictState (unten) ruft send() erneut auf, sobald der
    // Abschnitt zu Ende ist. Grund: Auf Chrome Android fehlt den
    // Zwischenergebnissen der instabile Schluss, sofortiges Senden verlöre die
    // letzten Wörter. Das Senden hat der Nutzer selbst ausgelöst (Enter im
    // Feld; der Knopf ist während des Diktats gesperrt, v7.63) - es ist kein
    // "automatisches Senden" des Diktats. Diese Zeile
    // steht bewusst HINTER den Guards oben: bei leerem Feld/busy/archiving
    // läuft das Diktat unbeeinflusst weiter.
    const d = dictRef.current;
    if (d && d.getState() !== "idle") { sendAfterDictRef.current = true; d.stop(); return; }
    if (!connected || !settingsRef.current) { setShowSettings(true); return; }
    const cfg = settingsRef.current;
    // v7.54 (Verify-then-Commit-Gate, DECISIONS #112, Spec 5.1 Schritt 1):
    // ein neuer Turn beginnt IMMER ohne einen noch offenen verworfenen Turn -
    // der Nutzer hat mit dem Senden effektiv weitergemacht, statt Diff
    // anzusehen/zu übernehmen (die Pille selbst bleibt als Historie stehen,
    // nur die Buttons verschwinden, siehe rejectedTurnId-Rendering unten).
    if (rejectedTurnRef.current) setRejectedTurn(null);

    const img = pendingImg;
    const pf = pendingFile;
    let imgId = null;

    const userMsg = { role: "user", text, ts: Date.now(), imgId: null };
    if (img) {
      imgId = newImgId();
      userMsg.imgId = imgId;
      setImgMap((prev) => ({ ...prev, [imgId]: img.dataUrl }));
    }
    if (pf) userMsg.fileName = pf.name;
    const chatWithUser = [...chat, userMsg].slice(-80);
    setChat(chatWithUser);
    setInput("");
    setPendingImg(null);
    setPendingFile(null);
    setImgError(null);
    // Ein normales Senden räumt einen alten Diktat-Hinweis weg. Beim
    // AUFGESCHOBENEN Senden (Effekt auf dictState) bleibt er stehen: er
    // erklärt gerade, warum das Ende des Diktats fehlt (keepDictHintRef).
    if (!keepDictHintRef.current) setDictHint(null);
    setBusy(true);

    try {
      // Formatprüfung vor dem (bezahlten) API-Call; hochgeladen wird erst danach.
      const imgParts = img ? dataUrlParts(img.dataUrl) : null;
      if (img && !imgParts) throw new Error("Bilddaten unlesbar");

      // Dateianhang: Text best effort extrahieren (nicht extrahierbare
      // Formate werden trotzdem archiviert, das Modell erfährt nur den Namen).
      let fileInfo = null;
      let fileB64 = null;
      if (pf) {
        let ftext = null;
        try { ftext = await extractText(pf.file); } catch (e) { /* Format ohne Textextrakt */ }
        fileInfo = { name: pf.name, text: ftext };
        fileB64 = await fileToBase64(pf.file);
      }

      const nbCtx = await buildNbCtx();
      // v7.66 (DECISIONS #148): Diesen Stand kennt das Modell. Ab hier zählen
      // Häkchen und fremde Änderungen als "später".
      const sentRev = { ...foreignRev.current };
      turnTasks.current = {};
      // v7.55 (B2, In-Turn-Retry, DECISIONS #113): "let" statt "const" – der
      // In-Turn-Retry weiter unten ersetzt res bei Erfolg vollständig durch
      // das Retry-Ergebnis (res.retryWith()).
      let res = await callClaude(cfg.apiKey, text, nbCtx, chat, model, img, imgId, fileInfo);

      // Bild erst nach erfolgreicher Antwort als Datei ins Daten-Repo legen
      // (keine verwaisten Dateien bei API-Fehlern), aber vor dem Dokument-
      // Commit, damit die Referenz auf allen Geräten auflösbar ist.
      if (img && imgId) {
        const path = "bilder/" + imgId + "." + extForMime(imgParts.mime);
        await ghPutFile(cfg, path, imgParts.base64, "Bild " + imgId + " hinzugefügt");
        imgIndex.current[imgId] = path;
      }

      // Dateianhang archivieren: eigener Ordner dateien/, Namenskonflikte
      // bekommen einen Zähler-Suffix. Fehler hier brechen den Turn nicht ab.
      if (pf && fileB64 !== null) {
        try {
          let name = pf.name;
          for (let i = 2; await ghGetFile(cfg, "dateien/" + name); i++) {
            const dot = pf.name.lastIndexOf(".");
            name = dot > 0
              ? pf.name.slice(0, dot) + "-" + i + pf.name.slice(dot)
              : pf.name + "-" + i;
          }
          await ghPutFile(cfg, "dateien/" + name, fileB64, "Datei „" + name + "“ aus dem Chat abgelegt");
        } catch (e) {
          setBanner({ kind: "warn", text: "Datei konnte nicht im Daten-Repo abgelegt werden: " + (e && e.message ? e.message : e) });
        }
      }

      let commit = null;
      let memoryUpdated = false;
      // v7.21 (Ops-Zuverlässigkeit, Live-Befund – siehe DECISIONS #63):
      // sammelt ALLE nicht angewendeten Ops dieses Turns (Notizbuch UND
      // Gedächtnis, über alle Ziel-Notizbücher hinweg) für EINE gebündelte
      // ⚠️-Warn-Pille (siehe buildOpsWarning), statt sie wie bisher
      // kommentarlos verschwinden zu lassen.
      const notApplied = [];
      // v7.52 (ℹ️-Kanal, DECISIONS #106): sammelt ANGEWENDETE Ops dieses
      // Turns, die einen von ops.js#explainNote gemeldeten Nebeneffekt haben
      // (Kollisions-Umleitung/implizite Anlage, siehe applyOpsDetailed
      // weiter unten) – gleiche Item-Form wie notApplied, damit
      // sanitizeWarnLabel/describeOpItems (buildOpsInfo) unverändert greift.
      // NUR Notizbuch-Ops füllen diese Liste – memory_*-Ops haben kein
      // note-Feld (applyMemoryOpsDetailed liefert das nicht, lib/memory.js).
      const infos = [];

      // Ops splitten (v7.16): memory_* wirken auf das globale, notizbuch-
      // übergreifende Gedächtnis (eigene Datei/eigener Commit, siehe
      // commitMemory) – UNABHÄNGIG von einem etwaigen SHA-Konflikt beim
      // Notizbuch (anderes Ziel, anderer Commit). Reihenfolge bleibt je
      // Gruppe erhalten (siehe splitOps).
      // v7.54 (Verify-then-Commit-Gate, DECISIONS #112 E4, Spec 5.2): DER
      // commitMemory-AUFRUF WANDERT VON HIER (v7.53: sofort nach splitOps,
      // Z. 1593-1603) NACH UNTEN, HINTER die Notizbuch-Entscheidung - ein
      // verworfener Turn (siehe evaluateTurn/plan.rejected unten) soll das
      // Gedächtnis NICHT halb wandern lassen (Überführen-Muster: memory_*
      // UND die zugehörige Notizbuch-Op stehen im selben ops-Array, sollen
      // also auch gemeinsam scheitern oder gemeinsam gelingen). Erhalten
      // bleibt: bei SHA-Konflikt UND bei reinen Skips läuft commitMemory
      // trotzdem (C19 unverändert, siehe unten).
      //
      // v7.55 (B2, In-Turn-Retry, DECISIONS #113): Split + Auto-Titel-
      // Auflösung + Gruppierung + evaluateTurn() sind jetzt eine eigene
      // Helper-Funktion statt Inline-Code – der In-Turn-Retry weiter unten
      // braucht GENAU dieselbe Aufbereitung für die Retry-Antwort wie für
      // den Erstversuch, ohne den Async-Ablauf zu duplizieren (zweite,
      // potenziell abweichende Kopie wäre ein Pflegerisiko).
      const planForOps = async (ops) => {
        const { memoryOps: mOps, notebookOps: nOps } = splitOps(ops);
        // v7.54 (Verify-then-Commit-Gate, DECISIONS #112, Spec 5.1 Schritt 4):
        // evaluateTurn() (src/lib/turn.js) übernimmt die komplette v7.53
        // Drei-Phasen-Logik (Phase 1 applyOpsDetailed je Gruppe, Phase 2
        // turnGuard.js#planTurn UNVERÄNDERT als Teilregel, Phase 3 Neu-
        // Anwendung der gefilterten Ops nach einem Hold) UND ergänzt Phase 4
        // (verifyTurn je Gruppe, src/lib/verify.js) sowie die Verwerfungs-
        // Entscheidung (4.3, TURN-REGELN 1) - reine, ohne React/GitHub-API
        // testbare Logik (tests/turn.test.js/tests/verify.test.js/
        // tests/replay.test.js). App.jsx liefert nur noch den REINEN
        // Phase-1-Snapshot je Ziel-Notizbuch ("before" = docCache.current[nbId]
        // JETZT, vor jedem Commit dieses Turns).
        let p = null;
        if (nOps.length) {
          // Auto-Titel-Auflösung (v7.12 Teil B, Auftrag "automatische
          // Titel-Ermittlung überall"): NUR das neue op.content-Fragment läuft
          // durch resolveProviderLinkTitles, NIE das Bestandsdokument – Chat-
          // Änderungen bleiben minimal-invasiv (applyOps wendet das Fragment
          // ohnehin gezielt auf einen Abschnitt an). resolveProviderLinkTitles
          // wirft laut eigenem Vertrag nie; ein Fetch-Fehler lässt content
          // unverändert.
          const resolvedOps = await Promise.all(
            nOps.map(async (op) =>
              op && typeof op.content === "string"
                ? { ...op, content: await resolveProviderLinkTitles(op.content) }
                : op
            )
          );

          // Ops nach Ziel-Notizbuch gruppieren (Default und unbekannte Namen → aktives)
          const byName = new Map(notebooksRef.current.map((n) => [n.name.trim().toLowerCase(), n]));
          const groups = new Map();
          for (const op of resolvedOps) {
            const target =
              (op && typeof op.notebook === "string" && byName.get(op.notebook.trim().toLowerCase())) ||
              activeNotebook();
            if (!groups.has(target.id)) groups.set(target.id, []);
            groups.get(target.id).push(op);
          }

          const groupsInput = Array.from(groups, ([nbId, gOps]) => {
            const nb = notebooksRef.current.find((n) => n.id === nbId);
            return { nbId, name: nb ? nb.name : nbId, ops: gOps, before: docCache.current[nbId] || "" };
          });
          p = evaluateTurn(groupsInput);
        }
        return { memoryOps: mOps, plan: p };
      };

      let { memoryOps, plan } = await planForOps(res.ops);

      // v7.55 (B2, In-Turn-Retry, DECISIONS #113, TURN-REGELN 8): EIN
      // automatischer Nachfass-Versuch NOCH IM SELBEN Turn, bevor der Nutzer
      // die Verwerfungs-Pille überhaupt sieht. Zwei unabhängige Auslöser
      // (können nie beide zugleich greifen, weil res.retryWith nach dem
      // ersten Aufruf wirft – siehe anthropic.js#callClaude):
      // (1) evaluateTurn() hat den Turn bereits verworfen (H/A) – Diagnose
      //     kommt aus turn.js#buildTurnDiagnosis (tool_result is_error).
      // (2) callClaude() erkennt eine reine Verweis-Antwort OHNE Vorab-Text
      //     (retryReason==="pointer_only", siehe anthropic.js#
      //     isPointerOnlyReply, E2E-Fall C14 🔴) – nur wenn (1) NICHT bereits
      //     gegriffen hat, sonst wäre der eine erlaubte Retry am falschen
      //     Fall verbraucht und ein wirklich verworfener Turn bekäme keine
      //     Chance mehr. Review-Fix (Runde 1, zweites 🔵): (2) greift
      //     ZUSÄTZLICH nur, wenn der Erstversuch GAR KEINE Notizbuch-Ops
      //     hatte (anthropic.js#shouldRetryPointerOnly prüft `!plan`, siehe
      //     dort) – sonst hätte ein reply, das zufällig POINTER_ONLY_RE
      //     trifft, OBWOHL echte Ops im selben Tool-Aufruf standen (Live-
      //     Beispiel: „Eingetragen wie oben beschrieben.“), einen Retry
      //     ausgelöst, dessen typische ops:[]-Antwort die bereits korrekt
      //     geplanten Ops des Erstversuchs überschrieben hätte.
      // "Letzter Versuch gewinnt" (TURN-REGELN 8): bei Erfolg ersetzen
      // res/plan/memoryOps VOLLSTÄNDIG das Erstversuch-Ergebnis, auch wenn
      // der Retry selbst wieder verworfen wird (Pille/Diff/Override laufen
      // dann auf dem Retry-Ergebnis, nicht auf dem Erstversuch). Bild-/
      // Datei-Uploads liefen bereits VOR diesem Punkt (siehe oben) und
      // werden für den Retry nicht erneut ausgeführt.
      let retryNote = null;
      if (plan && plan.rejected && typeof res.retryWith === "function") {
        const rejectedCodes = plan.reasons.flatMap((r) => r.codes).join(", ");
        setBusyLabel("Nachbesserung …");
        let res2 = null;
        try {
          res2 = await res.retryWith(buildTurnDiagnosis(plan));
        } catch (e) {
          res2 = null; // z. B. "In-Turn-Retry bereits verbraucht" – B1-Verhalten unten
        }
        setBusyLabel("strukturiert …");
        if (res2) {
          const replanned = await planForOps(res2.ops);
          res = res2;
          plan = replanned.plan;
          memoryOps = replanned.memoryOps;
          if (!(plan && plan.rejected)) {
            retryNote = "erste Antwort verworfen (" + rejectedCodes + "), Korrektur im selben Turn übernommen";
          }
        }
      } else if (shouldRetryPointerOnly(plan, res)) {
        setBusyLabel("Nachbesserung …");
        let res2 = null;
        try {
          res2 = await res.retryWith(POINTER_ONLY_RETRY_DIAGNOSIS);
        } catch (e) {
          res2 = null;
        }
        setBusyLabel("strukturiert …");
        if (res2) {
          const replanned = await planForOps(res2.ops);
          // Review-Fix (Runde 1, zweites 🔵) – ZWEITE, redundante Sicherung:
          // shouldRetryPointerOnly() oben garantiert bereits, dass `plan` an
          // DIESER Stelle null ist (Erstversuch hatte keine Notizbuch-Ops) –
          // es gibt also nichts zu verlieren. Trotzdem hier defensiv (statt
          // sich allein auf die äußere Bedingung zu verlassen) geprüft: nur
          // falls diese Invariante durch eine künftige Änderung an der
          // Bedingung oben je bricht UND der Retry ebenfalls KEINE
          // Notizbuch-Ops liefert, bleibt der Erstversuch bestehen statt
          // dass "letzter Versuch gewinnt" (TURN-REGELN 8) bereits geplante
          // Ops stillschweigend verwirft – exakt die C14-Gegenklasse.
          const firstHadNotebookOps = !!plan;
          const retryHasNoNotebookOps = !replanned.plan;
          if (firstHadNotebookOps && retryHasNoNotebookOps) {
            // Erstversuch (res/plan/memoryOps) bleibt unverändert bestehen.
          } else {
            // ops bleiben die des Retry-Ergebnisses (kein Zusammenführen mit
            // dem verworfenen Erstversuch – der Prompt-Vertrag verlangt eine
            // vollständige, in sich stimmige Antwort je Versuch). Review-Fix
            // (🔵 1, DECISIONS #113 Abschluss-Delta) – memoryOps NICHT
            // dieselbe blinde Ersetzung: POINTER_ONLY_RETRY_DIAGNOSIS
            // erwähnt Gedächtnis-Ops mit keinem Wort, fragt gezielt nur die
            // fehlende Notizbuch-Antwort nach. Live-Szenario: Erstversuch
            // liefert memory_*-Ops UND eine reine Verweis-Antwort ohne
            // Notizbuch-Ops, der Retry liefert dann typischerweise ops:[]
            // (Modell wiederholt die bereits "erledigten" Gedächtnis-Ops
            // nicht) – eine blinde Übernahme von replanned.memoryOps hätte
            // die Erstversuch-Ops hier still verworfen, obwohl sie nie
            // committet wurden. turn.js#mergeRetryMemoryOps: leere
            // Retry-Liste → Erstversuch-Liste bleibt bestehen; liefert der
            // Retry EIGENE memory_*-Ops, gewinnen die (unverändert "letzter
            // Versuch gewinnt").
            res = res2;
            plan = replanned.plan;
            memoryOps = mergeRetryMemoryOps(memoryOps, replanned.memoryOps);
            // Review-Fix (Runde 1, 🟡): nur bei TATSÄCHLICHER Behebung melden.
            // Bleibt res2.retryReason weiterhin "pointer_only" (Retry-Antwort
            // verweist selbst wieder nur auf "oben"), würde die ℹ️-Pille eine
            // Behebung vortäuschen, die nie stattfand – und über den SYSTEM-
            // HINWEIS-Kanal (Prompt-Bullet "als bereits angewendet behandeln,
            // NICHT wiederholen") das Modell im Folge-Turn aktiv daran hindern,
            // die nie gelieferte Antwort nachzuliefern (verschärft C14, statt
            // es zu lösen).
            if (res2.retryReason !== "pointer_only") {
              retryNote = "Antwort verwies nur auf „oben“ ohne Text davor – vollständig nachgereicht";
            }
          }
        }
      }

      // 4.3/TURN-REGELN 1 (Verwerfungsregel): (H) irgendeine Gruppe mit
      // verify.hard.length>0, oder (A) zugleich ein Skip (nach Guard-Filter)
      // + eine applied:true-Op + ein destruktiver Typ in derselben Gruppe -
      // der GESAMTE Turn (ALLE Notizbuch-Gruppen UND memory_*-Ops) wird dann
      // verworfen: kein Notizbuch-Commit, kein Gedächtnis-Commit, KEINE
      // infos/createdInfos/softInfos-Pille (die würde einen bereits
      // verworfenen Turn beschönigen, Leitplanke 0.2 "kein Doppel-
      // Feedback") - stattdessen die Verwerfungs-Pille (4.5) mit Diff-/
      // Override-Buttons (Rendering unter der Pille, siehe unten).
      if (plan && plan.rejected) {
        const ts = Date.now();
        const aMsg = {
          role: "assistant",
          text: res.reply,
          ts,
          warning: buildRejectWarning(plan, buildOpsWarning(plan.notApplied)),
          sources: res.sources && res.sources.length ? res.sources : undefined,
          // v7.54: Marker für die Diff-/Override-Buttons UNTER dieser
          // Nachricht (an den nicht-persistierten rejectedTurn-State
          // gekoppelt, siehe Rendering unten) - wandert als harmloses Feld
          // nach state.json wie commit/warning, steuert dort aber nichts
          // mehr (nach einem Reload sind die Buttons automatisch weg, C33).
          rejectedTurnId: ts,
        };
        setChat([...chatWithUser, aMsg].slice(-80));
        setRejectedTurn({
          id: ts,
          plan,
          memoryOps,
          commitMsg: res.commit || "Aktualisierung",
          // Phase-1-Snapshot je betroffenem Notizbuch – Basis für die
          // Override-Basisprüfung (5.3/K-🟡6) UND die Remote-Refresh-
          // Invalidierung (5.4, siehe oben).
          snapshot: new Map(plan.groups.map((g) => [g.nbId, g.before])),
        });
        return;
      }

      const groupResult = plan
        ? await commitPlannedGroups(cfg, plan.groups, res.commit || "Aktualisierung",
          { requireIdenticalBase: false, sentRev, lateTasks: turnTasks.current })
        : { changed: [], conflict: false, notApplied2: [], infos2: [] };
      const changed = groupResult.changed; // { id, name, ops }[]
      for (const na of groupResult.notApplied2) notApplied.push(na);
      for (const inf of groupResult.infos2) infos.push(inf);
      // v7.53 Nacharbeit Runde 3 (Review-Fund 🔵 7, unverändert in v7.54):
      // ERST NACH den Notizbuch-Ergebnissen anhängen – die auslösende
      // Ziel-Op steht dadurch VOR den "zurückgehalten"-Verweisen auf sie in
      // der ⚠️-Pille (reine Anzeigereihenfolge).
      if (plan) for (const na of plan.guard.notApplied || []) notApplied.push(na);
      // v7.21: Das Modell kündigte per commit-Feld eine Änderung an, aber
      // KEIN Notizbuch wurde tatsächlich verändert (alle Ops in dieser
      // Gruppe waren wirkungslos) – genau der Live-Befund ("mehrfach als
      // erledigt angekündigt, nichts passiert"). NUR relevant außerhalb
      // eines SHA-Konflikts (der hat seine eigene, bereits aussagekräftige
      // Fehlermeldung, siehe unten).
      if (plan && !groupResult.conflict && res.commit && !changed.length) {
        notApplied.push({ reason: "Commit angekündigt, aber keine Änderung wirksam geworden" });
      }

      // v7.54 (DECISIONS #112 E4, Spec 5.1 Schritt 6/5.2): commitMemory läuft
      // JETZT, NACH der Notizbuch-Entscheidung (statt v7.53: davor) - AUCH
      // bei einem SHA-Konflikt (unabhängige Datei/unabhängiger Commit, wie
      // v7.53). Gedächtnis-Skips werden deshalb bewusst HINTER die
      // Notizbuch-/Guard-Skips angehängt (Reihenfolge-Änderung ohne
      // Test-Pin, siehe GEÄNDERTE PINS in der Spezifikation).
      if (memoryOps.length) {
        const memResult = await commitMemory(cfg, memoryOps);
        memoryUpdated = memResult.committed;
        for (const na of memResult.notApplied) notApplied.push(na);
      }

      if (groupResult.conflict) {
        // SHA-Konflikt (Live-Schreibkonflikt ODER, neu in v7.54, eine
        // Hard-Invariante auf dem NEU angewendeten Zwischenstand, siehe
        // commitPlannedGroups). Vorherige Notizbücher der Schleife können
        // bereits committet sein – Teilerfolg ehrlich abbilden, damit ein
        // erneutes Senden keine Dubletten erzeugt.
        if (changed.some((c) => c.id === activeNbRef.current)) {
          setDoc(docCache.current[activeNbRef.current]);
        }
        if (!changed.length) {
          setInput((prev) => (prev.trim() ? prev : text));
          if (img) setPendingImg((prev) => prev || img);
        }
        const saved = changed.map((c) => c.name);
        const aMsg = {
          role: "assistant",
          error: true,
          ts: Date.now(),
          // v7.54 (DECISIONS #112 E4): das Gedächtnis wurde oben BEREITS
          // (trotz des Konflikts) committet, falls es Ops dafür gab –
          // unabhängige Datei/unabhängiger Commit wie in v7.53, nur der
          // Zeitpunkt hat sich verschoben (jetzt NACH statt VOR dem
          // Notizbuch-Teil).
          memory: memoryUpdated || undefined,
          // v7.21: bereits gesammelte notApplied-Funde (z. B. aus den
          // Gedächtnis-Ops oder aus VOR dem Konflikt erfolgreich
          // durchlaufenen Notizbuch-Gruppen) bleiben auch im Konflikt-Fall
          // sichtbar – teilweiser Erfolg soll ehrlich abgebildet werden.
          warning: buildOpsWarning(notApplied) || undefined,
          // v7.55 (B2, DECISIONS #113): retryNote (siehe oben) läuft NACH
          // buildRetryInfo() im selben ℹ️-Kanal wie buildOpsInfo – beide
          // landen im SELBEN SYSTEM-HINWEIS-Rahmen des nächsten Turns
          // (anthropic.js#callClaude, "sysNote" aus m.warning + m.opsInfo).
          opsInfo: [buildRetryInfo(retryNote), buildOpsInfo(infos)].filter(Boolean).join("\n") || undefined,
          text: saved.length
            ? "Teilweise gespeichert (" + saved.join(", ") + "). Ein weiteres Notizbuch wurde " +
              "parallel geändert und NICHT gespeichert – bitte nur den fehlenden Teil neu erfassen " +
              "(nicht die ganze Nachricht erneut senden, sonst entstehen Dubletten)."
            : "Ein Notizbuch wurde zwischenzeitlich auf einem anderen Gerät geändert – " +
              "ich habe den neuen Stand geladen und nichts überschrieben. " +
              "Deine Nachricht steht wieder im Eingabefeld, bitte einfach noch einmal senden.",
        };
        setChat([...chatWithUser, aMsg].slice(-80));
        return;
      }

      if (changed.length) {
        const msg = res.commit || "Aktualisierung";
        commit = changed.length === 1 && changed[0].id === activeNbRef.current
          ? msg
          : changed.map((c) => c.name).join(", ") + " · " + msg;

        // Betroffene Abschnitte je Notizbuch automatisch aufklappen. v7.50.2
        // (Nachbesserungs-Finding): move_entry trägt Ziel/Quelle NICHT in
        // "heading" (das Feld existiert bei move_entry gar nicht), sondern in
        // "to_heading"/"from_heading" – ein reines o.heading-Mapping lieferte
        // dafür also IMMER undefined, der Zielabschnitt blieb nach einem
        // erfolgreichen move_entry eingeklappt. Alle drei Felder einsammeln
        // (bei den anderen Op-Typen sind to_heading/from_heading schlicht
        // undefined und fallen über filter(Boolean) heraus, wie bisher).
        for (const ch of changed) {
          const touched = ch.ops
            .flatMap((o) => [o.heading, o.to_heading, o.from_heading])
            .map((h) => dispHead(h))
            .filter(Boolean);
          if (!touched.length) continue;
          setCollapsedAll((prev) => {
            const cur = prev[ch.id];
            if (!cur || !Object.keys(cur).length) return prev;
            const nc = { ...cur };
            let hit = false;
            Object.keys(nc).forEach((k) => {
              const path = k.slice(2); // "s:" abschneiden
              if (touched.some((t) => path === t || path.startsWith(t + "/"))) {
                delete nc[k];
                hit = true;
              }
            });
            return hit ? { ...prev, [ch.id]: nc } : prev;
          });
        }

        // Auto-Wechsel (Nutzerwunsch): Landet der Inhalt in einem anderen
        // Notizbuch und nicht auch im aktiven, dorthin springen.
        const activeChanged = changed.some((c) => c.id === activeNbRef.current);
        const others = changed.filter((c) => c.id !== activeNbRef.current);
        if (others.length && !activeChanged) {
          switchNotebook(others[0].id);
        } else if (activeChanged) {
          setDoc(docCache.current[activeNbRef.current]);
        }
      }

      const aMsg = {
        role: "assistant",
        text: res.reply,
        ts: Date.now(),
        commit,
        memory: memoryUpdated || undefined,
        // v7.21 (Ops-Zuverlässigkeit, siehe DECISIONS #63): gebündelte
        // ⚠️-Warnung über nicht angewendete Ops dieses Turns – hängt als
        // Feld an DERSELBEN Assistent-Nachricht (kein eigener Chat-Eintrag),
        // bewusst NICHT als separate user-Pille wie requestFeedbacks
        // Info-Pillen: eine zusätzliche, nachträglich angehängte user-Rolle
        // OHNE folgende Assistent-Antwort würde beim NÄCHSTEN Senden zwei
        // aufeinanderfolgende user-Nachrichten in die API-Historie bringen
        // (Anthropic verlangt strikt alternierende Rollen – 400-Fehler).
        // Die Warnung erreicht das Modell trotzdem im nächsten Turn, siehe
        // lib/anthropic.js#callClaude (History-Mapping hängt sie an den
        // content-String DIESER Assistent-Nachricht an).
        warning: buildOpsWarning(notApplied) || undefined,
        // v7.52 (ℹ️-Kanal, DECISIONS #106) + v7.54 (Verify-then-Commit-Gate,
        // DECISIONS #112): infos (Engine-Notes) + createdInfos (rewrite legt
        // #/##-Zeilen an, Spec 2.3 "created[]") + softInfos (Verify-
        // Prüfhinweise ℹ️, siehe verify.js) - nur NICHT-verworfene Turns
        // erreichen diese Stelle überhaupt (siehe plan.rejected-Return oben).
        // v7.55 (B2, DECISIONS #113): retryNote (siehe oben, buildRetryInfo)
        // steht VOR den übrigen ℹ️-Hinweisen – der dezente Hinweis "wurde
        // automatisch nachgebessert" soll zuerst auffallen.
        opsInfo: [
          buildRetryInfo(retryNote),
          buildOpsInfo([
            ...infos,
            ...(plan ? plan.createdInfos : []),
            ...(plan ? plan.softInfos : []),
          ]),
        ].filter(Boolean).join("\n") || undefined,
        sources: res.sources && res.sources.length ? res.sources : undefined,
      };
      const finalChat = [...chatWithUser, aMsg].slice(-80);
      setChat(finalChat);
      if (commit && view === "chat") setNotesDirty(true);
    } catch (e) {
      // Eingabe wie im Konfliktpfad zurückgeben, ohne Neueres zu überschreiben.
      setInput((prev) => (prev.trim() ? prev : text));
      if (img) setPendingImg((prev) => prev || img);
      // Datei-Anhang analog restaurieren – er wurde weder verarbeitet noch
      // archiviert und soll mit dem nächsten Senden wieder mitkommen.
      if (pf) setPendingFile((prev) => prev || pf);
      // Wurde das Bild nicht hochgeladen, die img-Referenz aus der Nachricht
      // nehmen (kein unauflösbares img:… nach Reload/Sync); den Datei-Chip
      // ebenso, sonst verweist er auf eine nie archivierte Datei.
      const cleaned = (img && imgId && !imgIndex.current[imgId]) || pf
        ? chatWithUser.map((m) =>
            m === userMsg
              ? {
                  ...m,
                  imgId: img && imgId && !imgIndex.current[imgId] ? null : m.imgId,
                  fileName: pf ? undefined : m.fileName,
                }
              : m)
        : chatWithUser;
      const aMsg = {
        role: "assistant",
        error: true,
        ts: Date.now(),
        text: buildSendErrorText(e),
      };
      setChat([...cleaned, aMsg].slice(-80));
    } finally {
      turnTasks.current = null;
      setBusy(false);
    }
  };

  /* ---------- Spracheingabe: Verhalten rund um das Feld (v7.59, DECISIONS #139) ---------- */
  const toggleDictation = () => {
    const d = dictRef.current;
    if (!d) return;
    // Beim Start die Bildschirmtastatur schließen und eine laufende
    // Tastatur-Komposition beenden (sonst kämpft sie gegen die
    // programmatischen Textänderungen des Diktats). Nur beim START, nicht beim
    // Beenden.
    if (d.getState() === "idle") {
      const ta = chatInputRef.current;
      if (ta && document.activeElement === ta) ta.blur();
    }
    d.toggle();
  };

  // Abschnitt beendet: aufgeschobenes Senden ODER (nur feiner Zeiger) Fokus
  // zurück ins Feld. Die send()-Version dieses Renders sieht schon das
  // Endergebnis in input (result kommt vor end, beide Zustandsänderungen sind
  // spätestens in diesem Render angewendet). send ist absichtlich NICHT in den
  // Abhängigkeiten, sonst feuerte der Effekt bei jedem Render.
  useEffect(() => {
    const was = prevDictStateRef.current;
    prevDictStateRef.current = dictState;
    if (dictState !== "idle" || was === "idle") return;
    if (sendAfterDictRef.current) {
      sendAfterDictRef.current = false;
      // send() läuft bis zum ersten await synchron (dort liegt auch das
      // Löschen des Hinweises): das Flag gilt nur für diesen Aufruf und wird
      // in jedem Fall wieder zurückgesetzt, auch bei den frühen Rückkehrpfaden
      // von send() (leer, busy, nicht verbunden).
      keepDictHintRef.current = true;
      try { send(); } finally { keepDictHintRef.current = false; }
      return;
    }
    const ta = chatInputRef.current;
    if (!ta) return;
    // Mobil (grober Zeiger) bleibt die Tastatur zu; und fremden Fokus nie
    // stehlen (nur wenn er auf dem Mikrofon-Knopf oder nirgends liegt).
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const ae = document.activeElement;
    if (coarse || (ae && ae !== document.body && ae !== micBtnRef.current)) return;
    ta.focus();
    const n = ta.value.length;
    try { ta.setSelectionRange(n, n); } catch (e) { /* egal */ }
  }, [dictState]); // eslint-disable-line react-hooks/exhaustive-deps

  // Während des Diktats das Textende sichtbar halten (die Feldhöhe ist gedeckelt).
  useEffect(() => {
    if (!dictActive) return;
    const ta = chatInputRef.current;
    if (ta) ta.scrollTop = ta.scrollHeight;
  }, [input, dictActive]);

  // Mobil: Der Wechsel in die Notizbuch-Ansicht beendet das Diktat (die
  // Chat-Sektion bleibt nur per CSS versteckt gemountet; das Endergebnis
  // kommt noch an). Ein Notizbuch-Wechsel tut nichts: input ist global.
  useEffect(() => {
    if (view !== "chat" && dictRef.current) dictRef.current.stop();
  }, [view]);

  // Info-Hinweise verschwinden nach 6 s; Warnungen bleiben bis X, nächstes
  // Antippen oder Senden.
  useEffect(() => {
    if (!dictHint || dictHint.kind !== "info") return;
    const t = setTimeout(() => setDictHint((h) => (h === dictHint ? null : h)), 6000);
    return () => clearTimeout(t);
  }, [dictHint]);

  /* ---------- Override eines verworfenen Turns (v7.54, Spec 5.5) ---------- */
  // "Trotzdem übernehmen"/"Ohne Lösch-/Ersetz-Ops übernehmen": committet
  // GENAU den Text, den die Diff-Vorschau zeigt (buildOverrideGroups, s. o.),
  // NUR wenn der Live-Cache-Stand für JEDE Gruppe noch exakt dem Phase-1-
  // "before" entspricht (K-🟡6, requireIdenticalBase - kein Re-Apply/
  // Re-Gate). Mutiert die BESTEHENDE Assistent-Nachricht (kein neuer
  // Chat-Eintrag - strikt alternierende Rollen, siehe DECISIONS #63 C).
  const applyRejectedTurn = async () => {
    const rt = rejectedTurnRef.current;
    if (!rt || busy) return;
    if (!connected || !settingsRef.current) { setShowSettings(true); return; }
    const cfg = settingsRef.current;
    setBusy(true);
    try {
      const groups = buildOverrideGroups(rt.plan);
      const commitMsg = rt.commitMsg + " (trotz Prüfhinweis übernommen)";
      const result = await commitPlannedGroups(cfg, groups, commitMsg, { requireIdenticalBase: true });
      const savedNames = result.changed.map((c) => c.name);

      if (result.conflict && !savedNames.length) {
        // Basisprüfung (docCache !== before) hat VOR jedem Commit
        // zugeschlagen - commitPlannedGroups hat bereits den passenden
        // Banner gesetzt ("seit dem Prüfhinweis geändert – bitte erneut
        // senden"). Die Pille bleibt UNVERÄNDERT stehen (nichts wurde
        // committet, der Turn ist weiterhin exakt der verworfene von
        // vorher) - nur die Buttons verschwinden (rejectedTurnId geleert).
        setChat((prev) => prev.map((m) => (m.rejectedTurnId === rt.id ? { ...m, rejectedTurnId: undefined } : m)));
        setRejectedTurn(null);
        return;
      }

      const notApplied = [...result.notApplied2];
      const infos = [...result.infos2];
      let memoryUpdated = false;
      // TURN-REGELN 6/7: Gedächtnis NUR ohne Konflikt - eine Teilübernahme
      // (Konflikt MITTEN in der Schleife) soll das Gedächtnis nicht
      // mitziehen, der Turn bleibt für den fehlenden Teil erneut sendbar
      // (bewusst ANDERS als der Normal-Konfliktpfad in send(), der das
      // Gedächtnis committet - dort war die Notizbuch-Entscheidung positiv,
      // hier ist der Nutzerwunsch nur teilweise erfüllbar).
      if (!result.conflict && rt.memoryOps.length) {
        const memResult = await commitMemory(cfg, rt.memoryOps);
        memoryUpdated = memResult.committed;
        for (const na of memResult.notApplied) notApplied.push(na);
      }

      // Nacharbeit Runde 2 (🔵): commitLabel MUSS vor switchNotebook() weiter
      // unten berechnet werden - switchNotebook setzt activeNbRef.current
      // SYNCHRON (siehe dort), danach würde "result.changed[0].id ===
      // activeNbRef.current" bei genau einer Override-Gruppe in einem ANDEREN
      // Notizbuch fälschlich wahr, das 💾-Label verlöre den Notizbuchnamen.
      // send() bestimmt "commit" aus demselben Grund bereits VOR dem
      // Auto-Wechsel - hier dieselbe Reihenfolge herstellen.
      const commitLabel = savedNames.length
        ? (savedNames.length === 1 && result.changed[0].id === activeNbRef.current
            ? commitMsg
            : savedNames.join(", ") + " · " + commitMsg)
        : undefined;

      if (result.changed.length) {
        // Aufklapp-/Auto-Wechsel-Logik wie im Normalpfad (send()).
        for (const ch of result.changed) {
          const touched = ch.ops
            .flatMap((o) => [o.heading, o.to_heading, o.from_heading])
            .map((h) => dispHead(h))
            .filter(Boolean);
          if (!touched.length) continue;
          setCollapsedAll((prev) => {
            const cur = prev[ch.id];
            if (!cur || !Object.keys(cur).length) return prev;
            const nc = { ...cur };
            let hit = false;
            Object.keys(nc).forEach((k) => {
              const path = k.slice(2);
              if (touched.some((t) => path === t || path.startsWith(t + "/"))) { delete nc[k]; hit = true; }
            });
            return hit ? { ...prev, [ch.id]: nc } : prev;
          });
        }
        const activeChanged = result.changed.some((c) => c.id === activeNbRef.current);
        const others = result.changed.filter((c) => c.id !== activeNbRef.current);
        if (others.length && !activeChanged) switchNotebook(others[0].id);
        else if (activeChanged) setDoc(docCache.current[activeNbRef.current]);
      }

      // Nacharbeit Runde 3 (🔵): "unsavedNames" lief bisher über ALLE
      // Plan-Gruppen (per Namensgleichheit) statt nur über die, für die es
      // überhaupt etwas zu speichern gab - eine Gruppe, deren Override-Text
      // bereits identisch zur Basis ist (commitPlannedGroups: "text === base
      // -> continue", landet nie in "changed"), zählte trotzdem als "nicht
      // gespeichert", obwohl für sie nie etwas zu speichern war. "groups"
      // (siehe oben, buildOverrideGroups-Ergebnis) trägt bereits before/text
      // je nbId - per Id statt per Namen abgeglichen (mehrere Notizbücher
      // könnten theoretisch denselben Anzeigenamen tragen).
      const pending = groups.filter((g) => g.text !== g.before);
      const savedIds = new Set(result.changed.map((c) => c.id));
      const unsavedNames = pending.filter((g) => !savedIds.has(g.nbId)).map((g) => g.name);
      // K-🟡2 (Nacharbeit Runde 1): "nichts gewirkt" ist NICHT dasselbe wie
      // ein Konflikt (docCache !== before) - hier lief der Commit-Versuch
      // durch, aber die (ggf. um Lösch-Ops gekürzten) verbleibenden Ops haben
      // gegenüber "before" keinen Unterschied ergeben (z. B. ein atomic-Grund,
      // dessen Ziel-Op weiterhin an einem Skip-Grund scheitert) UND kein
      // Gedächtnis-Eintrag wurde committet - ohne diesen Fall würde die Pille
      // "übernommen" suggerieren, obwohl NICHTS gespeichert wurde.
      const nothingSaved = !result.conflict && !result.changed.length && !memoryUpdated;
      const overrideOpts = result.conflict
        ? { conflict: true, savedNames, unsavedNames }
        : (nothingSaved ? { nothingSaved: true } : {});
      const opsWarning = buildOpsWarning(notApplied);
      const warning = opsWarning
        ? buildOverrideWarning(rt.plan, overrideOpts) + "\n" + opsWarning
        : buildOverrideWarning(rt.plan, overrideOpts);

      // Mutation DERSELBEN Assistent-Nachricht (kein neuer Chat-Eintrag,
      // siehe Kopfkommentar) - "commit" NUR aus tatsächlich committeten
      // Gruppen (kein 💾, wenn "changed" leer bleibt).
      setChat((prev) => prev.map((m) => (m.rejectedTurnId === rt.id ? {
        ...m,
        commit: commitLabel,
        memory: memoryUpdated || undefined,
        warning,
        opsInfo: buildOpsInfo([...infos, ...(rt.plan.createdInfos || []), ...(rt.plan.softInfos || [])]) || undefined,
        rejectedTurnId: undefined,
      } : m)));
      setRejectedTurn(null);
      // Nacharbeit Runde 2 (🔵): NUR bei tatsächlich committeter Gruppe
      // dirty markieren (wie send(), Z. "if (commit && view === chat)") -
      // ein Override im nothingSaved-Fall (nichts committet) darf keine
      // "Notizen geändert"-Anzeige auslösen.
      if (commitLabel && view === "chat") setNotesDirty(true);
    } finally {
      setBusy(false);
    }
  };

  /* ---------- Chat archivieren (Markdown ins Daten-Repo, dann leeren) ---------- */
  const archiveChat = async () => {
    if (busy || archiving || !connected || !settingsRef.current) return;
    const cfg = settingsRef.current;
    // v7.54 (DECISIONS #112, Spec 5.4): der verworfene Turn (samt Diff-/
    // Override-Knöpfen) bezieht sich auf konkrete Chat-Nachrichten - nach dem
    // Archivieren gibt es die Nachricht im sichtbaren Chat nicht mehr.
    setRejectedTurn(null);
    setArchiving(true);
    try {
      // Frischen Remote-Stand dazuholen: state.json kann Nachrichten anderer
      // Geräte enthalten, die das 25s-Polling hier noch nicht geholt hat –
      // sie gehören mit ins Archiv, bevor der Chat geleert wird.
      let remoteChat = [];
      try {
        const st = await ghGetFile(cfg, STATE_PATH);
        const data = st ? JSON.parse(st.text) : null;
        if (data && Array.isArray(data.chat)) remoteChat = data.chat;
      } catch (e) { /* best effort – lokaler Stand genügt dann */ }
      const msgs = mergeChats(chat, remoteChat); // Begrüßung (ts 0) fällt raus
      if (!msgs.length) { setConfirmArchive(false); return; }
      const d = new Date();
      const md = chatToMarkdown(msgs, {
        resolveImg: (id) => imgIndex.current[id] || null,
        now: d,
      });
      const base = archiveBaseName(d);
      let path = "chats/" + base + ".md";
      for (let i = 2; await ghGetFile(cfg, path); i++) {
        path = "chats/" + base + "-" + i + ".md";
      }
      await ghPutFile(cfg, path, utf8ToB64(md), "Chat archiviert (" + msgs.length + " Nachrichten)");
      // Erst nach erfolgreichem Schreiben leeren; der Save-Effect bringt
      // den geleerten Chat debounced nach state.json (alle Geräte).
      setChat([WELCOME]);
      setConfirmArchive(false);
      setBanner({ kind: "ok", text: "Chat archiviert: " + msgs.length + " Nachrichten → " + path });
    } catch (e) {
      setBanner({
        kind: "warn",
        text: "Archivieren fehlgeschlagen: " + (e && e.message ? e.message : e) +
          " – der Chat wurde nicht geleert.",
      });
    } finally {
      setArchiving(false);
    }
  };

  /* ---------- Zuklappen (pro Notizbuch) ---------- */
  const toggleCollapse = (key) => {
    setCollapsedAll((prev) => {
      const id = activeNbRef.current;
      const cur = { ...(prev[id] || {}) };
      if (cur[key]) delete cur[key];
      else cur[key] = true;
      return { ...prev, [id]: cur };
    });
  };

  /* ---------- Hintergrundwissen (Dateien pro Notizbuch) ---------- */
  // Extrahierte Texte des Notizbuchs laden (mit Cache).
  const ensureKnowledge = async (nbId) => {
    const cfg = settingsRef.current;
    if (!cfg || !connectedRef.current) return [];
    const items = knowledgeIndex.current[nbId] || [];
    await Promise.all(items.map(async (it) => {
      if (knowledgeTexts.current[it.extractPath] !== undefined) return;
      try {
        const f = await ghGetFile(cfg, it.extractPath);
        knowledgeTexts.current[it.extractPath] = f ? f.text : "";
      } catch (e) {
        knowledgeTexts.current[it.extractPath] = "";
      }
    }));
    return items
      .map((it) => ({ name: it.name, text: knowledgeTexts.current[it.extractPath] }))
      .filter((f) => f.text);
  };

  // Kompletter KI-Kontext: alle Notizbücher + Wissen des aktiven.
  const buildNbCtx = async () => {
    const activeId = activeNbRef.current;
    const activeFiles = await ensureKnowledge(activeId);
    const others = notebooksRef.current
      .filter((n) => n.id !== activeId)
      .map((n) => ({
        notebook: n.name,
        files: (knowledgeIndex.current[n.id] || []).map((i) => i.name),
      }))
      .filter((o) => o.files.length);
    return {
      notebooks: notebooksRef.current.map((n) => ({ name: n.name, doc: docCache.current[n.id] || "" })),
      activeName: activeNotebook().name,
      knowledge: { activeFiles, others },
      memory: memoryRef.current, // globales Gedächtnis (v7.16), siehe lib/anthropic.js#buildSystem
    };
  };

  const uploadKnowledge = async (ev) => {
    const files = [...(ev.target.files || [])];
    ev.target.value = "";
    if (!files.length) return;
    if (!connectedRef.current || !settingsRef.current) { setShowSettings(true); return; }
    const cfg = settingsRef.current;
    const nbId = activeNbRef.current;
    const errors = [];
    const notes = []; // Erfolgs-Hinweise (z. B. „nur Extrakt gespeichert“)
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const step = `(${i + 1}/${files.length})`;
      try {
        if (file.size > 80 * 1024 * 1024) throw new Error("größer als 80 MB");
        // Über 25 MB wird nur der Text-Extrakt gespeichert: ein so großes
        // Original per Base64-PUT ist browserseitig fragil, und in Prompts
        // geht ohnehin nie das Original, nur der Extrakt.
        const extractOnly = file.size > 25 * 1024 * 1024;
        const name = safeFileName(file.name);
        if ((knowledgeIndex.current[nbId] || []).some((it) => it.name === name)) {
          throw new Error("Datei mit diesem Namen existiert bereits – erst löschen");
        }
        setKnowledgeBusy(`${file.name}: Text wird extrahiert … ${step}`);
        const text = await extractText(file);
        const path = knowledgeDir(nbId) + "/" + name;
        const extractPath = extractPathFor(path);
        if (extractOnly) {
          setKnowledgeBusy(`${file.name}: Extrakt wird hochgeladen … ${step}`);
          await ghPutFile(cfg, extractPath, utf8ToB64(text),
            "Wissen: Extrakt zu " + name + " (Original über 25 MB, nicht gespeichert)");
          notes.push(file.name + ": nur der Text-Extrakt wurde gespeichert (Original über 25 MB)");
        } else {
          setKnowledgeBusy(`${file.name}: Original wird hochgeladen … ${step}`);
          const putOrig = await ghPutFile(cfg, path, await fileToBase64(file), "Wissen: " + name + " hinzugefügt");
          setKnowledgeBusy(`${file.name}: Extrakt wird hochgeladen … ${step}`);
          try {
            await ghPutFile(cfg, extractPath, utf8ToB64(text), "Wissen: Extrakt zu " + name);
          } catch (e) {
            // Kein Original ohne Extrakt zurücklassen (wäre eine stumme Waise)
            try { await ghDeleteFile(cfg, path, "Wissen: Upload zurückgerollt (" + name + ")", putOrig.sha); } catch (e2) { /* best effort */ }
            throw e;
          }
        }
        knowledgeTexts.current[extractPath] = text;
        knowledgeIndex.current = {
          ...knowledgeIndex.current,
          [nbId]: [...(knowledgeIndex.current[nbId] || []), { name, path: extractOnly ? null : path, extractPath }],
        };
      } catch (e) {
        errors.push(file.name + ": " + (e && e.message ? e.message : e));
      }
    }
    setKnowledgeBusy(null);
    setKnowledgeVersion((v) => v + 1);
    if (errors.length) {
      setBanner({ kind: "warn", text: "Wissen-Upload teilweise fehlgeschlagen – " + errors.join("; ") });
    } else if (notes.length) {
      setBanner({ kind: "ok", text: notes.join("; ") });
    }
  };

  const deleteKnowledge = async (item) => {
    if (!connectedRef.current || !settingsRef.current) return;
    const cfg = settingsRef.current;
    const nbId = activeNbRef.current;
    setKnowledgeBusy(item.name + " wird gelöscht …");
    try {
      // Aktuelle Blob-SHAs holen (DELETE verlangt die SHA)
      const files = await ghListDir(cfg, knowledgeDir(nbId));
      const shaFor = (p) => { const f = files.find((x) => x.path === p); return f ? f.sha : null; };
      // Extrakt ZUERST löschen: scheitert danach das Original, bleibt ein
      // sichtbarer Eintrag zum erneuten Löschen (statt unsichtbarer Waise).
      const exSha = shaFor(item.extractPath);
      if (exSha) {
        await ghDeleteFile(cfg, item.extractPath, "Wissen: Extrakt zu " + item.name + " gelöscht", exSha);
        delete knowledgeTexts.current[item.extractPath];
      }
      const sha = item.path ? shaFor(item.path) : null; // Extrakt-only: kein Original
      if (sha) await ghDeleteFile(cfg, item.path, "Wissen: " + item.name + " gelöscht", sha);
      knowledgeIndex.current = {
        ...knowledgeIndex.current,
        [nbId]: (knowledgeIndex.current[nbId] || []).filter((it) => it.extractPath !== item.extractPath),
      };
      delete knowledgeTexts.current[item.extractPath];
    } catch (e) {
      setBanner({ kind: "warn", text: "Löschen fehlgeschlagen: " + (e && e.message ? e.message : e) });
    } finally {
      setKnowledgeBusy(null);
      setKnowledgeVersion((v) => v + 1);
    }
  };

  /* ---------- Notizbuch wechseln / anlegen ---------- */
  const switchNotebook = (id) => {
    if (editingRef.current || id === activeNbRef.current) return;
    const nb = notebooksRef.current.find((n) => n.id === id);
    if (!nb) return;
    setActiveNb(id);
    activeNbRef.current = id;
    setDoc(docCache.current[id] ?? INITIAL_DOC);
    setActiveSec(0);
    setExpanded(null);
    setExpandedData(null);
    // v7.52.2 (Review-Finding 1, DECISIONS #110): SOFORT den gecachten (oder
    // "unbekannt")-Stand zeigen, VOR dem asynchronen refreshMeta-Abruf – nie
    // den Zähler des gerade VERLASSENEN Notizbuchs stehen lassen (Kern des
    // Tester-Befunds, auch wenn der exakte Auslöser nicht reproduziert wurde).
    setMeta(resolveMetaForDisplay(metaCache.current, id));
    if (settingsRef.current && connectedRef.current) refreshMeta(settingsRef.current, id, nb.path);
  };

  const createNotebook = async (rawName) => {
    const name = String(rawName || "").trim();
    if (!name) { setNbError("Bitte einen Namen eingeben."); return; }
    if (!connectedRef.current || !settingsRef.current) {
      setNbError("Bitte zuerst in den Einstellungen verbinden.");
      return;
    }
    if (notebooksRef.current.some((n) => n.name.trim().toLowerCase() === name.toLowerCase())) {
      setNbError("Es gibt bereits ein Notizbuch mit diesem Namen.");
      return;
    }
    let id = slugify(name);
    while (id === ROOT_NB_ID || notebooksRef.current.some((n) => n.id === id)) id += "-2";
    const path = "notizbuecher/" + id + ".md";
    setCreatingNb(true);
    setNbError(null);
    try {
      const init = initialDocFor(name);
      const gen = writeGen.current;
      const put = await ghPutFile(settingsRef.current, path, utf8ToB64(init), "Notizbuch „" + name + "“ angelegt");
      // v7.66 (DECISIONS #148): Repo während des PUT gewechselt – die Liste
      // gehört jetzt dem neuen Repo.
      if (gen !== writeGen.current) {
        setShowNewNb(false);
        setNewNbName("");
        setBanner({ kind: "warn", text: "Das Notizbuch „" + name + "“ wurde noch im vorherigen Repo angelegt." });
        return;
      }
      setConfirmed(id, init, put.sha);
      const nbs = [...notebooksRef.current, { id, path, name }];
      setNotebooks(nbs);
      notebooksRef.current = nbs;
      notebookEpoch.current++; // siehe Deklaration oben: schützt vor einem gleichzeitigen, veralteten Fokus-Refresh
      setActiveNb(id);
      activeNbRef.current = id;
      setDoc(init);
      setActiveSec(0);
      // v7.52.2 (Review-Finding 1, DECISIONS #110): auch in den Cache
      // schreiben (sonst zeigte ein Wegwechseln-und-Zurückwechseln vor dem
      // ersten refreshMeta-Abruf den "unbekannt"-Platzhalter statt der
      // korrekten 1).
      const created = { count: 1, lastTs: Date.now() };
      metaCache.current.set(id, created);
      setMeta(created);
      setShowNewNb(false);
      setNewNbName("");
    } catch (e) {
      setNbError(e && e.message ? e.message : String(e));
    } finally {
      setCreatingNb(false);
    }
  };

  /* ---------- Notizbuch-Verwaltung (Admin-Seite) ---------- */
  // Reihenfolge im Dropdown: wandert über state.json (order) mit.
  const moveNotebook = (id, delta) => {
    const nbs = [...notebooksRef.current];
    const i = nbs.findIndex((n) => n.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= nbs.length) return;
    [nbs[i], nbs[j]] = [nbs[j], nbs[i]];
    setNotebooks(nbs);
    notebooksRef.current = nbs;
    // Schützt zusätzlich den RÜCKSCHREIB-Pfad von maybeRefresh (Review-Fund
    // zu v7.47): Dort ist "nbs" eine Momentaufnahme von VOR der
    // ghGetFile-Schleife. Verschiebt der Nutzer währenddessen ein
    // Notizbuch, würde ein anderweitig ausgelöstes setNotebooks(nbs) die
    // ALTE Reihenfolge zurückschreiben – genau das dritte Symptom des
    // E2E-Befunds ("angelegt UND SOFORT VERSCHOBEN"). Die Remote-Dateimenge
    // ändert sich dabei zwar nicht, die Epoche schützt aber nicht nur den
    // Reconcile, sondern auch dieses Zurückschreiben.
    notebookEpoch.current++;
  };

  // Umbenennen = H1-Titelzeile der Datei ändern (die Datei ist die einzige
  // Wahrheit für den Namen); Pfad/Slug bleiben stabil.
  const renameNotebook = async (id, rawName) => {
    if (busyRef.current) { setNbAdminError("Bitte warten – es läuft gerade eine Anfrage."); return; }
    const name = String(rawName || "").trim();
    const nb = notebooksRef.current.find((n) => n.id === id);
    if (!nb || !name || name === nb.name) { setNbRenameId(null); return; }
    if (notebooksRef.current.some((n) => n.id !== id && n.name.trim().toLowerCase() === name.toLowerCase())) {
      setNbAdminError("Es gibt bereits ein Notizbuch mit diesem Namen.");
      return;
    }
    if (!connectedRef.current || !settingsRef.current) {
      setNbAdminError("Bitte zuerst in den Einstellungen verbinden.");
      return;
    }
    setNbAdminBusy(id);
    setNbAdminError(null);
    try {
      const ok = await writeNotebook(id, (commit) => {
        const lines = (docCache.current[id] ?? "").split("\n");
        if (/^#\s+/.test(lines[0] || "")) lines[0] = "# " + name;
        else lines.unshift("# " + name);
        return commit(settingsRef.current, lines.join("\n"),
          "Notizbuch umbenannt: „" + nb.name + "“ → „" + name + "“");
      });
      if (!ok) return; // Konflikt: Banner ist gesetzt
      const nbs = notebooksRef.current.map((n) => (n.id === id ? { ...n, name } : n));
      setNotebooks(nbs);
      notebooksRef.current = nbs;
      // Wie bei moveNotebook (siehe dort): schützt den Rückschreib-Pfad von
      // maybeRefresh davor, den ALTEN Namen aus seiner Momentaufnahme
      // zurückzuschreiben, wenn währenddessen umbenannt wurde.
      notebookEpoch.current++;
      setNbRenameId(null);
    } catch (e) {
      setNbAdminError(e && e.message ? e.message : String(e));
    } finally {
      setNbAdminBusy(null);
    }
  };

  // „Smart Icon“ setzen: Bild wird quadratisch aufbereitet (mittig
  // beschnitten bzw. stark Längliches eingepasst) und als icons/<id>.png
  // im Daten-Repo abgelegt; die SHA erlaubt spätere Ersetzung.
  const setNotebookIcon = async (id, file) => {
    if (!file) return;
    if (!connectedRef.current || !settingsRef.current) {
      setNbAdminError("Bitte zuerst in den Einstellungen verbinden.");
      return;
    }
    const nb = notebooksRef.current.find((n) => n.id === id);
    if (!nb) return;
    setNbAdminBusy(id);
    setNbAdminError(null);
    try {
      const { dataUrl, base64 } = await makeNotebookIcon(file);
      const msg = "Icon für Notizbuch „" + nb.name + "“";
      const doPut = (sha) =>
        ghPutFile(settingsRef.current, "icons/" + id + ".png", base64, msg, sha || undefined);
      let put;
      try {
        put = await doPut(iconShas.current[id]);
      } catch (e) {
        if (!(e instanceof ShaConflictError)) throw e;
        // Anderes Gerät hat das Icon geändert: aktuelle SHA holen, einmal
        // erneut versuchen (Icon-Ersetzen ist gewollt Last-Writer-Wins).
        const files = await ghListDir(settingsRef.current, "icons");
        const cur = files.find((f) => f.name.toLowerCase() === id + ".png");
        put = await doPut(cur ? cur.sha : undefined);
      }
      iconShas.current[id] = put.sha;
      setNbIcons((prev) => ({ ...prev, [id]: dataUrl }));
    } catch (e) {
      setNbAdminError(e && e.message ? e.message : String(e));
    } finally {
      setNbAdminBusy(null);
    }
  };

  const removeNotebookIcon = async (id) => {
    if (!connectedRef.current || !settingsRef.current || !iconShas.current[id]) return;
    setNbAdminBusy(id);
    setNbAdminError(null);
    try {
      const nb = notebooksRef.current.find((n) => n.id === id);
      await ghDeleteFile(settingsRef.current, "icons/" + id + ".png",
        "Icon für Notizbuch „" + (nb ? nb.name : id) + "“ entfernt", iconShas.current[id]);
      delete iconShas.current[id];
      setNbIcons((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch (e) {
      setNbAdminError(e && e.message ? e.message : String(e));
    } finally {
      setNbAdminBusy(null);
    }
  };

  // Löschen entfernt die Notizbuch-Datei und ihr Hintergrundwissen aus dem
  // Daten-Repo (Bilder bleiben – sie sind repo-weit abgelegt). Das letzte
  // Notizbuch ist nicht löschbar.
  const deleteNotebook = async (id) => {
    if (busyRef.current) { setNbAdminError("Bitte warten – es läuft gerade eine Anfrage."); return; }
    const nb = notebooksRef.current.find((n) => n.id === id);
    if (!nb || notebooksRef.current.length <= 1) return;
    if (!connectedRef.current || !settingsRef.current) {
      setNbAdminError("Bitte zuerst in den Einstellungen verbinden.");
      return;
    }
    const cfg = settingsRef.current;
    setNbAdminBusy(id);
    setNbAdminError(null);
    try {
      // Hintergrundwissen zuerst (frische SHAs übers Listing)
      const kFiles = await ghListDir(cfg, knowledgeDir(id));
      for (const f of kFiles) {
        await ghDeleteFile(cfg, f.path, "Notizbuch „" + nb.name + "“ gelöscht: Wissensdatei entfernt", f.sha);
      }
      // In der Kette: die SHA gilt erst, wenn laufende Häkchen gespeichert sind.
      const deleted = await runInChain(id, async () => {
        await ghDeleteFile(cfg, nb.path, "Notizbuch „" + nb.name + "“ gelöscht", docShas.current[id]);
        forgetNotebook(id);
        return true;
      });
      if (!deleted) return; // Repo-Wechsel dazwischen: die Liste gehört dem neuen Repo
      if (iconShas.current[id]) {
        try {
          await ghDeleteFile(cfg, "icons/" + id + ".png", "Notizbuch „" + nb.name + "“ gelöscht: Icon entfernt", iconShas.current[id]);
        } catch (e2) { /* best effort – verwaistes Icon stört nicht */ }
        delete iconShas.current[id];
        setNbIcons((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
      const nbs = notebooksRef.current.filter((n) => n.id !== id);
      setNotebooks(nbs);
      notebooksRef.current = nbs;
      notebookEpoch.current++; // siehe Deklaration oben: schützt vor einem gleichzeitigen, veralteten Fokus-Refresh
      delete knowledgeIndex.current[id];
      metaCache.current.delete(id); // v7.52.2 (DECISIONS #110): kein Zähler für ein gelöschtes Notizbuch behalten
      setCollapsedAll((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setQuickNotesAll((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (id === activeNbRef.current) {
        const first = nbs[0];
        setActiveNb(first.id);
        activeNbRef.current = first.id;
        setDoc(docCache.current[first.id] ?? INITIAL_DOC);
        setActiveSec(0);
        setMeta(resolveMetaForDisplay(metaCache.current, first.id)); // v7.52.2: siehe switchNotebook
        refreshMeta(cfg, first.id, first.path);
      }
      setNbDeleteId(null);
    } catch (e) {
      setNbAdminError(e && e.message ? e.message : String(e));
    } finally {
      setNbAdminBusy(null);
    }
  };

  /* ---------- Checklisten: Abhaken direkt in der Ansicht ---------- */
  // v7.65 (DECISIONS #147): Ein Klick reiht die ABSICHT ein (lib/tasks.js);
  // den Text für den Commit baut erst der Speicher-Job aus dem dann
  // bestätigten Stand. "doc" ist der Text, auf den geklickt wurde.
  const toggleTask = (lineIdx, checked) => {
    const nbId = activeNbRef.current;
    const intent = taskIntent(doc, lineIdx, checked);
    if (!intent) return;
    // v7.54 (DECISIONS #112, Spec 5.4): ein Häkchen-Klick ändert den
    // docCache-Stand DIESES Notizbuchs direkt (synchron, kein await) - die
    // Diff-/Override-Vorschau eines noch offenen verworfenen Turns würde
    // sonst einen inzwischen überholten "before"-Stand zeigen bzw. der
    // Override-Basisprüfung (docCache === before) unnötig ins Leere laufen.
    if (rejectedTurnRef.current) setRejectedTurn(null);
    if (connected && settingsRef.current) {
      const task = { ...intent, msg: taskCommitMessage(intent.content, intent.checked) };
      pendingTasks.current[nbId] = [...(pendingTasks.current[nbId] || []), task];
      const late = turnTasks.current;
      if (late) late[nbId] = [...(late[nbId] || []), task];
      deriveDoc(nbId);
      saveTasks(nbId);
    } else {
      const next = applyTaskIntent(doc, intent);
      docCache.current[nbId] = next;
      docRef.current = next;
      setDoc(next);
    }
  };

  /* ---------- Layout (Splitter) & Schnellnotizen: pro Gerät merken ---------- */
  // Debounced: beim Ziehen/Tippen ändert sich der State bis zu 60×/s.
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) { /* egal */ }
    }, 300);
    return () => clearTimeout(t);
  }, [layout]);
  useEffect(() => {
    const t = setTimeout(() => {
      // Basis kommt bewusst FRISCH aus dem Ref (nicht aus den Effect-Deps) –
      // sie kann sich unabhängig von quickNotesAll ändern (siehe connect()/
      // maybeRefresh()/flushState()), der Schreibzeitpunkt hier ist ohnehin
      // nur die 300-ms-Debounce-Momentaufnahme für den Reload-Fall.
      saveQuickNotesCache(quickNotesAll, quickNotesBaseRef.current);
    }, 300);
    return () => clearTimeout(t);
  }, [quickNotesAll]);

  // Splitter: kind "chat" = Grenze Chat/Dokument (Prozent),
  // kind "nav" = Grenze Dokument/Abschnittsleiste (Pixel von rechts).
  const startSplit = (e, kind) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const rect = mainRef.current ? mainRef.current.getBoundingClientRect() : null;
    if (!rect) return;
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ohne Capture weiter */ }
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    const move = (ev) => {
      if (ev.buttons === 0) { up(); return; } // Taste außerhalb losgelassen
      if (kind === "chat") {
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        setLayout((l) => ({ ...l, chatPct: Math.min(80, Math.max(20, pct)) }));
      } else {
        const w = rect.right - ev.clientX;
        setLayout((l) => ({ ...l, navW: Math.min(360, Math.max(96, w)) }));
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  /* ---------- Schnellnotizen (Post-its, pro Notizbuch) ---------- */
  const addQuickNote = () => {
    const nbId = activeNbRef.current;
    setQuickNotesAll((prev) => {
      const cur = prev[nbId] || [];
      const n = cur.length;
      return {
        ...prev,
        [nbId]: [...cur, {
          id: newImgId(),
          text: "",
          x: 90 + (n % 5) * 32,
          y: 90 + (n % 5) * 32,
          w: 260,
          h: 200,
          u: Date.now(), // v7.57.1 (DECISIONS #119): Zeitstempel für mergeQuickNotes()
        }],
      };
    });
  };

  const updateQuickNote = (id, patch) => {
    const nbId = activeNbRef.current;
    setQuickNotesAll((prev) => ({
      ...prev,
      // "u" IMMER auf JEDE Änderung (Text/Position/Größe) frisch stempeln –
      // siehe lib/quicknotes.js#mergeQuickNotes: entscheidet bei einem
      // Konflikt zwischen zwei unabhängig geänderten Seiten.
      [nbId]: (prev[nbId] || []).map((q) => (q.id === id ? { ...q, ...patch, u: Date.now() } : q)),
    }));
  };

  const removeQuickNote = (id) => {
    const nbId = activeNbRef.current;
    setQuickNotesAll((prev) => ({
      ...prev,
      [nbId]: (prev[nbId] || []).filter((q) => q.id !== id),
    }));
  };

  // OK: Inhalt in den Prompt übernehmen, Notiz löschen.
  const submitQuickNote = (id) => {
    const n = quickNotes.find((q) => q.id === id);
    if (!n) return;
    // trimNoteBlock (statt n.text.trim()) kappt NUR führende Leerzeilen und
    // Whitespace am Ende, NICHT den Einzug der ersten inhaltstragenden Zeile
    // – Konsistenz zur Mehrzeilen-Tab-Einrückung in QuickNotes.jsx, die auch
    // die erste Zeile mit einrückt (siehe DECISIONS #114).
    const text = trimNoteBlock(n.text);
    if (text.trim()) {
      setInput((prev) => (prev.trim() ? prev + "\n\n" : "") + "Neue Schnellnotiz:\n" + text);
      setView("chat");
    }
    removeQuickNote(id);
  };

  /* ---------- Abschnitts-Navigation (Tabs rechts / mobiler Drawer) ---------- */
  // v7.14: parseTree liefert zusätzlich "chapters" (##-Abschnitte, die von
  // einer "# "-Zeile gruppiert werden); "sections" bleibt unverändert die
  // flache Liste mit globalem Index (jede Section trägt jetzt "chapter").
  const { sections, chapters } = useMemo(() => {
    const t = parseTree(doc);
    return { sections: t.sections, chapters: t.chapters };
  }, [doc]);

  // Leisten-Klappzustand der Kapitel-Gruppen (v7.14): rein UI-lokaler
  // State, NICHT persistiert (kein state.json/localStorage) – klappt in der
  // Leiste NUR die Liste der H2-Reiter unter einem Kapitel ein/aus. Das ist
  // ein GETRENNTES Konzept vom Klapp-Zustand des Kapitels IM DOKUMENT
  // (collapsedAll, Schlüssel "c:"+Titel, synct über state.json): ein
  // Kapitel kann in der Leiste eingeklappt sein, während es im Dokument
  // aufgeklappt bleibt, und umgekehrt. Schlüssel enthält die Notizbuch-Id,
  // damit ein Wechsel des Notizbuchs die Klappzustände nicht vermischt
  // (aber eben ohne Persistenz – Default nach Neuladen ist immer
  // aufgeklappt).
  const [navChapCollapsed, setNavChapCollapsed] = useState({});
  const navChapKey = (title) => activeNb + "::" + title;
  const toggleNavChap = (title) => {
    const key = navChapKey(title);
    setNavChapCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Scroll-Spy (onDocScroll unten) setzt activeSec; liegt der aktive
  // Abschnitt in einem Kapitel, das in der LEISTE gerade eingeklappt ist,
  // klappt es automatisch auf (sonst wäre die Hervorhebung unsichtbar).
  useEffect(() => {
    if (!chapters.length) return;
    const sec = sections[activeSec];
    const chap = sec ? chapters[sec.chapter] : null;
    if (!chap || chap.title === null) return;
    const key = navChapKey(chap.title);
    setNavChapCollapsed((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSec, chapters, sections, activeNb]);

  // Drawer per Escape schließen
  useEffect(() => {
    if (!navDrawer) return;
    const onKey = (e) => { if (e.key === "Escape") setNavDrawer(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navDrawer]);

  // Scroll-Spy kann activeSec auf eine TITELLOSE Sektion setzen (v7.28-Fix
  // "Allgemein"-Phantom: ein verwaistes "###" ohne vorausgehendes "##" hat
  // in der Leiste gar keinen Reiter, siehe renderSecTab unten, obwohl sein
  // Anker "sec-"+si im DOM weiterhin existiert, siehe DocView). Ohne diese
  // Auflösung würde beim Scrollen durch so eine Zone KEIN Reiter mehr
  // hervorgehoben (activeSec träfe keinen sichtbaren Tab-Index). Sinnvollstes
  // Verhalten (dokumentiert, Nutzerwunsch-Interpretation): der zuletzt
  // PASSIERTE betitelte Abschnitt bleibt hervorgehoben (Sticky-Nav-artig) –
  // gibt es noch keinen (Dokument beginnt bereits titellos), springt die
  // Hervorhebung auf den nächsten sichtbaren danach; gibt es GAR KEINEN
  // betitelten Abschnitt im Dokument, bleibt die Leiste ohne Hervorhebung
  // (-1, trifft keinen Reiter). Die KAPITEL-Gruppe (chapActive unten) ist
  // davon unberührt – die vergleicht direkt "sections[activeSec].chapter",
  // was auch für eine titellose Sektion einen gültigen Kapitel-Index liefert.
  const effectiveActiveSec = useMemo(() => {
    if (sections[activeSec] && sections[activeSec].title !== null) return activeSec;
    for (let i = activeSec; i >= 0; i--) if (sections[i] && sections[i].title !== null) return i;
    for (let i = activeSec + 1; i < sections.length; i++) if (sections[i].title !== null) return i;
    return -1;
  }, [activeSec, sections]);

  // Ein einzelner H2-Reiter – unverändertes Aussehen, jetzt als Helfer, weil
  // er sowohl flach (kein Kapitel) als auch eingerückt unter einem
  // Kapitel-Kopf gebraucht wird. Liefert bewusst NULL für eine titellose
  // Sektion (v7.28-Fix "Allgemein"-Phantom, siehe markdown.jsx#parseTree):
  // so ein Abschnitt hat im DOKUMENT selbst keinen Kopf – ein Reiter dafür
  // wäre ein Navigationsziel ohne sichtbares Gegenstück. Der Filter
  // passiert bewusst NUR HIER im Rendering, NICHT im Datenmodell: "sections"
  // bleibt die vollständige flache Liste mit globalen Indizes, sodass
  // Scroll-Spy/gotoSection/gotoChapter unverändert über "si" adressieren.
  const renderSecTab = (sec, si) => {
    if (sec.title === null) return null;
    return (
      <button
        key={si + sec.title}
        onClick={() => { gotoSection(si, sec.title); setNavDrawer(false); }}
        title={decodeBasicEntities(sec.title)}
        className={"w-full text-left text-xs pl-2.5 pr-2 py-1.5 mb-1.5 truncate rounded-r-xl border border-l-0 shadow-sm transition-colors " +
          (effectiveActiveSec === si
            ? "bg-white border-indigo-300 text-indigo-900 font-medium shadow"
            : "bg-gradient-to-r from-slate-50 to-slate-100 border-slate-200 text-slate-600 hover:from-indigo-50 hover:to-indigo-100 hover:text-slate-900")}
      >
        {decodeBasicEntities(sec.title)}
      </button>
    );
  };

  // Gemeinsamer Inhalt für die Desktop-Leiste und den mobilen Drawer;
  // das Schließen des Drawers ist am Desktop ein No-op.
  const sectionNavContent = (
    <>
      <button
        onClick={() => { addQuickNote(); setNavDrawer(false); }}
        className="w-full flex items-center gap-1.5 text-left text-xs font-medium pl-2.5 pr-2 py-2 mb-2 rounded-r-xl border border-l-0 border-amber-300 bg-gradient-to-r from-amber-50 to-amber-100 text-amber-900 shadow-sm hover:to-amber-200"
        title="Neue Schnellnotiz (Post-it)"
      >
        <StickyNote size={13} className="shrink-0" />
        Schnellnotiz
      </button>
      {!chapters.length
        ? sections.map((sec, si) => renderSecTab(sec, si))
        : chapters.map((chap, ci) => {
            const secsInChap = [];
            sections.forEach((sec, si) => { if (sec.chapter === ci) secsInChap.push([sec, si]); });
            // Implizites titelloses Kapitel ("H2 vor dem ersten H1"): flach
            // wie ohne Kapitel, kein Gruppen-Kopf.
            if (chap.title === null) return secsInChap.map(([sec, si]) => renderSecTab(sec, si));
            const navClosed = !!navChapCollapsed[navChapKey(chap.title)];
            const chapActive = sections[activeSec] && sections[activeSec].chapter === ci;
            return (
              <div key={"navchap" + ci} className="mb-1.5">
                <div
                  className={"flex items-stretch rounded-r-xl border border-l-0 shadow-sm mb-1 " +
                    (chapActive
                      ? "border-indigo-300 bg-gradient-to-r from-indigo-100 to-indigo-200"
                      : "border-slate-300 bg-gradient-to-r from-slate-100 to-slate-200")}
                >
                  {/* Chevron klappt NUR die Liste in der Leiste ein/aus
                      (lokaler UI-State, s. o.) – Klick auf den TITEL
                      navigiert stattdessen und klappt das Kapitel im
                      DOKUMENT auf (siehe gotoChapter). Getrennte Buttons +
                      stopPropagation, damit sich beide Gesten nicht
                      gegenseitig auslösen. */}
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleNavChap(chap.title); }}
                    title={navClosed ? "Abschnitte einblenden" : "Abschnitte ausblenden"}
                    className="px-1.5 py-1.5 shrink-0 text-slate-500 hover:text-slate-800"
                  >
                    <ChevronDown size={13} className={navClosed ? "-rotate-90" : ""} />
                  </button>
                  <button
                    onClick={() => { gotoChapter(ci, chap.title); setNavDrawer(false); }}
                    title={decodeBasicEntities(chap.title)}
                    className={"flex-1 min-w-0 text-left text-xs font-semibold py-1.5 pr-2 truncate " +
                      (chapActive ? "text-indigo-900" : "text-slate-800")}
                  >
                    {decodeBasicEntities(chap.title)}
                  </button>
                </div>
                {!navClosed && (
                  <div className="pl-3">
                    {secsInChap.map(([sec, si]) => renderSecTab(sec, si))}
                  </div>
                )}
              </div>
            );
          })}
    </>
  );

  const gotoSection = (si, title) => {
    const sec = sections[si];
    const chap = sec && chapters.length ? chapters[sec.chapter] : null;
    const chapKey = chap && chap.title !== null ? "c:" + chap.title : null;
    // Snapshot AUS DEM AKTUELLEN Render lesen (nicht im Updater unten): der
    // synchrone Scroll direkt danach muss wissen, ob das Kapitel gerade
    // erst aufklappt (siehe scrollToTarget unten).
    const wasChapCollapsed = !!(chapKey && collapsed[chapKey]);
    setCollapsedAll((prev) => {
      const id = activeNbRef.current;
      const cur = prev[id];
      const hasSec = cur && cur["s:" + title];
      const hasChap = chapKey && cur && cur[chapKey];
      if (!hasSec && !hasChap) return prev;
      const n = { ...cur };
      delete n["s:" + title];
      if (chapKey) delete n[chapKey];
      return { ...prev, [id]: n };
    });
    setActiveSec(si);
    const scrollToTarget = () => {
      const root = docScrollRef.current;
      const el = document.getElementById("sec-" + si);
      if (!root || !el) return;
      root.scrollTop =
        el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 4;
    };
    if (wasChapCollapsed) {
      // War das ENTHALTENDE Kapitel im Dokument eingeklappt, existiert der
      // Abschnitts-Anker ("sec-"+si) im DOM noch gar nicht (ein
      // eingeklapptes Kapitel verbirgt seine Abschnitte VOLLSTÄNDIG, siehe
      // DocView) – anders als ein einzelner eingeklappter ##-Abschnitt, der
      // seine Kopfzeile immer behält. Der Anker entsteht erst mit dem
      // nächsten Render; ein Tick später reicht (React hat den State-Update
      // aus diesem Klick-Handler dann längst gerendert).
      setTimeout(scrollToTarget, 0);
    } else {
      // Synchron scrollen: Das Aufklappen des Ziel-Abschnitts verschiebt
      // dessen Kopfzeile nicht, und RAF/Smooth-Scroll laufen in
      // eingebetteten Browsern (Hintergrund-Tabs) nicht zuverlässig.
      scrollToTarget();
    }
  };

  // Klick auf einen Kapitel-TITEL in der Leiste (v7.14): navigiert zum
  // Kapitel-Anker und klappt es IM DOKUMENT auf, falls zu (der Anker selbst
  // bleibt bei einem eingeklappten Kapitel immer im DOM, siehe DocView – nur
  // seine Abschnitte verschwinden -, daher hier IMMER synchron scrollbar).
  const gotoChapter = (ci, title) => {
    setCollapsedAll((prev) => {
      const id = activeNbRef.current;
      const cur = prev[id];
      const ck = "c:" + title;
      if (!cur || !cur[ck]) return prev;
      const n = { ...cur };
      delete n[ck];
      return { ...prev, [id]: n };
    });
    const chap = chapters[ci];
    if (chap && chap.secFrom < chap.secTo) setActiveSec(chap.secFrom);
    const root = docScrollRef.current;
    const el = document.getElementById("chap-" + ci);
    if (!root || !el) return;
    root.scrollTop =
      el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 4;
  };

  const onDocScroll = () => {
    const root = docScrollRef.current;
    if (!root) return;
    let act = 0;
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
      // Ganz unten: letzter Abschnitt gilt als aktiv, auch wenn seine
      // Überschrift die Oberkante nie erreicht.
      act = sections.length - 1;
    } else {
      const rootTop = root.getBoundingClientRect().top;
      for (let i = 0; i < sections.length; i++) {
        const el = document.getElementById("sec-" + i);
        if (el && el.getBoundingClientRect().top - rootTop <= 24) act = i;
      }
    }
    setActiveSec(act);
  };

  /* ---------- Feedback nach manuellen Änderungen ---------- */
  // Gleiche Behandlung wie Chat-Eingaben (Nutzerwunsch): Nach einer manuellen
  // Bearbeitung schaut das Modell einmal über die Änderung. Meldet es nichts
  // („OK“), bleibt der Chat unberührt – kein erzwungenes Feedback.
  // v7.16: res.ops (inkl. etwaiger memory_*-Ops) wird hier bewusst NIE
  // ausgewertet/angewendet – siehe den Kommentar unten ("ops werden hier
  // bewusst NIE angewendet"). Das gilt explizit AUCH fürs globale
  // Gedächtnis: der Feedback-Trigger verlangt laut feedback.js ohnehin
  // "ops":[], das Modell kann sich in diesem Pfad also nichts merken –
  // eine bewusste, dokumentierte Einschränkung, keine vergessene Ausnahme.
  const requestFeedback = async (oldDoc, newDoc) => {
    const cfg = settingsRef.current;
    if (!connectedRef.current || !cfg || !cfg.apiKey) return;
    let diffText = "";
    let diffArr = null;
    try {
      const d = diffLines(oldDoc, newDoc);
      if (d) {
        diffArr = d; // ROH (nicht contextize()!) – buildFeedbackFacts braucht
        // jede "s"/"a"-Zeile, um im Nachher-Dokument mitzuzählen, siehe dort.
        diffText = contextize(d)
          .map((r) =>
            r.t === "gap" ? "···"
            : r.t === "info" ? r.l
            : (r.t === "a" ? "+ " : r.t === "d" ? "− " : "  ") + r.l)
          .join("\n");
      }
    } catch (e) { /* Diff ist optional */ }
    const nb = activeNotebook();
    setBusy(true);
    setBusyLabel("prüft die Änderung …");
    try {
      // v7.57.1 (DECISIONS #118/#121/#130/#131): buildNbCtx() läuft VOR dem
      // Trigger-Aufbau – buildFeedbackFacts() braucht den NACH-dem-Commit-
      // Stand ALLER Notizbücher, um Vorkommen zu zählen. buildFeedbackRequest()
      // (Fakten+Trigger bauen) steckt in feedback.js – ohne TipTap-Harness
      // testbar, siehe tests/feedback.test.js. Das zwischen #118 und #129
      // gewachsene Fakten-"Netz" (eigener Chat-Anhang über m.opsInfo,
      // Formatierungs-Toleranz) ist per NUTZERENTSCHEIDUNG wieder entfernt
      // (DECISIONS #130) – die Modellantwort wird seither wieder wie vor
      // v7.57.1 direkt über isNoFeedback()/dedupeFeedbackParagraphs()
      // ausgewertet, ohne eigenen Anhang.
      const nbCtx = await buildNbCtx();
      const { trigger } = buildFeedbackRequest(diffArr, diffText, nbCtx.notebooks, nb.name);
      const res = await callClaude(cfg.apiKey, trigger, nbCtx, stateRef.current.chat, model, null, null);
      const reply = (res.reply || "").trim();
      if (!isNoFeedback(reply)) {
        // ops werden hier bewusst NIE angewendet – reine Rückmeldung.
        // v7.11: nur im Feedback-Pfad (best effort, siehe feedback.js)
        // beinahe-identische Absätze innerhalb der Antwort selbst entfernen.
        const dedupedReply = dedupeFeedbackParagraphs(reply);
        setChat((prev) => [...prev,
          { role: "user", info: true, ts: Date.now(), text: "Notizbuch „" + nb.name + "“ manuell bearbeitet" },
          {
            role: "assistant",
            ts: Date.now(),
            text: dedupedReply,
            sources: res.sources && res.sources.length ? res.sources : undefined,
          },
        ].slice(-80));
        if (viewRef.current !== "chat") setChatDirty(true);
      }
    } catch (e) {
      /* Feedback ist best effort – kein Fehler-Spam im Chat */
    } finally {
      setBusy(false);
      setBusyLabel("strukturiert …");
    }
  };

  /* ---------- Manuelles Bearbeiten (WYSIWYG) ---------- */
  const startEdit = () => {
    const nbId = activeNbRef.current;
    editBase.current = {
      nbId, gen: writeGen.current, rev: foreignRev.current[nbId] || 0, own: ownRev.current[nbId] || 0,
      // false: nie geladen – der Editor zeigt dann nur den Ersatztext
      loaded: confirmedDocs.current[nbId] !== undefined,
    };
    setEditing(true);
  };
  const cancelEdit = () => setEditing(false);
  // v7.66 (DECISIONS #148): Warum der offene Editor nicht ins Repo schreiben
  // darf (null: er darf). Sein Text würde das echte Notizbuch bzw. das
  // gleichnamige eines anderen Repos überschreiben. "online": Ohne Verbindung
  // bleibt ein ohne Stand geöffneter Editor wie bisher lokal.
  const editorBlockReason = (online) => {
    const edit = editBase.current;
    if (!edit) return null;
    if (online && !edit.loaded) {
      return "Der Editor wurde geöffnet, bevor der Stand dieses Notizbuchs aus dem Repo geladen war, und speichert deshalb nicht.";
    }
    if (edit.gen !== writeGen.current) {
      return "Der Editor wurde vor dem Wechsel auf ein anderes Repo geöffnet und speichert deshalb nicht mehr.";
    }
    return null;
  };
  const warnIfEditorBlocked = (online) => {
    const blocked = editorBlockReason(online);
    if (blocked) {
      setBanner({
        kind: "warn",
        text: blocked + " Kopiere deinen Text bei Bedarf und schließe den Editor mit „Abbrechen“.",
      });
    }
    return !!blocked;
  };
  // Bekommt das fertige Markdown aus dem WYSIWYG-Editor.
  const saveEdit = async (md) => {
    if (busy) return; // keine parallelen Prüf-/Sendeläufe
    if (warnIfEditorBlocked(!!(connected && settingsRef.current))) return;
    // Gespeichert wird in das Notizbuch, mit dem der Editor geöffnet wurde.
    const edit = editBase.current;
    const nbId = edit.nbId;
    const oldDoc = nbId === activeNbRef.current ? doc : docCache.current[nbId];
    setSavingEdit(true);
    let cleaned;
    let conflict = false;
    try {
      // Auto-Titel-Auflösung (v7.12 Teil B, Auftrag "automatische Titel-
      // Ermittlung überall"): läuft über das GANZE Dokument, VOR der
      // übrigen Bereinigung/renumberCitations – deckt sowohl frisch
      // eingefügte/eingetippte Provider-Links ab (Paste beim Editieren,
      // vom Link-Popover-Auto-Fetch evtl. schon aufgelöst, aber z. B. auch
      // per Markdown-Paste möglich) ALS AUCH alte, noch unaufgelöste Links
      // (Titel===URL, z. B. vor v7.12 gespeichert) – Letzteres bewusst
      // gewollt (siehe Auftrag), auch wenn dadurch ein Speichern OHNE
      // sonstige inhaltliche Änderung einen Commit auslösen kann.
      // resolveProviderLinkTitles wirft laut eigenem Vertrag nie – ein
      // Fetch-Fehler lässt den Text einfach unaufgelöst, das Speichern
      // läuft ungehindert weiter (Await hier im vorhandenen
      // Speicher-Busy-Zustand savingEdit, siehe oben). Defensiver
      // .catch()-Fallback auf das UNAUFGELÖSTE md (Review-Fix 🔵, vor dem
      // Commit gemeldet): bräche der "wirft nie"-Vertrag doch einmal, wäre
      // `cleaned` sonst nie zugewiesen und die manuelle Bearbeitung ginge
      // beim Schließen des Editors STILL verloren (kein Commit, kein
      // Fehler-Banner) – der Fallback stellt sicher, dass mindestens der
      // unaufgelöste Text gespeichert wird.
      const resolvedMd = await resolveProviderLinkTitles(md).catch(() => md);
      // v7.22 (Review-Fund 🟡): stripInboxPlaceholder läuft HIER
      // bedingungslos (anders als in send(), siehe dort) – der Editor-Save
      // schreibt ohnehin nur, wenn sich "cleaned" unten von oldDoc
      // unterscheidet; ist der Platzhalter der EINZIGE Unterschied, ist das
      // GENAU der gewünschte Effekt ("verschwindet bei Bestands-
      // Notizbüchern beim nächsten Speichern automatisch"). Der leer-
      // geräumte Editor (unten, INITIAL_DOC-Zweig) bleibt bewusst
      // unangetastet – das frische Template darf den Platzhalter behalten.
      // linkifyFilePaths (v7.31) läuft wie im Chat-Pfad NACH renumberCitations
      // (siehe dort) über das GESAMTE gespeicherte Dokument – konsistent zu
      // resolveProviderLinkTitles oben, das hier ebenfalls bereits
      // dokumentweit statt fragmentweise arbeitet (Editor-Speichern kennt
      // ohnehin nur den ganzen Text, kein Fragment-Konzept).
      cleaned = resolvedMd.trim()
        ? stripInboxPlaceholder(linkifyFilePaths(renumberCitations(resolvedMd.replace(/\n{3,}/g, "\n\n").trim() + "\n")))
        : INITIAL_DOC;
      if (cleaned !== oldDoc) {
        // v7.54 (DECISIONS #112, Spec 5.4): VOR dem Commit invalidieren -
        // die manuelle Bearbeitung überschreibt den Phase-1-"before"-Stand
        // eines noch offenen verworfenen Turns für DIESES Notizbuch.
        if (rejectedTurnRef.current) setRejectedTurn(null);
        // connectedRef: die Verbindung kann während der Titel-Auflösung oben
        // erst zustande gekommen sein.
        if (connectedRef.current && settingsRef.current) {
          // auch: Repo-Wechsel während der Titel-Auflösung
          if (warnIfEditorBlocked(true)) return;
          const ok = await writeNotebook(nbId, (commit) => {
            if ((ownRev.current[nbId] || 0) !== edit.own) {
              const nb = notebooksRef.current.find((n) => n.id === nbId);
              setBanner({
                kind: "warn",
                text: "Das Notizbuch „" + (nb ? nb.name : nbId) + "“ wurde geändert, während der Editor offen war " +
                  "(z. B. durch den Chat). Dein Text wurde noch NICHT gespeichert – " +
                  "erneutes Speichern ersetzt diese Änderung.",
              });
              return false;
            }
            return commit(settingsRef.current, cleaned, "Manuelle Bearbeitung");
          }, edit.rev);
          // Wechsel, während der Auftrag wartete oder lief
          if (!ok && warnIfEditorBlocked(true)) return;
          // Nach dem Hinweis gilt ein erneutes Speichern als gewollt.
          if (!ok) {
            edit.rev = foreignRev.current[nbId] || 0;
            edit.own = ownRev.current[nbId] || 0;
          }
          conflict = !ok;
        } else {
          docCache.current[nbId] = cleaned;
          setDoc(cleaned);
        }
      }
    } finally {
      setSavingEdit(false);
    }
    if (conflict) return;
    setEditing(false);
    // bewusst nicht awaited; die Rückfrage nennt das aktive Notizbuch
    if (cleaned !== oldDoc && nbId === activeNbRef.current) requestFeedback(oldDoc, cleaned);
  };

  /* ---------- Historie (echte Git-Commits) ---------- */
  const openHistory = () => {
    setShowHistory(true);
    setExpanded(null);
    setExpandedData(null);
    setHistoryError(null);
    if (!connected || !settingsRef.current) { setHistory([]); return; }
    setHistoryLoading(true);
    // v7.51-Fix: dieselbe Grenz-Commit-Abgrenzung wie in ghCommitMeta (siehe
    // dort und DECISIONS #105) – sonst zeigt/restauriert die Liste hier
    // Versionen eines früher gelöschten, gleichnamigen Vorgänger-Notizbuchs.
    ghListCommits(settingsRef.current, activeNotebook().path, 30)
      .then((list) => setHistory(truncateToCurrentIncarnation(list)))
      .catch((e) => setHistoryError(e && e.message ? e.message : String(e)))
      .finally(() => setHistoryLoading(false));
  };

  const loadVersion = async (sha) => {
    const path = activeNotebook().path;
    const key = path + "@" + sha;
    if (versionCache.current.has(key)) return versionCache.current.get(key);
    const f = await ghGetFile(settingsRef.current, path, sha);
    const text = f ? f.text : null; // null: Datei existierte in diesem Stand noch nicht
    versionCache.current.set(key, text);
    return text;
  };

  const toggleExpand = async (entry) => {
    if (expanded === entry.sha) { setExpanded(null); setExpandedData(null); return; }
    setExpanded(entry.sha);
    setExpandedData(null);
    try {
      const text = await loadVersion(entry.sha);
      const parentText = entry.parent ? await loadVersion(entry.parent) : null;
      setExpandedData({ sha: entry.sha, text, parentText });
    } catch (e) {
      setExpandedData({ sha: entry.sha, error: e && e.message ? e.message : String(e) });
    }
  };

  // Wiederherstellen = alten Stand als NEUEN Commit schreiben (kein Force-Push)
  const restore = async (entry) => {
    const nb = activeNotebook();
    const text = versionCache.current.get(nb.path + "@" + entry.sha);
    if (typeof text !== "string" || text === doc) return;
    // v7.54 (DECISIONS #112, Spec 5.4): Historie-Restore überschreibt den
    // Notizbuch-Stand - ein noch offener verworfener Turn für DIESES
    // Notizbuch bezieht sich dann auf einen bereits ersetzten "before".
    if (rejectedTurnRef.current) setRejectedTurn(null);
    const ok = await writeNotebook(nb.id, (commit) =>
      commit(settingsRef.current, text, "Wiederhergestellt: Stand " + fmtStamp(entry.ts)),
      foreignRev.current[nb.id] || 0);
    if (ok) {
      setShowHistory(false);
      setExpanded(null);
      setExpandedData(null);
      // v7.55.1 (E2E-Fall C32 🟡, Review-Fix Runde 1, DECISIONS #113
      // „Abschluss vor Commit“): dieselbe Pillen-Mechanik wie die
      // "manuell bearbeitet"-Pille oben (requestFeedback) – role:"user",
      // info:true, dadurch identisches Rendering/Archivieren UND identischer
      // Weg in die API-History (anthropic.js#callClaude#msgs, siehe dort).
      // ANDERS als requestFeedbacks Pille NICHT zwingend von einer
      // Assistent-Antwort im selben setChat-Aufruf gefolgt (restore() macht
      // bewusst KEINEN API-Aufruf) - die dadurch mögliche Kollision "zwei
      // user-Nachrichten in Folge", sobald direkt danach eine normale
      // Chat-Nachricht kommt, fängt anthropic.js#callClaude jetzt generisch
      // ab (History-Merge gleichrolliger Nachbarn, siehe dort). Text kommt
      // aus buildRestoreInfo() (reiner Builder, oben) statt Inline-String,
      // damit tests/appOps.test.js den Wortlaut unabhängig pinnen kann.
      // Review-Fix (🔵 3, DECISIONS #113 Abschluss-Delta): restore:true
      // steuert unten im Rendering das Pillen-Icon (RotateCcw statt Pencil)
      // – rein optisch, unterscheidet die Wiederherstellen-Pille von der
      // "manuell bearbeitet"-Pille trotz identischer info:true-Mechanik.
      setChat((prev) =>
        [...prev, {
          role: "user", info: true, restore: true, ts: Date.now(), text: buildRestoreInfo(nb.name, entry.ts),
        }].slice(-80)
      );
      // Gleiche Sichtbarkeits-Konvention wie requestFeedbacks Pille oben:
      // Historie lässt sich auch aus der Dokumentansicht öffnen, der Nutzer
      // sieht die neue Pille dann nicht sofort.
      if (viewRef.current !== "chat") setChatDirty(true);
    }
  };

  /* ---------- Export / Kopieren / Backup ---------- */
  const downloadBlob = (content, mime, filename) => {
    try {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) { /* Download nicht möglich */ }
  };

  // Dateiname nach aktivem Notizbuch (QA-Finding G2: war fix „wissensbasis-…“)
  const exportMd = () =>
    downloadBlob(doc, "text/markdown",
      slugify(activeName) + "-" + new Date().toISOString().slice(0, 10) + ".md");

  const exportBackup = async () => {
    const images = { ...imgMap };
    const cfg = settingsRef.current;
    if (connected && cfg) {
      for (const [id, path] of Object.entries(imgIndex.current)) {
        if (images[id]) continue;
        try {
          const blob = await ghGetBlob(cfg, path);
          if (blob) images[id] = await blobToDataURL(blob.slice(0, blob.size, mimeForName(path)));
        } catch (e) { /* Bild überspringen */ }
      }
    }
    downloadBlob(
      JSON.stringify({
        v: 2,
        notebooks: notebooksRef.current.map((n) => ({ name: n.name, doc: docCache.current[n.id] || "" })),
        active: activeNbRef.current,
        doc, // Kompatibilität zum v1-Format: das aktive Notizbuch
        history: [],
        chat,
        model,
        collapsed: collapsedAll,
        images,
      }, null, 2),
      "application/json",
      "notizbuch-backup-" + new Date().toISOString().slice(0, 10) + ".json"
    );
  };

  const copyMd = async () => {
    try {
      await navigator.clipboard.writeText(doc);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) { /* Zwischenablage nicht verfügbar */ }
  };

  /* ---------- Import des Artifact-Backups ---------- */
  const importBackup = (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        runImport(data);
      } catch (e) {
        setBanner({ kind: "warn", text: "Import fehlgeschlagen: Datei ist kein gültiges JSON." });
      }
    };
    reader.readAsText(file);
    ev.target.value = "";
  };

  const runImport = async (data) => {
    const isV2 = data && Array.isArray(data.notebooks) && data.notebooks.length;
    if (!isV2 && (!data || typeof data.doc !== "string" || !data.doc.trim())) {
      setBanner({ kind: "warn", text: "Import fehlgeschlagen: Datei enthält kein gültiges Notizbuch-Backup." });
      return;
    }
    if (!connected || !settingsRef.current) {
      setShowSettings(true);
      return;
    }
    const cfg = settingsRef.current;

    const nh = Array.isArray(data.history) ? data.history : [];
    const nc = Array.isArray(data.chat) && data.chat.length ? data.chat.slice(-80) : [WELCOME];
    // v7.57 (DECISIONS #117): normalizeModelId statt MODELS.some(...) – siehe
    // Begründung beim Erstladen oben; Fallback bleibt das aktuell aktive
    // Modell (unverändert übernehmen statt auf MODELS[0] zu springen).
    const nm = normalizeModelId(data.model, model);
    // Klappzustände: v2 = Map pro Notizbuch, v1 = flach → Root-Notizbuch
    // (dorthin geht auch das v1-Dokument)
    let ncolAll = stateRef.current.collapsedAll || {};
    if (data.collapsed && typeof data.collapsed === "object") {
      const keys = Object.keys(data.collapsed);
      ncolAll = keys.length && keys.every((k) => k.startsWith("s:"))
        ? { ...ncolAll, [ROOT_NB_ID]: data.collapsed }
        : data.collapsed;
    }
    const imgs = data.images && typeof data.images === "object"
      ? Object.entries(data.images).filter(([id, url]) =>
          typeof url === "string" && /^[a-zA-Z0-9]+$/.test(id) && url.startsWith("data:image/"))
      : [];

    try {
      // 1. Bilder als Dateien anlegen (bereits vorhandene überspringen)
      let done = 0;
      for (const [id, url] of imgs) {
        done++;
        setImporting(`Bild ${done}/${imgs.length} wird übertragen …`);
        if (imgIndex.current[id]) continue;
        const parts = dataUrlParts(url);
        if (!parts) continue;
        const path = "bilder/" + id + "." + extForMime(parts.mime);
        await ghPutFile(cfg, path, parts.base64, "Import: Bild " + id);
        imgIndex.current[id] = path;
      }

      // 2. Notizbücher übernehmen
      if (isV2) {
        for (const item of data.notebooks) {
          if (!item || typeof item.doc !== "string" || !item.doc.trim()) continue;
          const nm2 = typeof item.name === "string" && item.name.trim() ? item.name.trim() : "Wissensbasis";
          setImporting("Notizbuch „" + nm2 + "“ wird übertragen …");
          let nb = notebooksRef.current.find((n) => n.name.trim().toLowerCase() === nm2.toLowerCase());
          if (!nb) {
            let id = slugify(nm2);
            while (id === ROOT_NB_ID || notebooksRef.current.some((n) => n.id === id)) id += "-2";
            nb = { id, path: "notizbuecher/" + id + ".md", name: nm2 };
            const nbs = [...notebooksRef.current, nb];
            setNotebooks(nbs);
            notebooksRef.current = nbs;
          }
          const ok = await writeNotebook(nb.id, (commit) => commit(cfg, item.doc, "Import: Notizbuch „" + nm2 + "“"),
            foreignRev.current[nb.id] || 0);
          if (!ok) throw new Error("Notizbuch „" + nm2 + "“ wurde parallel geändert – Import bitte erneut starten.");
        }
      } else {
        // v1 (Artifact-Backup): immer ins Root-Notizbuch – das ist die
        // Fortsetzung der alten Ein-Notizbuch-App, nicht das zufällig aktive.
        const nb = notebooksRef.current.find((n) => n.id === ROOT_NB_ID) || activeNotebook();
        setImporting("Notizbuch „" + nb.name + "“ wird übertragen …");
        const ok = await writeNotebook(nb.id, (commit) => commit(cfg, data.doc, "Import aus Artifact-Backup"),
          foreignRev.current[nb.id] || 0);
        if (!ok) {
          setImporting(null);
          setBanner({
            kind: "warn",
            text: "Import abgebrochen: Das Notizbuch wurde parallel geändert. Bitte den Import einfach noch einmal starten (bereits übertragene Bilder werden übersprungen).",
          });
          return;
        }
      }

      // 3. Alte Artifact-Historie einmalig archivieren
      if (nh.length) {
        setImporting("Alte Historie wird archiviert …");
        const cur = await ghGetFile(cfg, OLD_HISTORY_PATH);
        await ghPutFile(cfg, OLD_HISTORY_PATH,
          utf8ToB64(JSON.stringify(nh, null, 2)),
          "Import: alte Artifact-Historie archiviert",
          cur ? cur.sha : undefined);
      }

      // 4. Chat, Modell, Klappzustände nach state.json (Reihenfolge,
      // Schnellnotizen UND AutoKorrektur-Konfiguration des Geräts dabei
      // nicht verwerfen – ein Backup-Import betrifft nur Chat/Notizbücher).
      setImporting("Chat & Einstellungen werden übertragen …");
      const payload = serializeState(nc, nm, ncolAll, activeNbRef.current,
        notebooksRef.current.map((n) => n.id), stateRef.current.quickNotesAll, stateRef.current.autocorrect);
      const curSt = await ghGetFile(cfg, STATE_PATH);
      const putSt = await ghPutFile(cfg, STATE_PATH, utf8ToB64(payload),
        "Import: Chat & Einstellungen", curSt ? curSt.sha : undefined);
      stateSha.current = putSt.sha;
      lastSavedState.current = payload;

      // Lokalen Zustand nachziehen
      failedImgs.current = new Set();
      setDoc(docCache.current[activeNbRef.current] ?? INITIAL_DOC);
      setChat(nc);
      setModel(nm);
      setCollapsedAll(ncolAll);
      setImgMap((prev) => ({ ...prev, ...Object.fromEntries(imgs) }));
      setImporting(null);
      setShowHistory(false);
      setExpanded(null);
      setBanner({
        kind: "info",
        text: `Import abgeschlossen: ${isV2 ? data.notebooks.length + " Notizbuch/-bücher" : "Wissensbasis"}, ${imgs.length} Bild(er), Chat und Einstellungen übertragen` +
          (nh.length ? ", alte Historie archiviert." : "."),
      });
    } catch (e) {
      setImporting(null);
      setBanner({ kind: "warn", text: "Import fehlgeschlagen: " + (e && e.message ? e.message : "unbekannter Fehler") });
    }
  };

  const changeModel = (id) => setModel(id);

  /* ---------- Ladebildschirm ---------- */
  if (!loaded) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-slate-100">
        <div className="flex items-center gap-2 text-slate-500">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">Wissensbasis wird geladen …</span>
        </div>
      </div>
    );
  }

  // v7.52.2 (Review-Finding 1, DECISIONS #110): count===null (noch kein
  // bekannter Stand, siehe lib/meta.js UNKNOWN_META) zeigt "…" statt "neu"
  // ODER einer geratenen Zahl – kompakt, kein Layoutsprung, aber auch NIE
  // eine potenziell falsche/fremde Zahl. Review-Nachbesserung (Finding 4,
  // 🔵): "connected &&" ergänzt – ohne Verbindung ist "meta" schlicht der
  // (bewusste) UNKNOWN_META-Startwert, KEIN "noch unterwegs"-Ladezustand;
  // ohne diese Bedingung zeigte die Kopfzeile im unverbundenen Zustand
  // dauerhaft "…" statt wie vor v7.52.2 "neu"/"0 Versionen".
  const metaLoading = connected && meta.count === null;
  const lastStand = metaLoading ? "…" : (meta.lastTs ? fmtStamp(meta.lastTs) : "neu");
  // Unverbunden: kein Ladezustand, sondern schlicht "0" (siehe metaLoading
  // oben) statt eines rendernden "null" ohne Ziffer.
  const metaCountDisplay = metaLoading ? "…" : (meta.count ?? 0);
  const activeName = (notebooks.find((n) => n.id === activeNb) || { name: "Wissensbasis" }).name;
  const dotClass =
    saveState === "saving" ? "bg-amber-500 animate-pulse"
    : saveState === "saved" ? "bg-emerald-500"
    : saveState === "error" ? "bg-rose-600"
    : "bg-slate-300";

  /* ================================================================ */

  return (
    <div className="h-screen w-full flex flex-col bg-slate-100 text-slate-900 font-sans">
      <AppUpdate />

      {/* Kopfzeile */}
      {/* Review-Fix (Runde "Nachbesserung", PFLICHT/gelb): gap-2 sprengte bei
          360px Breite im verbundenen Zustand (NotebookMenu + max-w-28-Select)
          den Header um 4px trotz overflow-x:hidden – der Einstellungen-Button
          wurde rechts abgeschnitten. gap-1.5 auf Mobil (< sm) reicht, um die
          360px wieder einzuhalten (gemessen: rechte Kante 352px statt 364px),
          ab sm bleibt der gewohnte, großzügigere Abstand. */}
      <header className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 h-14 bg-white border-b border-slate-200">
        <img
          src={nbIcons[activeNb] || "icons/logo.png"}
          alt="Notizbuch"
          className={"w-7 h-7 " + (nbIcons[activeNb] ? "rounded-md border border-slate-200" : "")}
        />
        {notebooks.length ? (
          <NotebookMenu
            notebooks={notebooks}
            activeNb={activeNb}
            nbIcons={nbIcons}
            disabled={editing}
            onSelect={switchNotebook}
            onNew={() => { setNbError(null); setNewNbName(""); setShowNewNb(true); }}
            onAdmin={() => { setNbAdminError(null); setNbRenameId(null); setNbDeleteId(null); setShowNbAdmin(true); }}
          />
        ) : (
          <span className="font-semibold tracking-tight">Notizbuch</span>
        )}
        {/* Version auf sehr schmalen Screens ausblenden – der Header muss
            samt Historie/Einstellungen in 360 px passen (QA-Finding A3). */}
        <span className="hidden sm:inline font-mono text-xs text-slate-400">{APP_VERSION}</span>
        <span className={"w-2 h-2 rounded-full ml-1 " + dotClass}
          title={
            saveState === "saved" ? "Gespeichert (im Daten-Repo)"
            : saveState === "saving" ? "Speichert …"
            : saveState === "error" ? "Speicherfehler"
            : "Nicht verbunden"
          }
        />
        <div className="flex-1" />
        <div className="relative">
          <select
            value={model}
            onChange={(e) => changeModel(e.target.value)}
            // Review-Fix (Runde 5, blau/optional, DECISIONS #117): max-w-24
            // (96px) schnitt je nach Schriftbreite die Versionsnummer ab
            // ("Fable 5." statt "Fable 5.2").
            // max-w-28 (112px) schafft auf schmalen Bildschirmen (< sm)
            // wieder genug Platz für den vollen Modellnamen.
            className="appearance-none text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg pl-2 pr-6 py-1 text-slate-700 max-w-28 sm:max-w-none"
            title="Modell für die Strukturierung"
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          <ChevronDown size={12} className="absolute right-1 top-2 text-slate-500 pointer-events-none" />
        </div>
        <button
          onClick={openHistory}
          className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
          title="Historie & Backup"
        >
          <History size={16} />
        </button>
        <button
          onClick={() => { setConnectError(null); setShowSettings(true); }}
          className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
          title="Einstellungen"
        >
          <Settings size={16} />
        </button>
      </header>

      {saveState === "off" && !showSettings && (
        <div className="px-3 py-1.5 text-xs bg-amber-50 border-b border-amber-200 text-amber-800">
          Nicht verbunden – bitte über das Zahnrad die Einstellungen ausfüllen.
          Änderungen gelten bis dahin nur für diese Sitzung.
        </div>
      )}

      {saveState === "error" && (
        <div className="px-3 py-1.5 text-xs bg-rose-50 border-b border-rose-200 text-rose-800">
          Speichern fehlgeschlagen{storageError ? " – Meldung: „" + storageError + "“" : ""}.
          Deine Daten dieser Sitzung bleiben im Fenster erhalten; sichere sie notfalls über
          Historie → Backup exportieren.
        </div>
      )}

      {banner && (
        <div className={"flex items-start gap-2 px-3 py-1.5 text-xs border-b " +
          (banner.kind === "warn"
            ? "bg-amber-50 border-amber-200 text-amber-800"
            : "bg-emerald-50 border-emerald-200 text-emerald-800")}>
          {banner.kind === "warn" && <AlertTriangle size={14} className="shrink-0 mt-0.5" />}
          <span className="flex-1">{banner.text}</span>
          <button onClick={() => setBanner(null)} className="shrink-0 p-0.5 rounded hover:bg-black/5">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Mobiler Umschalter */}
      <div className="md:hidden flex gap-1 m-2 p-1 bg-white border border-slate-200 rounded-xl">
        <button
          onClick={() => { setView("chat"); setChatDirty(false); }}
          className={"relative flex-1 py-1.5 rounded-lg text-sm font-medium " +
            (view === "chat" ? "bg-slate-900 text-white" : "text-slate-600")}
        >
          Chat
          {chatDirty && view !== "chat" && (
            <span className="absolute top-1 right-3 w-2 h-2 bg-indigo-600 rounded-full" />
          )}
        </button>
        <button
          onClick={() => { setView("notes"); setNotesDirty(false); }}
          className={"relative flex-1 py-1.5 rounded-lg text-sm font-medium " +
            (view === "notes" ? "bg-slate-900 text-white" : "text-slate-600")}
        >
          {activeName}
          {notesDirty && view !== "notes" && (
            <span className="absolute top-1 right-3 w-2 h-2 bg-indigo-600 rounded-full" />
          )}
        </button>
      </div>

      {/* Hauptbereich */}
      <main ref={mainRef} className="flex-1 min-h-0 flex">

        {/* ---------------- Chat (links, Breite per Splitter) ---------------- */}
        <section
          style={{ "--chat-w": layout.chatPct + "%" }}
          className={(view === "chat" ? "flex" : "hidden") +
            " md:flex flex-col flex-1 md:flex-none md:w-[var(--chat-w)] min-w-0 bg-slate-50"}
        >
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-3">
            {chat.map((m, i) => m.info ? (
              <div key={i} className="flex justify-center">
                <span className="inline-flex items-center gap-1 text-xs text-slate-400 bg-slate-100 border border-slate-200 rounded-full px-2.5 py-0.5">
                  {/* Review-Fix (🔵 3, DECISIONS #113 Abschluss-Delta): die
                      Wiederherstellen-Pille (App.jsx#restore, restore:true)
                      bekommt ein eigenes Icon statt des Stift-Symbols der
                      "manuell bearbeitet"-Pille (requestFeedback) - beide
                      teilen sich zwar dieselbe info:true-Rendering-/
                      History-Mechanik, sind inhaltlich aber unterschiedliche
                      Ereignisse. */}
                  {m.restore ? <RotateCcw size={10} /> : <Pencil size={10} />}
                  {m.text}
                </span>
              </div>
            ) : (
              <div key={i} className={"flex flex-col " + (m.role === "user" ? "items-end" : "items-start")}>
                <div
                  className={
                    // Prozentbreite auf Mobil: die festen 28rem waren breiter
                    // als der Bildschirm – seit overflow-x-hidden wurde Text
                    // dann abgeschnitten statt gescrollt (QA-Finding).
                    "max-w-[88%] sm:max-w-md min-w-0 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words " +
                    (m.role === "user"
                      ? "bg-slate-800 text-slate-50 rounded-2xl rounded-br-sm"
                      : m.error
                        ? "bg-rose-50 border border-rose-300 text-rose-800 rounded-2xl rounded-bl-sm"
                        : "bg-white border border-slate-200 text-slate-800 rounded-2xl rounded-bl-sm shadow-sm")
                  }
                >
                  {m.imgId && (
                    imgMap[m.imgId] ? (
                      <img
                        src={imgMap[m.imgId]}
                        alt="Angehängtes Bild"
                        onClick={() => setLightbox(imgMap[m.imgId])}
                        className={"max-h-40 max-w-full rounded-lg border border-slate-300 cursor-pointer " + (m.text ? "mb-2" : "")}
                      />
                    ) : (
                      <span className="block text-xs opacity-70 mb-1">[Bild]</span>
                    )
                  )}
                  {m.fileName && (
                    <span className={"inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs border " +
                      (m.text ? "mb-2 " : "") +
                      (m.role === "user" ? "bg-white/15 border-white/30" : "bg-slate-100 border-slate-200 text-slate-700")}>
                      <Paperclip size={12} />
                      {m.fileName}
                    </span>
                  )}
                  {(() => {
                    // Fehlermeldungen sind Technik-Text der App, kein Modell-
                    // oder Nutzerinhalt – dort bleiben $-Zeichen unangetastet.
                    if (m.error) return m.text;
                    // Nutzer-Nachrichten haben keine Zitate, aber $/$$ darf
                    // auch dort gerendert werden (Nutzerwunsch), ebenso
                    // ```-Codeblöcke/`Inline-Code` (v7.7). Fences kommen
                    // ZUERST dran, Formeln laufen nur auf den verbleibenden
                    // Nicht-Code-Segmenten (expandFencedCodeInNodes).
                    if (m.role !== "assistant") {
                      return expandFencedCodeInNodes([m.text], (t) => renderMathText(t));
                    }
                    // cite-Tags der Websuche → klickbare Fußnoten. Wurde
                    // recherchiert, aber nichts inline zitiert, die
                    // konsultierten Quellen trotzdem auflisten. Codeblöcke/
                    // Formeln werden NACH den Zitaten aufgelöst
                    // (expandFencedCodeInNodes → expandMathInNodes je
                    // Nicht-Code-Segment), damit ein <cite>…$x$…</cite>-
                    // Segment beides bekommt, ohne dass sich die
                    // Ersetzungen ins Gehege kommen.
                    const { nodes, footnotes } = renderWithCites(m.text, m.sources || []);
                    const list = footnotes.length
                      ? footnotes
                      : (m.sources || [])
                          .filter((s) => /^https?:\/\//i.test(s.url)) // wie resolveSources
                          .map((s, i) => ({ num: i + 1, url: s.url, title: s.title || s.url }));
                    return (
                      <>
                        {expandFencedCodeInNodes(nodes, (t) => expandMathInNodes([t]))}
                        {list.length > 0 && (
                          <span className="block mt-2 pt-1.5 border-t border-slate-200 whitespace-normal">
                            {list.map((f) => (
                              <span key={f.num} className="block text-xs text-slate-400 truncate">
                                [{f.num}]{" "}
                                <a
                                  href={f.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-indigo-600 hover:underline"
                                >
                                  {f.title}
                                </a>
                              </span>
                            ))}
                          </span>
                        )}
                      </>
                    );
                  })()}
                </div>
                {m.commit && (
                  <div className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2 py-1">
                    <GitCommit size={12} />
                    <span>{fmtTime(m.ts)} · {m.commit}</span>
                  </div>
                )}
                {/* Gedächtnis-Badge (v7.16), gleiche Optik-Familie wie die
                    Commit-Badge oben – ein Turn kann beide gleichzeitig
                    auslösen (Notizbuch-Commit UND Gedächtnis-Update). */}
                {m.memory && (
                  <div className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2 py-1">
                    <span aria-hidden="true">🧠</span>
                    <span>Gedächtnis aktualisiert</span>
                  </div>
                )}
                {/* ⚠️-Warn-Badge (v7.21, Ops-Zuverlässigkeit): gleiche Optik-
                    Familie wie Commit-/Gedächtnis-Badge, aber amber statt
                    indigo – meldet Ops, die das Modell angekündigt, aber die
                    NICHTS am Notizbuch/Gedächtnis verändert haben (siehe
                    DECISIONS #63). m.warning kann mehrzeilig sein (mehrere
                    gebündelte Ops, siehe buildOpsWarning) – whitespace-pre-
                    wrap erhält die Zeilenumbrüche. */}
                {m.warning && (
                  <div className="mt-1 inline-flex items-start gap-1.5 max-w-[88%] sm:max-w-md text-xs text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1.5 whitespace-pre-wrap break-words">
                    <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                    <span>{m.warning}</span>
                  </div>
                )}
                {/* Diff-/Override-Buttons eines verworfenen Turns (v7.54,
                    Spec 5.4/TURN-REGELN 5): nur solange rejectedTurn (nicht-
                    persistierter State) zu DIESER Nachricht passt - nach
                    Reload/Invalidierung (saveEdit, Historie-Restore,
                    toggleTask, Remote-Refresh, neuer send()) ist der Marker
                    m.rejectedTurnId zwar noch da, "rejectedTurn" aber null,
                    die Buttons verschwinden dann automatisch (die Pille
                    selbst bleibt als Historie stehen). Override-Knopf ist
                    disabled, bis "Diff ansehen" mindestens einmal geöffnet
                    wurde (K-🟡7). */}
                {rejectedTurn && m.rejectedTurnId === rejectedTurn.id && (
                  <div className="mt-1 flex flex-col gap-1.5 max-w-[88%] sm:max-w-md">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRejectedDiffShown((v) => !v);
                          setRejectedDiffOpened(true);
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {rejectedDiffShown ? "Diff ausblenden" : "Diff ansehen"}
                      </button>
                      <button
                        type="button"
                        disabled={busy || !rejectedDiffOpened}
                        onClick={applyRejectedTurn}
                        title={!rejectedDiffOpened ? "Erst „Diff ansehen“ öffnen" : undefined}
                        className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-800 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {overrideLabel}
                      </button>
                    </div>
                    {rejectedDiffShown && (
                      <div className="space-y-2">
                        {overrideGroups.map((g) => (
                          <div key={g.nbId} className="bg-slate-50 border border-slate-200 rounded-lg p-2 max-h-48 overflow-y-auto overflow-x-auto">
                            <div className="text-[11px] font-medium text-slate-500 mb-1">{g.name}</div>
                            {/* Nacharbeit Runde 3 (🔵): eine atomic-Gruppe, bei der
                                nach dem Herausfiltern der Lösch-/Ersetz-Ops nur
                                noch eine weiterhin skippende Ziel-Op übrig bleibt
                                (nothingSaved-Fall, siehe applyRejectedTurn), hat
                                g.text === g.before - diffLines() liefert dafür
                                null, DiffRows würde das GESAMTE Dokument als <pre>
                                rendern und fälschlich eine Neuanlage suggerieren. */}
                            {g.text === g.before
                              ? <div className="text-xs text-slate-400 px-1">(keine Änderung – verbleibende Ops wirken nicht)</div>
                              : <DiffRows oldText={g.before} newText={g.text} />}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {/* ℹ️-Hinweis-Pille (v7.52, DECISIONS #106): gleiche Optik-
                    Familie/Struktur wie die ⚠️-Warn-Pille direkt darüber,
                    aber sky statt amber (angewendet, aber nicht wörtlich –
                    Kollisions-Umleitung/implizite Anlage, siehe
                    buildOpsInfo/ops.js#explainNote) – KEINE Verwechslung mit
                    Fehler/Wirkungslosigkeit. */}
                {m.opsInfo && (
                  <div className="mt-1 inline-flex items-start gap-1.5 max-w-[88%] sm:max-w-md text-xs text-sky-800 bg-sky-50 border border-sky-300 rounded-lg px-2.5 py-1.5 whitespace-pre-wrap break-words">
                    <Info size={12} className="shrink-0 mt-0.5" />
                    <span>{m.opsInfo}</span>
                  </div>
                )}
                {/* Dezenter Zeitstempel für alle übrigen Nachrichten (C4, v7.4).
                    WELCOME hat ts:0 (falsy) und bleibt bewusst ohne Zeit; bei
                    einer Commit-/Gedächtnis-/Warn-/Hinweis-Badge keinen
                    doppelten Stempel (die Commit-Badge zeigt die Zeit schon).
                    Ausrichtung folgt items-end/items-start des umgebenden
                    flex-col-Containers automatisch. */}
                {!m.commit && !m.memory && !m.warning && !m.opsInfo && m.ts ? (
                  <div className="mt-0.5 px-1 text-[10px] text-slate-400">{fmtTime(m.ts)}</div>
                ) : null}
              </div>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-slate-400 text-sm px-1">
                <Loader2 size={14} className="animate-spin" />
                <span>{busyLabel}</span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Eingabe */}
          <div className="p-2 border-t border-slate-200 bg-white">
            {imgError && (
              <div className="mb-1 text-xs text-rose-700">{imgError}</div>
            )}
            {pendingImg && (
              <div className="mb-2 flex items-center gap-2">
                <img src={pendingImg.dataUrl} alt="Vorschau"
                  className="h-16 rounded-lg border border-slate-300" />
                <span className="text-xs text-slate-500">
                  Bild wird mit der nächsten Nachricht analysiert und abgelegt.
                </span>
                <button onClick={() => setPendingImg(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="Bild entfernen">
                  <X size={14} />
                </button>
              </div>
            )}
            {pendingFile && (
              <div className="mb-2 flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-300 text-xs text-slate-700">
                  <Paperclip size={13} />
                  {pendingFile.name}
                </span>
                <span className="text-xs text-slate-500">
                  Wird mitgeschickt und im Daten-Repo abgelegt.
                </span>
                <button onClick={() => setPendingFile(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" title="Datei entfernen">
                  <X size={14} />
                </button>
              </div>
            )}
            {confirmArchive && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>
                  Gesamten Chat als Markdown im Daten-Repo (chats/) ablegen und hier leeren?
                </span>
                <button
                  onClick={archiveChat}
                  disabled={archiving || busy}
                  className={"px-2.5 py-1 rounded-lg bg-slate-800 text-white font-medium " +
                    (archiving || busy ? "opacity-50" : "hover:bg-slate-900")}
                >
                  {archiving ? "Archiviert …" : "Archivieren"}
                </button>
                <button
                  onClick={() => setConfirmArchive(false)}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 hover:bg-slate-50"
                >
                  Abbrechen
                </button>
              </div>
            )}
            {/* Diktat-Status und -Hinweise (v7.59, DECISIONS #139). Der Wrapper
                ist IMMER gerendert (eine aria-live-Region muss schon vor ihrem
                Inhalt existieren) und nimmt leer keinen Platz ein. Die
                Hinweiszeile selbst trägt bewusst KEIN eigenes role="status":
                zwei verschachtelte Live-Regionen können doppelt angesagt
                werden (v7.60). */}
            <div aria-live="polite">
              {dictActive && (
                <div className="mb-1.5 flex items-center gap-1.5 text-xs text-rose-700" data-dictation-status>
                  <span className="w-2 h-2 shrink-0 rounded-full bg-rose-600 motion-safe:animate-pulse" />
                  <span>{dictState === "starting" ? "Mikrofon wird gestartet … (ggf. Zugriff erlauben)"
                    : dictState === "listening" ? "Hört zu – Sprechpause oder erneutes Antippen beendet."
                    : "Wird abgeschlossen …"}</span>
                </div>
              )}
              {!dictActive && dictHint && (
                <div data-dictation-hint
                  className={"mb-1.5 flex items-start gap-2 px-2 py-1.5 rounded-lg text-xs border " +
                    (dictHint.kind === "warn" ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-slate-50 border-slate-200 text-slate-600")}>
                  {dictHint.kind === "warn" ? <AlertTriangle size={14} className="shrink-0 mt-0.5" /> : <Mic size={14} className="shrink-0 mt-0.5" />}
                  <span className="flex-1">{dictHint.text}</span>
                  {/* Nur in der Android-App (DECISIONS #140): springt in die
                      Android-Einstellungen der App bzw. des Erkennungsdienstes. */}
                  {dictHint.action && getAndroidBridge(window) && (
                    <button type="button" data-dictation-settings
                      onClick={() => openAndroidSettings(window, dictHint.action === "recognizer-settings" ? "recognizer" : "app")}
                      className="shrink-0 px-2 py-0.5 rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100">
                      Einstellungen öffnen
                    </button>
                  )}
                  <button type="button" onClick={() => setDictHint(null)} aria-label="Hinweis schließen" title="Hinweis schließen"
                    className="shrink-0 p-0.5 rounded hover:bg-black/5"><X size={13} /></button>
                </div>
              )}
            </div>
            {/* Eingabezeile als EIN Rahmen (v7.63, DECISIONS #145): [+] Feld
                [Mikrofon] [Senden]. Ein Tipp auf die freie Fläche (nicht auf
                einen Knopf) führt ins Feld; den Fokus zeigt der Rahmen, weil
                das Feld selbst keinen Rand hat. */}
            <div
              data-composer
              onClick={(e) => {
                if (e.target === e.currentTarget && chatInputRef.current) chatInputRef.current.focus();
              }}
              className="flex items-end p-1 rounded-3xl border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500"
            >
              <ComposerMenu
                canArchive={chat.some((m) => m.ts)}
                onAttach={() => imgInputRef.current && imgInputRef.current.click()}
                onArchive={() => setConfirmArchive(true)}
              />
              <input
                ref={imgInputRef}
                type="file"
                onChange={(e) => { attachAny(e.target.files && e.target.files[0]); e.target.value = ""; }}
                className="hidden"
              />
              {/* Das Feld wächst mit (v7.63): ein unsichtbarer Zwilling mit
                  demselben Text gibt die Höhe vor, das Feld liegt passgenau
                  darüber - ohne Messen, also auch bei Diktat, Leeren nach dem
                  Senden und geänderter Spaltenbreite richtig, auch in Firefox.
                  Das angehängte Leerzeichen hält eine Zeile offen (leeres Feld,
                  Umbruch am Textende). Das Feld darf die Höhe NICHT selbst
                  mitbestimmen (beide in einer Grid-Zelle): Chrome unter
                  Windows behält dann bei manchen Texten einen Scrollbalken,
                  bricht schmaler um und bleibt eine Zeile zu niedrig. */}
              <div className="relative flex-1 min-w-0">
                <div
                  aria-hidden="true"
                  data-composer-mirror
                  className={COMPOSER_TEXT_CLASS + "max-h-40 sm:max-h-64 invisible overflow-hidden whitespace-pre-wrap break-words"}
                >
                  {input + " "}
                </div>
                <textarea
                  ref={chatInputRef}
                  value={input}
                  // v7.59 (DECISIONS #139): während des Diktats schreibgeschützt
                  // - keine Bildschirmtastatur, keine Tastatur-Komposition
                  // gegen die programmatischen Textänderungen.
                  readOnly={dictActive}
                  onChange={(e) => setInput(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
                  }}
                  rows={1}
                  placeholder="Notiz eintippen …"
                  // v7.57 (Nutzerwunsch): getippter Text UND Platzhalter in
                  // 14px wie die Chat-Blasen (siehe COMPOSER_TEXT_CLASS). Den
                  // Fokus-Zoom von iOS Safari unter 16px verhindert zentral
                  // src/lib/viewport.js (DECISIONS #117).
                  className={COMPOSER_TEXT_CLASS + "absolute inset-0 w-full h-full resize-none overflow-x-hidden overflow-y-auto bg-transparent text-slate-800 outline-none"}
                />
              </div>
              {/* Mikrofon-Knopf (v7.59, DECISIONS #139). Ohne
                  Browser-Unterstützung (Firefox, WebView, unsicherer Kontext)
                  gar nicht gerendert. aria-label bleibt konstant, der Zustand
                  steckt in aria-pressed (ein wechselndes Label dazu läse ein
                  Screenreader widersprüchlich vor). */}
              {dictSupported && (
                <button
                  ref={micBtnRef}
                  type="button"
                  onClick={toggleDictation}
                  disabled={dictState === "stopping"}
                  aria-label="Diktieren"
                  aria-pressed={dictActive}
                  title={DICT_TITLE[dictState]}
                  data-dictation={dictState}
                  className={COMPOSER_BTN_CLASS + DICT_BTN_CLASS[dictState]}
                >
                  <Mic size={18} />
                </button>
              )}
              {/* Senden steht IMMER an derselben Stelle und ist während eines
                  Diktats gesperrt (v7.63): ein hastiger Tipp beim Beenden
                  schickt so nichts ab. */}
              <button
                type="button"
                onClick={send}
                disabled={dictActive}
                className={COMPOSER_BTN_CLASS + "ml-1 bg-indigo-700 text-white " +
                  (dictActive || busy || archiving || (!input.trim() && !pendingImg && !pendingFile)
                    ? "opacity-40" : "hover:bg-indigo-800")}
                title="Senden"
              >
                <Send size={18} />
              </button>
            </div>
          </div>
        </section>

        {/* Splitter Chat ↔ Dokument */}
        <div
          onPointerDown={(e) => startSplit(e, "chat")}
          className="hidden md:block w-1.5 shrink-0 cursor-col-resize bg-slate-200 hover:bg-indigo-400 active:bg-indigo-500 transition-colors touch-none"
          title="Breite anpassen"
        />

        {/* ---------------- Wissensbasis (rechts) ---------------- */}
        <section
          className={(view === "notes" ? "flex" : "hidden") +
            " md:flex flex-col flex-1 min-w-0 bg-white " +
            (flash ? "ring-2 ring-inset ring-indigo-300" : "")}
        >
          {/* Aktenkopf */}
          <div className="flex items-center gap-2 px-4 pt-4 pb-2">
            <div className="flex flex-col">
              <span className="text-xs tracking-widest uppercase text-slate-500 truncate max-w-56">{activeName}</span>
              <span className="font-mono text-xs text-slate-400">Stand {lastStand} · {metaCountDisplay} Versionen</span>
            </div>
            <div className="flex-1" />
            {!editing && (
              <>
                <button onClick={() => setNavDrawer(true)} title="Abschnitte"
                  className="md:hidden p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50">
                  <ListTree size={15} />
                </button>
                <button onClick={() => setShowKnowledge(true)} title="Hintergrundwissen (Dateien für dieses Notizbuch)"
                  className="relative p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50">
                  <Paperclip size={15} />
                  {(knowledgeIndex.current[activeNb] || []).length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-3.5 h-3.5 px-0.5 text-[9px] leading-none bg-indigo-600 text-white rounded-full flex items-center justify-center">
                      {(knowledgeIndex.current[activeNb] || []).length}
                    </span>
                  )}
                </button>
                <button onClick={copyMd} title="Markdown kopieren"
                  className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50">
                  {copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />}
                </button>
                <button onClick={exportMd} title="Als .md exportieren"
                  className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50">
                  <Download size={15} />
                </button>
                <button onClick={startEdit} title="Selbst bearbeiten"
                  className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50">
                  <Pencil size={15} />
                </button>
              </>
            )}
          </div>

          {editing ? (
            <DocEditor
              initialDoc={doc}
              imgMap={imgMap}
              onSave={saveEdit}
              onCancel={cancelEdit}
              saving={savingEdit || busy}
              navWidth={layout.navW}
              autocorrect={autocorrect}
              onAddImage={addEditorImage}
            />
          ) : (
            <div className="flex-1 min-h-0 flex">
              <div
                ref={docScrollRef}
                onScroll={onDocScroll}
                className="flex-1 min-h-0 overflow-y-auto px-4 pb-8"
              >
                <DocView
                  text={doc}
                  collapsed={collapsed}
                  onToggle={toggleCollapse}
                  imgMap={imgMap}
                  onImgClick={(src) => setLightbox(src)}
                  onToggleTask={toggleTask}
                  anchorPrefix="sec-"
                />
              </div>
              {/* Splitter Dokument ↔ Abschnittsleiste */}
              <div
                onPointerDown={(e) => startSplit(e, "nav")}
                className="hidden md:block w-1 shrink-0 cursor-col-resize bg-slate-100 hover:bg-indigo-400 active:bg-indigo-500 transition-colors touch-none"
                title="Breite anpassen"
              />

              {/* Abschnitts-Tabs (wie OneNote-Seitenleiste): alle ##-Überschriften.
                  Mobil ausgeblendet – dort übernimmt der Drawer (volle
                  Dokumentbreite, Öffnen per Knopf oder Randwischen). */}
              <nav
                style={{ "--nav-w": layout.navW + "px" }}
                className="hidden md:block md:w-[var(--nav-w)] shrink-0 overflow-y-auto py-2 pr-2 bg-slate-50/60"
              >
                {sectionNavContent}
              </nav>

              {/* Unsichtbarer Wisch-Streifen am rechten Rand (nur mobil).
                  Leicht vom Rand abgerückt (OS-Back-Geste liegt direkt an der
                  Kante); touch-pan-y lässt vertikales Scrollen durch. */}
              <div
                className="md:hidden fixed top-14 bottom-0 right-1.5 w-4 z-30 touch-pan-y"
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  edgeSwipe.current = { x: t.clientX, y: t.clientY };
                }}
                onTouchMove={(e) => {
                  if (!edgeSwipe.current) return;
                  const t = e.touches[0];
                  const dx = t.clientX - edgeSwipe.current.x;
                  const dy = t.clientY - edgeSwipe.current.y;
                  if (dx < -24 && Math.abs(dx) > Math.abs(dy)) {
                    setNavDrawer(true);
                    edgeSwipe.current = null;
                  }
                }}
                onTouchEnd={() => { edgeSwipe.current = null; }}
              />

              {/* Abschnitts-Drawer (nur mobil): von rechts, wie in OneNote/Docs */}
              {/* z-[45]: über den Post-its (z-40), unter echten Modals (z-50) */}
              {navDrawer && (
                <div className="md:hidden fixed inset-0 z-[45]" onClick={() => setNavDrawer(false)}>
                  <div className="absolute inset-0" style={{ backgroundColor: "rgba(15,23,42,0.35)" }} />
                  <nav
                    className="drawer-in absolute inset-y-0 right-0 w-60 max-w-[75vw] bg-slate-50 border-l border-slate-200 shadow-2xl overflow-y-auto py-3 pr-2 pl-1"
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => {
                      const t = e.touches[0];
                      edgeSwipe.current = { x: t.clientX, y: t.clientY };
                    }}
                    onTouchMove={(e) => {
                      if (!edgeSwipe.current) return;
                      const t = e.touches[0];
                      const dx = t.clientX - edgeSwipe.current.x;
                      const dy = t.clientY - edgeSwipe.current.y;
                      if (dx > 32 && Math.abs(dx) > Math.abs(dy)) {
                        setNavDrawer(false);
                        edgeSwipe.current = null;
                      }
                    }}
                    onTouchEnd={() => { edgeSwipe.current = null; }}
                  >
                    <div className="px-2.5 pb-2 text-xs font-semibold uppercase tracking-widest text-slate-400">
                      Abschnitte
                    </div>
                    {sectionNavContent}
                  </nav>
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* ---------------- Lightbox ---------------- */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(15,23,42,0.85)" }}
          onClick={() => setLightbox(null)}
        >
          <img src={lightbox} alt="Bild" className="max-h-full max-w-full rounded-lg shadow-xl" />
          <button
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 p-2 rounded-lg bg-white text-slate-700"
            title="Schließen"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* ---------------- Historie & Backup ---------------- */}
      {showHistory && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: "rgba(15,23,42,0.45)" }}
            onClick={() => setShowHistory(false)}
          />
          <div className="relative bg-white w-full md:max-w-2xl max-h-full rounded-t-2xl md:rounded-2xl shadow-xl flex flex-col" style={{ maxHeight: "85vh" }}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
              <History size={16} className="text-indigo-700" />
              <span className="font-semibold">Historie</span>
              <span className="font-mono text-xs text-slate-400">
                {metaCountDisplay} Versionen · Git-Commits in {settings ? settings.owner + "/" + settings.repo : "–"}
              </span>
              <div className="flex-1" />
              <button onClick={() => setShowHistory(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
              {historyLoading && (
                <div className="p-6 flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 size={14} className="animate-spin" />
                  Commits werden geladen …
                </div>
              )}
              {historyError && (
                <div className="p-6 text-sm text-rose-700">{historyError}</div>
              )}
              {!historyLoading && !historyError && history.length === 0 && (
                <div className="p-6 text-sm text-slate-500">
                  {connected
                    ? "Noch keine Versionen – die erste Änderung legt automatisch eine an."
                    : "Nicht verbunden – die Historie kommt aus den Git-Commits des Daten-Repos."}
                </div>
              )}
              {history.map((entry, idx) => {
                const isOpen = expanded === entry.sha;
                const isCurrent = idx === 0;
                const data = isOpen && expandedData && expandedData.sha === entry.sha ? expandedData : null;
                return (
                  <div key={entry.sha}>
                    <button
                      onClick={() => toggleExpand(entry)}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-slate-50"
                    >
                      <GitCommit size={14} className="text-indigo-600" />
                      <span className="font-mono text-xs text-slate-500">{fmtStamp(entry.ts)}</span>
                      <span className="text-sm text-slate-800 flex-1 truncate">{entry.msg}</span>
                      {isCurrent && (
                        <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                          aktuell
                        </span>
                      )}
                      <ChevronDown size={14}
                        className={"text-slate-400 " + (isOpen ? "rotate-180" : "")} />
                    </button>

                    {isOpen && (
                      <div className="px-4 pb-3">
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 max-h-64 overflow-y-auto overflow-x-auto">
                          {!data ? (
                            <div className="flex items-center gap-2 text-xs text-slate-400">
                              <Loader2 size={12} className="animate-spin" />
                              Stand wird geladen …
                            </div>
                          ) : data.error ? (
                            <div className="font-mono text-xs text-rose-700">{data.error}</div>
                          ) : data.parentText == null ? (
                            <pre className="font-mono text-xs text-slate-600 whitespace-pre-wrap">{data.text}</pre>
                          ) : (
                            <DiffRows oldText={data.parentText} newText={data.text || ""} />
                          )}
                        </div>
                        {!isCurrent && data && typeof data.text === "string" && (
                          <button
                            onClick={() => restore(entry)}
                            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 text-indigo-700 text-sm font-medium hover:bg-indigo-50"
                          >
                            <RotateCcw size={14} />
                            Diesen Stand wiederherstellen
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Backup-Leiste */}
            <div className="flex items-center gap-2 px-4 py-3 border-t border-slate-200">
              <button
                onClick={exportBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50"
              >
                <Download size={14} />
                Backup exportieren
              </button>
              <button
                onClick={() => fileInputRef.current && fileInputRef.current.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50"
              >
                <Upload size={14} />
                Backup importieren
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={importBackup}
                className="hidden"
              />
              <span className="hidden md:inline text-xs text-slate-400">
                Import versteht das Backup der alten Artifact-App (Migration).
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- Import-Fortschritt ---------------- */}
      {importing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ backgroundColor: "rgba(15,23,42,0.6)" }}
        >
          <div className="bg-white rounded-2xl shadow-xl px-6 py-5 flex items-center gap-3">
            <Loader2 size={18} className="animate-spin text-indigo-700" />
            <span className="text-sm text-slate-700">{importing}</span>
          </div>
        </div>
      )}

      {/* ---------------- Hintergrundwissen ---------------- */}
      {showKnowledge && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: "rgba(15,23,42,0.45)" }}
            onClick={() => !knowledgeBusy && setShowKnowledge(false)}
          />
          <div className="relative bg-white w-full md:max-w-lg max-h-full rounded-t-2xl md:rounded-2xl shadow-xl flex flex-col" style={{ maxHeight: "85vh" }}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
              <Paperclip size={16} className="text-indigo-700" />
              <span className="font-semibold">Hintergrundwissen</span>
              <span className="font-mono text-xs text-slate-400 truncate">{activeName}</span>
              <div className="flex-1" />
              <button onClick={() => !knowledgeBusy && setShowKnowledge(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
              {!connected && (
                <div className="p-6 text-sm text-slate-500">
                  Nicht verbunden – Wissensdateien liegen im Daten-Repo.
                </div>
              )}
              {connected && !(knowledgeIndex.current[activeNb] || []).length && (
                <div className="p-6 text-sm text-slate-500">
                  Noch keine Dateien. Hinterlege hier Hintergrundwissen zu diesem
                  Notizbuch (z. B. ein Handbuch als PDF) – es wird bei jedem Prompt
                  in diesem Notizbuch berücksichtigt.
                </div>
              )}
              {(knowledgeIndex.current[activeNb] || []).map((item) => (
                <div key={item.extractPath} className="flex items-center gap-2 px-4 py-2.5">
                  <Paperclip size={14} className="text-slate-400 shrink-0" />
                  <span className="text-sm text-slate-800 flex-1 truncate">{item.name}</span>
                  <button
                    onClick={() => deleteKnowledge(item)}
                    disabled={!!knowledgeBusy}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                    title="Datei und Extrakt löschen"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            {knowledgeBusy && (
              <div className="flex items-center gap-2 px-4 py-2 border-t border-slate-200 text-xs text-slate-500">
                <Loader2 size={13} className="animate-spin text-indigo-700" />
                {knowledgeBusy}
              </div>
            )}

            <div className="flex items-center gap-2 px-4 py-3 border-t border-slate-200">
              <button
                onClick={() => knowledgeFileRef.current && knowledgeFileRef.current.click()}
                disabled={!connected || !!knowledgeBusy}
                className={"inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-sm " +
                  (!connected || knowledgeBusy ? "opacity-40" : "hover:bg-slate-50")}
              >
                <FileUp size={14} />
                Dateien hinzufügen
              </button>
              <input
                ref={knowledgeFileRef}
                type="file"
                multiple
                accept={KNOWLEDGE_EXTS.map((e) => "." + e).join(",")}
                onChange={uploadKnowledge}
                className="hidden"
              />
              <span className="hidden md:inline text-xs text-slate-400">
                {KNOWLEDGE_EXTS.join(", ")} · Text wird beim Upload extrahiert
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- Neues Notizbuch ---------------- */}
      {showNewNb && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: "rgba(15,23,42,0.45)" }}
            onClick={() => setShowNewNb(false)}
          />
          <div className="relative bg-white w-full max-w-sm rounded-2xl shadow-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <BookOpen size={16} className="text-indigo-700" />
              <span className="font-semibold">Neues Notizbuch</span>
              <div className="flex-1" />
              <button onClick={() => setShowNewNb(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); createNotebook(newNbName); }}>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Eindeutiger Name
              </label>
              <input
                autoFocus
                value={newNbName}
                onChange={(e) => setNewNbName(e.target.value)}
                placeholder="z. B. Kochrezepte"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
              />
              {nbError && (
                <div className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {nbError}
                </div>
              )}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={creatingNb || !newNbName.trim()}
                  className={"inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-sm font-medium " +
                    (creatingNb || !newNbName.trim() ? "opacity-40" : "hover:bg-indigo-800")}
                >
                  {creatingNb ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  {creatingNb ? "Lege an …" : "Anlegen"}
                </button>
                <button type="button" onClick={() => setShowNewNb(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 text-sm hover:bg-slate-50">
                  Abbrechen
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNbAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: "rgba(15,23,42,0.45)" }}
            onClick={() => setShowNbAdmin(false)}
          />
          <div className="relative bg-white w-full max-w-md rounded-2xl shadow-xl p-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center gap-2 mb-3">
              <BookOpen size={16} className="text-indigo-700" />
              <span className="font-semibold">Notizbücher verwalten</span>
              <div className="flex-1" />
              <button onClick={() => setShowNbAdmin(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              {notebooks.map((n, i) => (
                <div key={n.id}
                  className={"rounded-xl border px-2.5 py-2 " +
                    (n.id === activeNb ? "border-indigo-300 bg-indigo-50/50" : "border-slate-200 bg-white")}>
                  <div className="flex items-center gap-1.5">
                    <img
                      src={nbIcons[n.id] || "icons/logo.png"}
                      alt=""
                      className={"w-6 h-6 shrink-0 " + (nbIcons[n.id] ? "rounded-md border border-slate-200" : "opacity-70")}
                    />
                    {nbRenameId === n.id ? (
                      <form className="flex-1 flex items-center gap-1.5"
                        onSubmit={(e) => { e.preventDefault(); renameNotebook(n.id, nbRenameValue); }}>
                        <input
                          autoFocus
                          value={nbRenameValue}
                          onChange={(e) => setNbRenameValue(e.target.value)}
                          className="flex-1 min-w-0 rounded-lg border border-indigo-300 px-2 py-1 text-sm"
                        />
                        <button type="submit" disabled={nbAdminBusy === n.id}
                          className="p-1.5 rounded-lg bg-indigo-700 text-white hover:bg-indigo-800"
                          title="Umbenennen">
                          {nbAdminBusy === n.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                        </button>
                        <button type="button" onClick={() => { setNbRenameId(null); setNbAdminError(null); }}
                          className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50">
                          <X size={13} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <span className="flex-1 min-w-0 truncate text-sm font-medium text-slate-800">
                          {n.name}
                          {n.id === activeNb && <span className="ml-1.5 text-xs font-normal text-indigo-600">(aktiv)</span>}
                        </span>
                        <button onClick={() => moveNotebook(n.id, -1)} disabled={i === 0}
                          className={"p-1.5 rounded-lg border border-slate-300 text-slate-500 " + (i === 0 ? "opacity-30" : "hover:bg-slate-50")}
                          title="Nach oben">
                          <ArrowUp size={13} />
                        </button>
                        <button onClick={() => moveNotebook(n.id, 1)} disabled={i === notebooks.length - 1}
                          className={"p-1.5 rounded-lg border border-slate-300 text-slate-500 " + (i === notebooks.length - 1 ? "opacity-30" : "hover:bg-slate-50")}
                          title="Nach unten">
                          <ArrowDown size={13} />
                        </button>
                        <button
                          onClick={() => { setNbRenameId(n.id); setNbRenameValue(n.name); setNbDeleteId(null); setNbAdminError(null); }}
                          className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50"
                          title="Umbenennen">
                          <Pencil size={13} />
                        </button>
                        <button
                          onClick={() => {
                            iconTargetNb.current = n.id;
                            setNbAdminError(null);
                            if (iconInputRef.current) iconInputRef.current.click();
                          }}
                          disabled={nbAdminBusy === n.id}
                          className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50"
                          title="Eigenes Icon hochladen (wird quadratisch zugeschnitten)">
                          {nbAdminBusy === n.id ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}
                        </button>
                        {nbIcons[n.id] && (
                          <button
                            onClick={() => removeNotebookIcon(n.id)}
                            disabled={nbAdminBusy === n.id}
                            className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50"
                            title="Icon entfernen (zurück zum Standard)">
                            <RotateCcw size={13} />
                          </button>
                        )}
                        <button
                          onClick={() => { setNbDeleteId(nbDeleteId === n.id ? null : n.id); setNbRenameId(null); setNbAdminError(null); }}
                          disabled={notebooks.length <= 1}
                          className={"p-1.5 rounded-lg border " + (notebooks.length <= 1
                            ? "border-slate-200 text-slate-300"
                            : "border-rose-200 text-rose-600 hover:bg-rose-50")}
                          title={notebooks.length <= 1 ? "Das letzte Notizbuch kann nicht gelöscht werden" : "Löschen"}>
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                  {nbDeleteId === n.id && (
                    <div className="mt-2 flex items-center gap-2 px-2 py-1.5 rounded-lg bg-rose-50 border border-rose-200">
                      <AlertTriangle size={13} className="text-rose-600 shrink-0" />
                      <span className="flex-1 text-xs text-rose-800">
                        „{n.name}“ samt Hintergrundwissen endgültig löschen? Alte Stände bleiben in der Git-Historie.
                      </span>
                      <button onClick={() => deleteNotebook(n.id)} disabled={nbAdminBusy === n.id}
                        className="px-2 py-1 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700">
                        {nbAdminBusy === n.id ? "Lösche …" : "Löschen"}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {nbAdminError && (
              <div className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {nbAdminError}
              </div>
            )}

            <input
              ref={iconInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files && e.target.files[0];
                e.target.value = "";
                if (f && iconTargetNb.current) setNotebookIcon(iconTargetNb.current, f);
              }}
            />
            <form className="mt-3 pt-3 border-t border-slate-200 flex items-center gap-2"
              onSubmit={(e) => { e.preventDefault(); createNotebook(newNbName); }}>
              <input
                value={newNbName}
                onChange={(e) => setNewNbName(e.target.value)}
                placeholder="Neues Notizbuch – Name"
                className="flex-1 min-w-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button type="submit" disabled={creatingNb || !newNbName.trim()}
                className={"inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-sm font-medium " +
                  (creatingNb || !newNbName.trim() ? "opacity-40" : "hover:bg-indigo-800")}>
                {creatingNb ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                Anlegen
              </button>
            </form>
            {nbError && showNbAdmin && (
              <div className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {nbError}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- Schnellnotizen (Post-its) ---------------- */}
      <QuickNotes
        notes={quickNotes}
        autocorrect={autocorrect}
        onChange={updateQuickNote}
        onRemove={removeQuickNote}
        onSubmit={submitQuickNote}
      />

      {/* ---------------- Einstellungen ---------------- */}
      {showSettings && (
        <SettingsDialog
          // URL-Vorbelegung (v7.30, siehe DECISIONS und
          // resolveConnectDialogInitial oben): "settings" gewinnt IMMER,
          // sobald eine Verbindung besteht – die URL-Parameter kommen nur
          // zum Zug, solange die App unverbunden ist, und liefern dann
          // höchstens { owner, repo } (PAT/API-Key bleiben leer, siehe
          // parseConnectPrefill).
          initial={resolveConnectDialogInitial(settings, connectPrefill)}
          model={model}
          onModelChange={changeModel}
          onSave={handleSaveSettings}
          onProvidersChange={handleProvidersChange}
          onLogout={handleLogout}
          onClose={() => setShowSettings(false)}
          connecting={connecting}
          error={connectError}
          hasSettings={!!settings}
          memory={memory}
          onMemorySave={handleMemorySave}
          autocorrect={autocorrect}
          onAutocorrectChange={handleAutocorrectChange}
          // DECISIONS #140: Version für die Diagnose der Spracheingabe
          // (Android-App).
          appVersion={APP_VERSION}
        />
      )}
    </div>
  );
}
