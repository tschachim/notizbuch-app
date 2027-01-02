// @vitest-environment jsdom
//
// v7.63 (DECISIONS #145): die Chat-Eingabezeile als EIN Rahmen. Mountet die
// ECHTE App (lib/github.js und der API-Aufruf gemockt) und bedient sie wie ein
// Nutzer: „+“-Menü, Datei-Dialog, Archiv-Leiste, Diktat (Fake-Erkennung wie in
// TESTFAELLE C36), Senden/Enter. jsdom rechnet kein Layout - Maße und
// Mitwachsen sind Sache der E2E-Fälle C8/C8c/C35; hier ist nur festgehalten,
// dass der unsichtbare Zwilling (er gibt die Feldhöhe vor) dem Feldwert folgt.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
import { createRoot } from "react-dom/client";

const fake = vi.hoisted(() => ({ files: new Map(), callClaude: null }));

vi.mock("../src/lib/github.js", async (importOriginal) => {
  const orig = await importOriginal();
  return {
    ...orig,
    ghCheckRepo: async () => true,
    ghGetFile: async (cfg, path) => (fake.files.has(path) ? { text: fake.files.get(path), sha: "s" } : null),
    ghGetBlob: async () => null,
    ghListDir: async () => [],
    ghPutFile: async (cfg, path, b64) => {
      fake.files.set(path, orig.b64ToUtf8(b64));
      return { sha: "s", commitSha: "c" };
    },
    ghDeleteFile: async () => true,
    ghListCommits: async () => [],
    ghCommitMeta: async () => ({ count: 1, lastTs: 0 }),
  };
});

// Die Antwort bleibt absichtlich aus: geprüft wird nur, OB und WOMIT gesendet
// wird, nicht der weitere Turn.
vi.mock("../src/lib/anthropic.js", async (importOriginal) => ({
  ...(await importOriginal()),
  callClaude: (...args) => fake.callClaude(...args),
}));

import App from "../src/App.jsx";

const ARCHIVE_TITLE = "Chat archivieren: als Markdown im Daten-Repo ablegen und leeren";
let container = null;
let root = null;
let recs = [];

class FakeRecognition {
  constructor() { this.calls = []; recs.push(this); }
  start() { this.calls.push("start"); }
  stop() { this.calls.push("stop"); }
  abort() { this.calls.push("abort"); }
}

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
};

async function mountApp(chat = []) {
  fake.files.set("wissensbasis.md", "# Wissensbasis\n\n## Inbox\n\nText\n");
  fake.files.set("data/state.json", JSON.stringify({
    v: 2, active: "wissensbasis", chat, model: "x", collapsed: {}, order: ["wissensbasis"],
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<App />); });
  await settle();
  await settle();
}

const $ = (sel) => container.querySelector(sel);
const plus = () => $('button[title="Anhängen und mehr"]');
const menu = () => $('[role="menu"]');
const attachItem = () => $('button[title="Bild oder Datei anhängen"]');
const archiveItem = () => $(`button[title="${ARCHIVE_TITLE}"]`);
const field = () => $('textarea[placeholder^="Notiz eintippen"]');
const mirror = () => $("[data-composer-mirror]");
const sendBtn = () => $('button[title="Senden"]');
const micBtn = () => $("button[data-dictation]");

const click = async (el) => {
  await act(async () => { el.click(); });
  await settle();
};
const type = async (text) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  await act(async () => {
    setter.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = async (el, key, extra = {}) => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  });
  await settle();
};
const fire = async (name, ev = {}) => {
  await act(async () => { recs[recs.length - 1]["on" + name](ev); });
  await settle();
};
const result = (text, isFinal) => ({
  resultIndex: 0,
  results: [Object.assign([{ transcript: text, confidence: 0 }], { isFinal })],
});

beforeEach(() => {
  vi.useFakeTimers();
  fake.files = new Map();
  fake.callClaude = vi.fn(() => new Promise(() => {}));
  recs = [];
  window.SpeechRecognition = FakeRecognition;
  localStorage.clear();
  localStorage.setItem("notizbuch:settings", JSON.stringify({ owner: "o", repo: "notizbuch-data-qa", pat: "p", apiKey: "k" }));
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  if (root) { act(() => root.unmount()); root = null; }
  if (container) { container.remove(); container = null; }
  delete window.SpeechRecognition;
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("„+“-Menü der Eingabezeile", () => {
  it("öffnet mit zwei Einträgen und schließt über „+“, Escape (Fokus zurück) und Klick außerhalb", async () => {
    await mountApp();
    expect(menu()).toBeNull();
    expect(plus().getAttribute("aria-haspopup")).toBe("menu");
    expect(plus().getAttribute("aria-expanded")).toBe("false");

    await click(plus());
    expect(plus().getAttribute("aria-expanded")).toBe("true");
    expect([...menu().querySelectorAll('[role="menuitem"]')]).toEqual([attachItem(), archiveItem()]);
    await click(plus());
    expect(menu()).toBeNull();

    await click(plus());
    field().focus();
    await press(field(), "Escape");
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await click(plus());
    // Innerhalb des Menüs bleibt es offen ...
    await act(async () => { menu().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(menu()).toBeTruthy();
    // ... außerhalb schließt es, ohne den Fokus zu holen.
    field().focus();
    await act(async () => { field().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it("„Bild oder Datei anhängen“ öffnet den Datei-Dialog direkt im Klick und schließt das Menü", async () => {
    await mountApp();
    const input = $('[data-composer] input[type="file"]');
    const dialog = vi.spyOn(input, "click");
    await click(plus());
    let openedInClick = 0;
    await act(async () => {
      attachItem().click();
      openedInClick = dialog.mock.calls.length; // noch im selben Task (Nutzergeste)
    });
    expect(openedInClick).toBe(1);
    expect(menu()).toBeNull();
  });

  it("„Chat archivieren“ zeigt die Bestätigungsleiste und schließt das Menü", async () => {
    await mountApp([
      { role: "user", ts: 1000, text: "Alte Frage" },
      { role: "assistant", ts: 1001, text: "Alte Antwort" },
    ]);
    await click(plus());
    expect(archiveItem().disabled).toBe(false);
    await click(archiveItem());
    expect(menu()).toBeNull();
    expect(container.textContent).toContain("Gesamten Chat als Markdown im Daten-Repo (chats/) ablegen");
  });

  it("ohne Nachrichten ist „Chat archivieren“ deaktiviert", async () => {
    await mountApp();
    await click(plus());
    expect(archiveItem().disabled).toBe(true);
    await click(archiveItem());
    expect(container.textContent).not.toContain("Gesamten Chat als Markdown");
  });
});

describe("Feld und Rahmen", () => {
  it("der Zwilling folgt dem Feldwert: getippt, mehrzeilig und nach dem Senden geleert", async () => {
    await mountApp();
    expect(mirror().textContent).toBe(" ");
    await type("eins\nzwei\n");
    expect(mirror().textContent).toBe("eins\nzwei\n ");
    await click(sendBtn());
    expect(field().value).toBe("");
    expect(mirror().textContent).toBe(" ");
    expect(fake.callClaude).toHaveBeenCalledTimes(1);
  });

  it("Umschalt+Enter sendet nicht, Enter sendet", async () => {
    await mountApp();
    await type("QA Enter");
    await press(field(), "Enter", { shiftKey: true });
    expect(fake.callClaude).not.toHaveBeenCalled();
    await press(field(), "Enter");
    expect(fake.callClaude).toHaveBeenCalledTimes(1);
    expect(fake.callClaude.mock.calls[0][1]).toBe("QA Enter");
  });

  it("ein Tipp auf die freie Fläche des Rahmens führt ins Feld, ein Tipp auf „+“ nicht", async () => {
    await mountApp();
    await click(plus());
    expect(document.activeElement).not.toBe(field());
    await click(menu()); // freie Fläche des Menüs zählt nicht zum Rahmen
    expect(document.activeElement).not.toBe(field());
    await click($("[data-composer]"));
    expect(document.activeElement).toBe(field());
  });
});

describe("Diktat in der Eingabezeile", () => {
  it("Senden ist in starting/listening/stopping gesperrt und danach frei; die Reihe bleibt gleich", async () => {
    await mountApp();
    // Dieselben Knopf-Elemente in derselben Reihenfolge = nichts kommt dazu,
    // fällt weg oder tauscht den Platz (die Titel wechseln mit dem Zustand).
    const row = () => [...$("[data-composer]").querySelectorAll("button")];
    const idleRow = row();
    expect(idleRow).toEqual([plus(), micBtn(), sendBtn()]);
    const sameRow = () => {
      expect(row()).toHaveLength(idleRow.length);
      row().forEach((b, i) => expect(b).toBe(idleRow[i]));
    };
    await type("QA vorher");
    expect(sendBtn().disabled).toBe(false);

    await click(micBtn());
    expect(micBtn().getAttribute("data-dictation")).toBe("starting");
    expect(sendBtn().disabled).toBe(true);
    expect(field().readOnly).toBe(true);
    sameRow();
    await fire("start");
    await fire("result", result("eins", false));
    expect(micBtn().getAttribute("data-dictation")).toBe("listening");
    expect(mirror().textContent).toBe("QA vorher eins "); // auch programmatischer Text
    expect(sendBtn().disabled).toBe(true);
    sameRow();
    await click(sendBtn()); // hastiger Tipp: nichts passiert
    expect(recs[0].calls).toEqual(["start"]);

    await act(async () => { vi.advanceTimersByTime(500); }); // Doppel-Tipp-Schutz
    await click(micBtn());
    expect(micBtn().getAttribute("data-dictation")).toBe("stopping");
    expect(sendBtn().disabled).toBe(true);
    sameRow();
    await fire("result", result("Eins", true));
    await fire("end");

    expect(micBtn().getAttribute("data-dictation")).toBe("idle");
    expect(sendBtn().disabled).toBe(false);
    sameRow();
    expect(field().value).toBe("QA vorher Eins");
    expect(fake.callClaude).not.toHaveBeenCalled();
  });

  it("ohne Spracherkennung (Firefox) fehlt das Mikrofon, „+“, Feld und Senden bleiben nutzbar", async () => {
    delete window.SpeechRecognition;
    await mountApp();
    expect(micBtn()).toBeNull();
    expect([...$("[data-composer]").querySelectorAll("button")]).toEqual([plus(), sendBtn()]);
    expect(sendBtn().disabled).toBe(false);
    await type("QA ohne Mikro");
    await click(sendBtn());
    expect(fake.callClaude.mock.calls[0][1]).toBe("QA ohne Mikro");
  });

  it("Enter im Feld während des Diktats sendet aufgeschoben, mit dem Endergebnis", async () => {
    await mountApp();
    await click(micBtn());
    await fire("start");
    await fire("result", result("test", false));
    await press(field(), "Enter");
    expect(recs[0].calls).toContain("stop");
    expect(fake.callClaude).not.toHaveBeenCalled();
    await fire("result", result("test fertig", true));
    await fire("end");
    expect(fake.callClaude).toHaveBeenCalledTimes(1);
    expect(fake.callClaude.mock.calls[0][1]).toBe("test fertig");
    expect(field().value).toBe("");
    expect(sendBtn().disabled).toBe(false);
  });
});
