// @vitest-environment jsdom
//
// Update-Hinweis für eine veraltete Android-App (DECISIONS #146).
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import AppUpdate, { APK_URL, APK_VERSION_CODE } from "../src/components/AppUpdate.jsx";
import App from "../src/App.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;

afterEach(() => {
  if (root) { act(() => root.unmount()); root = null; }
  if (container) { container.remove(); container = null; }
  localStorage.clear();
  vi.unstubAllGlobals();
  delete window.NotizbuchAndroid;
});

function mount(element) {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(() => root.render(element));
}

const q = (selektor) => container.querySelector(selektor);

const bruecke = (antwort) => ({
  getInfo: vi.fn(() => antwort), speechStart() {}, speechStop() {}, speechAbort() {},
});
const info = (felder) => JSON.stringify({ bridge: 1, sdk: 34, ...felder });

describe("AppUpdate", () => {
  it("zeigt bei älterer Fassung Text, Link und Anleitung", () => {
    mount(<AppUpdate win={{ NotizbuchAndroid: bruecke(info({ appVersionCode: 2 })) }} />);
    const link = q("a[data-app-update]");
    expect(link.getAttribute("href")).toBe(APK_URL);
    expect(APK_URL).toBe("https://github.com/tschachim/notizbuch-app/releases/download/android-apk/notizbuch.apk");
    expect(link.textContent).toBe("Jetzt aktualisieren");
    expect(link.hasAttribute("target")).toBe(false);
    expect(link.hasAttribute("download")).toBe(false);
    expect(container.textContent).toContain("Für die App gibt es ein Update.");
    expect(container.textContent).toContain(
      "Danach die heruntergeladene Datei öffnen und „Aktualisieren“ antippen. Deine Verbindung bleibt erhalten.");
  });

  it("zeigt bei gleicher oder neuerer Fassung und unbrauchbaren Werten nichts", () => {
    const antworten = [
      info({ appVersionCode: APK_VERSION_CODE }),
      info({ appVersionCode: APK_VERSION_CODE + 1 }),
      info({}),
      info({ appVersionCode: "2" }),
      info({ appVersionCode: 2.5 }),
      info({ appVersionCode: null }),
      '{"bridge":1,"appVersionCode":NaN}',
      "{kaputt",
    ];
    for (const antwort of antworten) {
      mount(<AppUpdate win={{ NotizbuchAndroid: bruecke(antwort) }} />);
      expect(container.innerHTML, antwort).toBe("");
      act(() => root.unmount());
      root = null;
      container.remove();
    }
  });

  it("zeigt ohne Brücke nichts", () => {
    mount(<AppUpdate win={{}} />);
    expect(container.innerHTML).toBe("");
  });

  it("das X blendet den Hinweis aus", () => {
    mount(<AppUpdate win={{ NotizbuchAndroid: bruecke(info({ appVersionCode: 2 })) }} />);
    act(() => q('[aria-label="Hinweis ausblenden"]').click());
    expect(container.innerHTML).toBe("");
  });

  it("ruft getInfo auch nach erneutem Rendern nur einmal auf", () => {
    const b = bruecke(info({ appVersionCode: 2 }));
    const win = { NotizbuchAndroid: b };
    mount(<AppUpdate win={win} />);
    act(() => root.render(<AppUpdate win={win} />));
    act(() => root.render(<AppUpdate win={win} />));
    expect(b.getInfo).toHaveBeenCalledTimes(1);
  });

  it("APK_VERSION_CODE entspricht dem versionCode der Android-App", () => {
    const gradle = readFileSync(join(__dirname, "../android/app/build.gradle"), "utf8");
    expect(Number(gradle.match(/^\s*versionCode\s+(\d+)/m)[1])).toBe(APK_VERSION_CODE);
  });

  it("steht in der ganzen App über Kopfzeile und Eingabezeile, nicht im Ladebildschirm", async () => {
    Element.prototype.scrollIntoView = () => {};
    localStorage.setItem("notizbuch:settings",
      JSON.stringify({ owner: "qa", repo: "qa-data", pat: "TEST-PAT-123", apiKey: "TEST-KEY-123" }));
    // Das Verbinden hängt, bis der Test es scheitern lässt.
    let scheitern;
    const haengt = new Promise((_, reject) => { scheitern = reject; });
    vi.stubGlobal("fetch", vi.fn(() => haengt));
    window.NotizbuchAndroid = bruecke(info({ appVersionCode: 2 }));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => { root.render(<App />); });
    expect(container.textContent).toContain("Wissensbasis wird geladen");
    expect(q("[data-app-update]")).toBeNull();
    await act(async () => {
      scheitern(new Error("offline"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(q("[data-app-update]")).not.toBeNull();
    expect(q("header")).not.toBeNull();
    expect(q("button[data-dictation]")).not.toBeNull();
    expect(container.firstElementChild.firstElementChild).toBe(q("[data-app-update-hinweis]"));
  });
});
