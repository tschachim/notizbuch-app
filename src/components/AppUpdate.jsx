import { useState } from "react";
import { X } from "lucide-react";
import { readBridgeInfo } from "../lib/androidSpeech.js";

export const APK_URL = "https://github.com/tschachim/notizbuch-app/releases/download/android-apk/notizbuch.apk";

// Neueste APK-Fassung: beim nächsten APK zusammen mit versionCode in
// android/app/build.gradle erhöhen (tests/appUpdate.test.jsx vergleicht).
export const APK_VERSION_CODE = 3;

// Hinweis NUR in einer Android-App mit älterer Fassung (DECISIONS #146).
export default function AppUpdate({ win = typeof window !== "undefined" ? window : null }) {
  // getInfo() ist ein synchroner Java-Aufruf: einmal beim Einhängen lesen.
  const [info] = useState(() => readBridgeInfo(win));
  const [ausgeblendet, setAusgeblendet] = useState(false);

  const fassung = info && info.appVersionCode;
  if (ausgeblendet || !Number.isInteger(fassung) || fassung >= APK_VERSION_CODE) return null;

  return (
    <div role="region" aria-label="App-Update" data-app-update-hinweis
      className="shrink-0 w-full px-3 py-2 text-xs bg-indigo-50 border-b border-indigo-200 text-indigo-900">
      <div className="flex items-start gap-2">
        <span className="flex-1">Für die App gibt es ein Update.</span>
        <button type="button" aria-label="Hinweis ausblenden" title="Hinweis ausblenden"
          className="shrink-0 p-2 rounded hover:bg-black/5"
          onClick={() => setAusgeblendet(true)}>
          <X size={14} />
        </button>
      </div>
      {/* Bewusst ein schlichter Link: Die WebView reicht ihn an den
          System-Browser weiter, der die Datei lädt. */}
      <a href={APK_URL} data-app-update
        className="mt-1.5 inline-flex items-center min-h-10 rounded-lg border border-indigo-700 bg-indigo-700 px-3 py-2 text-white hover:bg-indigo-800">
        Jetzt aktualisieren
      </a>
      <p className="mt-1.5">
        Danach die heruntergeladene Datei öffnen und „Aktualisieren“ antippen. Deine Verbindung bleibt erhalten.
      </p>
    </div>
  );
}
