import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { loadSettings, saveSettings } from "../lib/settings.js";
import { APK_URL, baueUmzugsLink, getImportBruecke, istAlteApp, leseUmzug } from "../lib/appUmzug.js";

const WARTEZEIT_MS = 2500;
const KEINE_APP =
  "Es hat sich keine neue App geöffnet. Bitte zuerst Schritt 1: herunterladen und installieren.";
const NICHT_UEBERTRAGBAR =
  "Die Verbindung lässt sich nicht übertragen. Bitte in der neuen App in den Einstellungen eintragen.";
const UNLESBAR =
  "Die Daten aus der alten App waren nicht lesbar. Bitte dort noch einmal auf „In neue App übernehmen“ tippen.";
const NICHT_GESPEICHERT = "Speichern fehlgeschlagen. Bitte noch einmal versuchen.";

const KNOPF = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-50";
const KNOPF_HAUPT = "rounded-lg border border-indigo-700 bg-indigo-700 px-3 py-2 text-white hover:bg-indigo-800";

// Umzug in die neue Android-App (DECISIONS #143): in der alten App ein
// Hinweis mit zwei Schritten, in der neuen ein Bestätigungsdialog, überall
// sonst nichts. App.jsx muss die Komponente im Ladebildschirm und danach an
// derselben Stelle im Baum halten: Die App liefert die Nutzlast nur einmal,
// ein Neu-Einhängen würde den offenen Dialog verlieren.
export default function AppUmzug({ verbunden, win = typeof window !== "undefined" ? window : null }) {
  const [ausgeblendet, setAusgeblendet] = useState(false);
  const [hinweis, setHinweis] = useState("");
  // null = kein Dialog; daten === null = Nutzlast unlesbar.
  const [eingang, setEingang] = useState(null);
  const stoppeWarten = useRef(() => {});
  const dialogRef = useRef(null);
  const offen = eingang !== null;

  useEffect(() => () => stoppeWarten.current(), []);

  useEffect(() => {
    const bruecke = getImportBruecke(win);
    if (!bruecke) return undefined;
    // Erst anmelden, dann abfragen: Java ruft diese Funktion auf.
    const empfang = (nutzlast) => setEingang({ daten: leseUmzug(nutzlast), fehler: "" });
    win.__notizbuchAndroidImport = empfang;
    try { bruecke.requestImport(); } catch (e) { /* App-Seite ohne Umzug weiter benutzbar */ }
    return () => {
      if (win.__notizbuchAndroidImport === empfang) delete win.__notizbuchAndroidImport;
    };
  }, [win]);

  // Modal: Fokus hineinholen und halten. Escape in der Capture-Phase
  // abfangen, damit darunterliegende Menüs/Dialoge nicht mit schließen.
  useEffect(() => {
    if (!offen) return undefined;
    const vorher = document.activeElement;
    const knoepfe = () => [...dialogRef.current.querySelectorAll("button")];
    knoepfe()[0].focus(); // "Abbrechen": ein verirrtes Enter übernimmt nichts
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setEingang(null);
      } else if (e.key === "Tab") {
        const alle = knoepfe();
        const i = alle.indexOf(document.activeElement);
        const ziel = e.shiftKey ? (i <= 0 ? alle.length - 1 : i - 1) : (i + 1) % alle.length;
        e.preventDefault();
        alle[ziel].focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (vorher && vorher.isConnected && vorher.focus) vorher.focus();
    };
  }, [offen]);

  const senden = () => {
    stoppeWarten.current();
    // Link erst jetzt bauen und nie rendern: er enthält die Zugangsdaten.
    const link = baueUmzugsLink(loadSettings());
    if (!link) {
      setHinweis(NICHT_UEBERTRAGBAR);
      return;
    }
    setHinweis("");
    const doc = win.document;
    let verdeckt = false;
    const onSicht = () => { if (doc.visibilityState === "hidden") verdeckt = true; };
    doc.addEventListener("visibilitychange", onSicht);
    const timer = setTimeout(() => {
      doc.removeEventListener("visibilitychange", onSicht);
      if (!verdeckt && doc.visibilityState !== "hidden") setHinweis(KEINE_APP);
    }, WARTEZEIT_MS);
    stoppeWarten.current = () => {
      clearTimeout(timer);
      doc.removeEventListener("visibilitychange", onSicht);
    };
    try { win.location.href = link; } catch (e) { /* der Hinweis folgt; den Fehler nie ausgeben */ }
  };

  const uebernehmen = () => {
    try {
      saveSettings(eingang.daten);
    } catch (e) {
      setEingang({ ...eingang, fehler: NICHT_GESPEICHERT });
      return;
    }
    win.location.reload();
  };

  const daten = eingang && eingang.daten;
  const alt = daten ? loadSettings() : null;
  // GitHub-Namen unterscheiden keine Groß-/Kleinschreibung.
  const ersetzt = !!alt &&
    (alt.owner + "/" + alt.repo).toLowerCase() !== (daten.owner + "/" + daten.repo).toLowerCase();

  return (
    <>
      {!ausgeblendet && istAlteApp(win) && (
        <div role="region" aria-label="Neue App" data-umzug-hinweis
          className="shrink-0 w-full px-3 py-2 text-xs bg-indigo-50 border-b border-indigo-200 text-indigo-900">
          <div className="flex items-start gap-2">
            <span className="flex-1">Es gibt eine neue App mit Spracheingabe.</span>
            <button type="button" aria-label="Hinweis ausblenden" title="Hinweis ausblenden"
              className="shrink-0 p-2 rounded hover:bg-black/5"
              onClick={() => { stoppeWarten.current(); setAusgeblendet(true); }}>
              <X size={14} />
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <a href={APK_URL} data-umzug-apk className={KNOPF}>1. Herunterladen</a>
            {verbunden && (
              <button type="button" data-umzug-senden className={KNOPF_HAUPT} onClick={senden}>
                2. In neue App übernehmen
              </button>
            )}
          </div>
          <p role="status" className={hinweis ? "mt-1.5 text-amber-800" : ""}>{hinweis}</p>
        </div>
      )}

      {offen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/50" />
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="umzug-titel"
            aria-describedby="umzug-text" data-umzug-dialog
            className="relative w-full max-w-sm max-h-full overflow-y-auto rounded-2xl bg-white p-4 text-sm text-slate-800 shadow-xl">
            <h2 id="umzug-titel" className="font-semibold">
              {daten ? "Verbindung aus der alten App übernehmen?" : "Umzug aus der alten App"}
            </h2>
            <div id="umzug-text" className="mt-2">
              {daten ? (
                <>
                  <p className="font-mono break-all">{daten.owner}/{daten.repo}</p>
                  {ersetzt && (
                    <p className="mt-2 text-amber-800 break-words">
                      Die bestehende Verbindung zu {alt.owner}/{alt.repo} wird ersetzt.
                    </p>
                  )}
                </>
              ) : (
                <p>{UNLESBAR}</p>
              )}
            </div>
            {eingang.fehler && <p role="alert" className="mt-2 text-rose-700">{eingang.fehler}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" className={KNOPF} onClick={() => setEingang(null)}>
                {daten ? "Abbrechen" : "Schließen"}
              </button>
              {daten && (
                <button type="button" data-umzug-annehmen className={KNOPF_HAUPT} onClick={uebernehmen}>
                  Übernehmen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
