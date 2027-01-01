// @vitest-environment jsdom
//
// Umzug aus der alten in die neue Android-App (DECISIONS #143): Link und
// Prüfung (lib/appUmzug.js), Hinweis und Dialog (components/AppUmzug.jsx)
// und die Einbindung in App.jsx. Alle Zugangsdaten sind erfundene Marken.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { APK_URL, baueUmzugsLink, istAlteApp, leseUmzug } from "../src/lib/appUmzug.js";
import AppUmzug from "../src/components/AppUmzug.jsx";
import App from "../src/App.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAT = "TEST-PAT-123";
const API_KEY = "TEST-KEY-123";
const LP_PAT = "TEST-LP-123";
const PROVIDER = {
  id: "lp-1", type: "azure-devops", name: "Büro-DevOps 🚀", prefix: "https://dev.azure.com/qa/",
  icon: "", pat: LP_PAT, email: "qa@example.org",
};
const SETTINGS = { owner: "qa-umzug", repo: "qa-umzug-data", pat: PAT, apiKey: API_KEY, linkProviders: [PROVIDER] };

const UA_APP = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36";
const UA_CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
const UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const UA_FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const UA_FIREFOX_ANDROID = "Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0";

const alteBruecke = () => ({
  getInfo: () => "{}", speechStart() {}, speechStop() {}, speechAbort() {},
});

const b64 = (bytesOderText) => Buffer.from(bytesOderText).toString("base64url");
const nutzlastVon = (objekt) => b64(JSON.stringify(objekt));
const ausLink = (link) => link.slice(link.indexOf("#") + 1);

let container, root, konsole;

beforeEach(() => {
  localStorage.clear();
  konsole = ["log", "info", "warn", "error", "debug", "trace"].map((m) => vi.spyOn(console, m));
});

afterEach(() => {
  // Gilt für JEDEN Fall: Zugangsdaten nie in der console.
  const ausgaben = konsole.flatMap((s) => s.mock.calls).map((c) => c.map(String).join(" ")).join("\n");
  if (root) { act(() => root.unmount()); root = null; }
  if (container) { container.remove(); container = null; }
  // Reihenfolge: Spione auf den falschen Timern zuerst zurücknehmen, sonst
  // stellt restoreAllMocks die falschen Timer wieder her.
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.NotizbuchAndroid;
  delete window.__notizbuchAndroidImport;
  for (const geheim of [PAT, API_KEY, LP_PAT, nutzlastVon({ v: 1, settings: SETTINGS })]) {
    expect(ausgaben).not.toContain(geheim);
  }
});

function mount(element) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(element));
}

const q = (selektor) => container.querySelector(selektor);
const knopf = (text) => [...container.querySelectorAll("button")].find((b) => b.textContent === text);
const klick = (el) => act(() => el.click());
const taste = (key, extra = {}) =>
  act(() => { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra })); });

// Fenster-Attrappe: jsdom erlaubt weder, location zu ersetzen, noch eine
// Navigation zu beobachten.
function fakeWin({ ua = UA_APP, bruecke } = {}) {
  const doc = new EventTarget();
  doc.visibilityState = "visible";
  const win = {
    navigator: { userAgent: ua },
    document: doc,
    location: { href: "https://tschachim.github.io/notizbuch-app/", reload: vi.fn() },
  };
  if (bruecke) win.NotizbuchAndroid = bruecke;
  return win;
}

// Neue App: requestImport liefert wie Java über die angemeldete Funktion.
function neueApp(nutzlast) {
  const win = fakeWin();
  const requestImport = vi.fn(() => {
    if (nutzlast !== undefined) win.__notizbuchAndroidImport(nutzlast);
  });
  win.NotizbuchAndroid = { ...alteBruecke(), requestImport };
  return { win, requestImport };
}

describe("baueUmzugsLink / leseUmzug", () => {
  it("Hin- und Rückweg erhält genau die gespeicherten Felder, auch Umlaute, Emoji und Provider-Zugangsdaten", () => {
    const link = baueUmzugsLink(SETTINGS);
    expect(link).toMatch(/^notizbuch-umzug:\/\/v1#[A-Za-z0-9_-]+$/);
    expect(leseUmzug(ausLink(link))).toEqual(SETTINGS);
    expect(JSON.parse(Buffer.from(ausLink(link), "base64url").toString("utf8")))
      .toEqual({ v: 1, settings: SETTINGS });
  });

  it("nimmt beim Senden keine fremden Felder mit", () => {
    const link = baueUmzugsLink({ ...SETTINGS, extra: "x", linkProviders: [{ ...PROVIDER, geheim: "y" }] });
    expect(leseUmzug(ausLink(link))).toEqual(SETTINGS);
    expect(Buffer.from(ausLink(link), "base64url").toString("utf8")).not.toMatch(/extra|geheim/);
  });

  it("liefert ohne vollständige Verbindung keinen Link", () => {
    expect(baueUmzugsLink(null)).toBeNull();
    for (const feld of ["owner", "repo", "pat", "apiKey"]) {
      expect(baueUmzugsLink({ ...SETTINGS, [feld]: "" }), feld).toBeNull();
      expect(baueUmzugsLink({ ...SETTINGS, [feld]: undefined }), feld).toBeNull();
    }
  });

  it("hält die Höchstlänge von 50000 Zeichen ein", () => {
    const viele = (n) => Array.from({ length: n }, (_, i) => ({ ...PROVIDER, id: "lp-" + i, pat: "p".repeat(200) }));
    const gross = baueUmzugsLink({ ...SETTINGS, linkProviders: viele(80) });
    expect(ausLink(gross).length).toBeGreaterThan(30000);
    expect(leseUmzug(ausLink(gross)).linkProviders).toHaveLength(80);
    expect(baueUmzugsLink({ ...SETTINGS, linkProviders: viele(200) })).toBeNull();
    // Auch gültiges JSON (mit Leerraum aufgefüllt) wird oberhalb abgelehnt.
    expect(leseUmzug(b64(JSON.stringify({ v: 1, settings: SETTINGS }) + " ".repeat(40000)))).toBeNull();
  });

  it("verwirft kaputte Nutzlasten", () => {
    const gut = nutzlastVon({ v: 1, settings: SETTINGS });
    for (const kaputt of [
      undefined, null, 5, "", "a", "ab=c", "ab+/", gut + "=", gut.slice(0, -7),
      b64("kein json"), b64("null"), b64("[]"),
      // Ungültiges UTF-8 in einem sonst gültigen JSON.
      b64(Buffer.concat([
        Buffer.from('{"v":1,"settings":{"owner":"a","repo":"b","pat":"'), Buffer.from([0xff]),
        Buffer.from('","apiKey":"k"}}'),
      ])),
    ]) {
      expect(leseUmzug(kaputt), String(kaputt).slice(0, 40)).toBeNull();
    }
  });

  it("verlangt Version 1 und ein settings-Objekt", () => {
    for (const daten of [{ v: 2, settings: SETTINGS }, { v: "1", settings: SETTINGS }, { settings: SETTINGS }, { v: 1 }, { v: 1, settings: "x" }]) {
      expect(leseUmzug(nutzlastVon(daten)), JSON.stringify(daten).slice(0, 30)).toBeNull();
    }
  });

  it("lehnt unzulässige Owner-, Repo- und Zugangsdaten-Werte ab", () => {
    const schlecht = {
      owner: ['<img src=x onerror=alert(1)>', "a/b", "x".repeat(101), 5, ["a"]],
      repo: ["../x y", "<b>", {}],
      pat: ["mit leer", "zeile\n", "nul\u0000", "nbsp\u00a0x", "x".repeat(1001), 7, ["x"]],
      apiKey: [" vorne", "del\u007f", null],
    };
    for (const [feld, werte] of Object.entries(schlecht)) {
      for (const wert of werte) {
        expect(leseUmzug(nutzlastVon({ v: 1, settings: { ...SETTINGS, [feld]: wert } })), feld).toBeNull();
      }
    }
  });

  it("kopiert keine Fremdfelder und lässt __proto__ wirkungslos", () => {
    const text = '{"v":1,"__proto__":{"a":1},"settings":{"owner":"a","repo":"b","pat":"p","apiKey":"k",' +
      '"__proto__":{"polluted":true},"constructor":"x","extra":1,"linkProviders":[' +
      '{"id":"1","type":"custom","name":"n","prefix":"https://a.example/","__proto__":{"polluted":true},"extra":2},' +
      '{"id":"2","type":"custom","name":"ohne Host","prefix":"https://"}]}}';
    const s = leseUmzug(b64(text));
    expect(Object.keys(s)).toEqual(["owner", "repo", "pat", "apiKey", "linkProviders"]);
    expect(Object.getPrototypeOf(s)).toBe(Object.prototype);
    expect(s.polluted).toBeUndefined();
    expect({}.polluted).toBeUndefined();
    expect(s.linkProviders).toEqual([
      { id: "1", type: "custom", name: "n", prefix: "https://a.example/", icon: "", pat: "", email: "" },
    ]);
    expect(leseUmzug(nutzlastVon({ v: 1, settings: { ...SETTINGS, linkProviders: "x" } })).linkProviders).toEqual([]);
  });
});

describe("istAlteApp", () => {
  it("erkennt nur die Android-WebView ohne Brücke", () => {
    expect(istAlteApp(fakeWin())).toBe(true);
    expect(istAlteApp(fakeWin({ bruecke: alteBruecke() }))).toBe(false);
    expect(istAlteApp(neueApp().win)).toBe(false);
    for (const ua of [UA_CHROME_ANDROID, UA_DESKTOP, UA_FIREFOX, UA_FIREFOX_ANDROID]) {
      expect(istAlteApp(fakeWin({ ua })), ua).toBe(false);
    }
    expect(istAlteApp(null)).toBe(false);
  });
});

describe("AppUmzug außerhalb der Apps", () => {
  it("rendert in Chrome, Desktop, Firefox und in einer App ohne requestImport nichts", () => {
    const wins = [UA_CHROME_ANDROID, UA_DESKTOP, UA_FIREFOX, UA_FIREFOX_ANDROID].map((ua) => fakeWin({ ua }));
    wins.push(fakeWin({ bruecke: alteBruecke() }));
    for (const win of wins) {
      mount(<AppUmzug verbunden win={win} />);
      expect(container.innerHTML).toBe("");
      expect(win.__notizbuchAndroidImport).toBeUndefined();
      act(() => root.unmount());
      root = null;
      container.remove();
    }
  });
});

describe("AppUmzug in der alten App", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem("notizbuch:settings", JSON.stringify(SETTINGS));
  });

  const warte = (ms) => act(() => { vi.advanceTimersByTime(ms); });
  const HINWEIS = "Es hat sich keine neue App geöffnet. Bitte zuerst Schritt 1: herunterladen und installieren.";

  it("zeigt Download immer, das Übernehmen nur bei Verbindung, und lässt sich ausblenden", () => {
    mount(<AppUmzug verbunden={false} win={fakeWin()} />);
    expect(container.textContent).toContain("Es gibt eine neue App mit Spracheingabe.");
    expect(q("[data-umzug-apk]").getAttribute("href")).toBe(APK_URL);
    expect(q("[data-umzug-apk]").textContent).toBe("1. Herunterladen");
    expect(q("[data-umzug-senden]")).toBeNull();
    act(() => root.render(<AppUmzug verbunden win={fakeWin()} />));
    expect(q("[data-umzug-senden]").textContent).toBe("2. In neue App übernehmen");
    klick(q('[aria-label="Hinweis ausblenden"]'));
    expect(container.innerHTML).toBe("");
  });

  it("baut den Link erst beim Antippen; Zugangsdaten stehen nie im HTML", () => {
    const win = fakeWin();
    mount(<AppUmzug verbunden win={win} />);
    const vorher = win.location.href;
    const ohneGeheimnis = () => {
      expect(container.innerHTML).not.toContain("notizbuch-umzug:");
      for (const geheim of [PAT, API_KEY, LP_PAT]) expect(container.innerHTML).not.toContain(geheim);
    };
    ohneGeheimnis();
    expect(win.location.href).toBe(vorher);
    klick(q("[data-umzug-senden]"));
    expect(leseUmzug(ausLink(win.location.href))).toEqual(SETTINGS);
    ohneGeheimnis();
    warte(2500);
    ohneGeheimnis();
  });

  it("meldet erst nach 2,5 s, dass sich keine App geöffnet hat", () => {
    mount(<AppUmzug verbunden win={fakeWin()} />);
    klick(q("[data-umzug-senden]"));
    warte(2499);
    expect(container.textContent).not.toContain(HINWEIS);
    warte(1);
    expect(q('[role="status"]').textContent).toBe(HINWEIS);
  });

  it("schweigt, wenn die Seite in der Zeit verdeckt war, auch nach der Rückkehr", () => {
    const win = fakeWin();
    mount(<AppUmzug verbunden win={win} />);
    klick(q("[data-umzug-senden]"));
    warte(500);
    win.document.visibilityState = "hidden";
    act(() => { win.document.dispatchEvent(new Event("visibilitychange")); });
    win.document.visibilityState = "visible";
    act(() => { win.document.dispatchEvent(new Event("visibilitychange")); });
    warte(5000);
    expect(container.textContent).not.toContain(HINWEIS);
  });

  it("räumt Timer und Listener beim Aushängen auf", () => {
    const win = fakeWin();
    const ab = vi.spyOn(win.document, "removeEventListener");
    mount(<AppUmzug verbunden win={win} />);
    klick(q("[data-umzug-senden]"));
    // Andere Timer (React-Scheduler) bleiben außen vor: geprüft wird der eigene.
    const loeschen = vi.spyOn(globalThis, "clearTimeout");
    const setzen = vi.spyOn(globalThis, "setTimeout");
    klick(q("[data-umzug-senden]"));
    const eigener = setzen.mock.results[setzen.mock.calls.findIndex((c) => c[1] === 2500)].value;
    act(() => root.unmount());
    root = null;
    expect(loeschen).toHaveBeenCalledWith(eigener);
    expect(ab).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("sagt Bescheid, wenn sich die Verbindung nicht übertragen lässt", () => {
    localStorage.setItem("notizbuch:settings", JSON.stringify({ ...SETTINGS, pat: "mit leer" }));
    const win = fakeWin();
    const vorher = win.location.href;
    mount(<AppUmzug verbunden win={win} />);
    klick(q("[data-umzug-senden]"));
    expect(container.textContent).toContain("Die Verbindung lässt sich nicht übertragen.");
    expect(win.location.href).toBe(vorher);
  });
});

describe("AppUmzug in der neuen App", () => {
  const NUTZLAST = nutzlastVon({ v: 1, settings: SETTINGS });
  const gespeichert = () => JSON.parse(localStorage.getItem("notizbuch:settings"));

  it("meldet die Empfangsfunktion an, fragt dann einmal an und meldet sie beim Aushängen ab", () => {
    const { win, requestImport } = neueApp();
    requestImport.mockImplementation(() => {
      expect(typeof win.__notizbuchAndroidImport).toBe("function");
    });
    mount(<AppUmzug verbunden={false} win={win} />);
    expect(requestImport).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe("");
    // Nachträglich von Java geliefert (App lief schon).
    act(() => win.__notizbuchAndroidImport(NUTZLAST));
    expect(q("[data-umzug-dialog]")).not.toBeNull();
    act(() => root.unmount());
    root = null;
    expect(win.__notizbuchAndroidImport).toBeUndefined();
  });

  it("übernimmt erst nach Bestätigung, speichert genau die Felder und lädt neu", () => {
    const { win } = neueApp(NUTZLAST);
    mount(<AppUmzug verbunden={false} win={win} />);
    const dialog = q("[data-umzug-dialog]");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.textContent).toContain("Verbindung aus der alten App übernehmen?");
    expect(dialog.textContent).toContain("qa-umzug/qa-umzug-data");
    expect(dialog.textContent).not.toContain("wird ersetzt");
    for (const geheim of [PAT, API_KEY, LP_PAT, NUTZLAST]) expect(container.innerHTML).not.toContain(geheim);
    expect(localStorage.getItem("notizbuch:settings")).toBeNull();
    klick(q("[data-umzug-annehmen]"));
    expect(gespeichert()).toEqual(SETTINGS);
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it("Abbrechen lässt die bestehende Verbindung unverändert", () => {
    const alt = { ...SETTINGS, repo: "anderes-repo" };
    localStorage.setItem("notizbuch:settings", JSON.stringify(alt));
    const { win } = neueApp(NUTZLAST);
    mount(<AppUmzug verbunden win={win} />);
    expect(q("[data-umzug-dialog]").textContent)
      .toContain("Die bestehende Verbindung zu qa-umzug/anderes-repo wird ersetzt.");
    klick(knopf("Abbrechen"));
    expect(q("[data-umzug-dialog]")).toBeNull();
    expect(gespeichert()).toEqual(alt);
    expect(win.location.reload).not.toHaveBeenCalled();
  });

  it("nennt dasselbe Repo in anderer Schreibweise nicht als Ersetzung", () => {
    localStorage.setItem("notizbuch:settings", JSON.stringify({ ...SETTINGS, owner: "QA-Umzug" }));
    mount(<AppUmzug verbunden win={neueApp(NUTZLAST).win} />);
    expect(q("[data-umzug-dialog]").textContent).not.toContain("wird ersetzt");
  });

  it("bleibt bei werfendem localStorage offen, meldet das und lädt nicht neu", () => {
    const { win } = neueApp(NUTZLAST);
    mount(<AppUmzug verbunden={false} win={win} />);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("voll");
    });
    klick(q("[data-umzug-annehmen]"));
    expect(q('[role="alert"]').textContent).toBe("Speichern fehlgeschlagen. Bitte noch einmal versuchen.");
    expect(win.location.reload).not.toHaveBeenCalled();
    // Die Nutzlast ist noch da: ein zweiter Versuch gelingt.
    setItem.mockRestore();
    klick(q("[data-umzug-annehmen]"));
    expect(gespeichert()).toEqual(SETTINGS);
  });

  it("zeigt bei unlesbaren Daten nur die Meldung, auch bei HTML im owner", () => {
    const { win } = neueApp(nutzlastVon({ v: 1, settings: { ...SETTINGS, owner: "<img src=x>" } }));
    mount(<AppUmzug verbunden={false} win={win} />);
    expect(q("[data-umzug-dialog]").textContent).toContain(
      "Die Daten aus der alten App waren nicht lesbar. Bitte dort noch einmal auf „In neue App übernehmen“ tippen.");
    expect(q("img")).toBeNull();
    expect(q("[data-umzug-annehmen]")).toBeNull();
    klick(knopf("Schließen"));
    expect(container.innerHTML).toBe("");
  });

  it("hält den Fokus im Dialog; Escape erreicht darunterliegende Handler nicht", () => {
    const darunter = vi.fn();
    window.addEventListener("keydown", darunter);
    const feld = document.body.appendChild(document.createElement("input"));
    feld.focus();
    try {
      mount(<AppUmzug verbunden={false} win={neueApp(NUTZLAST).win} />);
      expect(document.activeElement).toBe(knopf("Abbrechen"));
      taste("Tab");
      expect(document.activeElement).toBe(knopf("Übernehmen"));
      taste("Tab");
      expect(document.activeElement).toBe(knopf("Abbrechen"));
      taste("Tab", { shiftKey: true });
      expect(document.activeElement).toBe(knopf("Übernehmen"));
      darunter.mockClear();
      taste("Escape");
      expect(q("[data-umzug-dialog]")).toBeNull();
      expect(darunter).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(feld);
    } finally {
      window.removeEventListener("keydown", darunter);
      feld.remove();
    }
  });
});

describe("Einbindung in App.jsx", () => {
  it("der Dialog erscheint schon im Ladebildschirm und überlebt den Wechsel zur App", async () => {
    Element.prototype.scrollIntoView = () => {};
    localStorage.setItem("notizbuch:settings", JSON.stringify({ ...SETTINGS, repo: "bisher" }));
    // Das Verbinden hängt, bis der Test es scheitern lässt.
    let scheitern;
    const haengt = new Promise((_, reject) => { scheitern = reject; });
    vi.stubGlobal("fetch", vi.fn(() => haengt));
    const requestImport = vi.fn(() => {
      window.__notizbuchAndroidImport(nutzlastVon({ v: 1, settings: SETTINGS }));
    });
    window.NotizbuchAndroid = { ...alteBruecke(), requestImport };
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => { root.render(<App />); });
    expect(container.textContent).toContain("Wissensbasis wird geladen");
    const dialog = q("[data-umzug-dialog]");
    expect(dialog).not.toBeNull();
    await act(async () => {
      scheitern(new Error("offline"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.textContent).not.toContain("Wissensbasis wird geladen");
    expect(q("header")).not.toBeNull();
    expect(q("[data-umzug-dialog]")).toBe(dialog);
    expect(requestImport).toHaveBeenCalledTimes(1);
  });
});
