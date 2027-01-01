// Umzug der Verbindung aus der alten Android-App (APK 1.0, nicht mehr
// änderbar) in die neue (DECISIONS #143). Die alte App lädt diese Website und
// reicht Adressen mit fremdem Host an Android weiter; die neue App nimmt
// notizbuch-umzug:// an und gibt die Nutzlast an ihre eigene Seite.
//
// Bewusste Ausnahme von "Zugangsdaten nie in URLs" (v7.30): nur auf dem Gerät
// von App zu App, nur im Fragment, nur nach Antippen und Bestätigung. Die
// Nutzlast darf nie in console, Meldungen oder ins DOM.

import { isAndroidWebView } from "./dictation.js";
import { getAndroidBridge } from "./androidSpeech.js";
import { sanitizeLinkProviders } from "./linkProviders.jsx";

export const APK_URL = "https://github.com/tschachim/notizbuch-app/releases/download/android-apk/notizbuch.apk";

// Vertrag mit der Java-Seite: Adresse und Höchstlänge nicht einseitig ändern.
const LINK_PREFIX = "notizbuch-umzug://v1#";
const NUTZLAST_MAX = 50000;
const NUTZLAST_RE = /^[A-Za-z0-9_-]+$/;

const GH_NAME_RE = /^[A-Za-z0-9._-]+$/;
const GH_NAME_MAX = 100;
// Keine Leer- und Steuerzeichen; Tokens und Keys sind rund 100 Zeichen lang.
const GEHEIMNIS_RE = /^[^\s\u0000-\u001f\u007f-\u009f]+$/;
const GEHEIMNIS_MAX = 1000;

// Säuberung EINES Owner-/Repo-Werts, auch für die URL-Vorbelegung (App.jsx):
// trim, Länge <= 100, nur GitHub-namenssichere Zeichen, sonst null (still,
// KEIN Fehler-Banner für einen kaputten/manipulierten Wert).
export function sanitizeGhName(raw) {
  const v = String(raw || "").trim();
  if (!v || v.length > GH_NAME_MAX || !GH_NAME_RE.test(v)) return null;
  return v;
}

const istGeheimnis = (v) => typeof v === "string" && v.length <= GEHEIMNIS_MAX && GEHEIMNIS_RE.test(v);

// Gilt für Senden UND Empfangen. Kopiert die Felder einzeln, die
// saveSettings() speichert - nie per Spread ein fremdes Objekt.
function pruefeEinstellungen(s) {
  if (!s || typeof s !== "object") return null;
  const { owner, repo, pat, apiKey } = s;
  if (typeof owner !== "string" || typeof repo !== "string") return null;
  const o = sanitizeGhName(owner);
  const r = sanitizeGhName(repo);
  if (!o || !r || !istGeheimnis(pat) || !istGeheimnis(apiKey)) return null;
  return { owner: o, repo: r, pat, apiKey, linkProviders: sanitizeLinkProviders(s.linkProviders) };
}

export function istAlteApp(win) {
  if (!win) return false;
  return isAndroidWebView(win.navigator && win.navigator.userAgent) && !getAndroidBridge(win);
}

// Die neue App erkennt man an der Brücke MIT requestImport (APK 2.0 mit
// anderer Kennung); eine Brücke ohne diese Methode kann nichts empfangen.
export function getImportBruecke(win) {
  const b = getAndroidBridge(win);
  return b && typeof b.requestImport === "function" ? b : null;
}

export function baueUmzugsLink(settings) {
  const daten = pruefeEinstellungen(settings);
  if (!daten) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, settings: daten }));
  // Zeichenweise statt String.fromCharCode(...bytes): ein Spread großer
  // Arrays sprengt den Aufrufstapel.
  let binaer = "";
  for (let i = 0; i < bytes.length; i++) binaer += String.fromCharCode(bytes[i]);
  const nutzlast = btoa(binaer).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return nutzlast.length <= NUTZLAST_MAX ? LINK_PREFIX + nutzlast : null;
}

export function leseUmzug(nutzlast) {
  if (typeof nutzlast !== "string" || nutzlast.length > NUTZLAST_MAX || !NUTZLAST_RE.test(nutzlast)) return null;
  try {
    const binaer = atob(nutzlast.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binaer.length);
    for (let i = 0; i < binaer.length; i++) bytes[i] = binaer.charCodeAt(i);
    const daten = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!daten || daten.v !== 1) return null;
    return pruefeEinstellungen(daten.settings);
  } catch (e) {
    // Die Ursache wird bewusst verworfen: JSON-Fehler zitieren den Inhalt.
    return null;
  }
}
