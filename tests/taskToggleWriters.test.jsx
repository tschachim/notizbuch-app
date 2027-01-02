// @vitest-environment jsdom
//
// v7.65 (DECISIONS #147): Häkchen zusammen mit den anderen Schreibern, mit
// fremden Änderungen, Netzfehlern und Repo-Wechsel. Echte App gegen ein
// Daten-Repo im Speicher (PUT rund 1 s, SHA-Prüfung wie GitHub). Der Editor ist
// durch einen Speichern-Knopf ersetzt (geprüft wird der Schreibweg der App),
// die KI-Antwort ist gestellt.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => ({}));

vi.mock("../src/lib/github.js", async (importOriginal) => {
  const orig = await importOriginal();
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const repo = (cfg) => (cfg.repo === "notizbuch-data-qa" ? fake.files : fake.andere);
  return {
    ...orig,
    ghCheckRepo: async () => true,
    // "ref" liest einen alten Stand. fake.leseVerzug verzögert nur das Lesen der
    // Wurzel-Datei; geliefert wird der Stand beim AUFRUF (wie bei GitHub).
    ghGetFile: async (cfg, path, ref) => {
      const e = ref ? fake.versionen[ref] : repo(cfg).get(path);
      const antwort = e ? { ...e } : null;
      if (!ref && path === "wissensbasis.md" && fake.leseVerzug) await warte(fake.leseVerzug);
      return antwort;
    },
    ghGetBlob: async () => null,
    ghListDir: async (cfg, dir) => [...repo(cfg).keys()]
      .filter((p) => (dir === "" ? !p.includes("/") : p.startsWith(dir + "/")))
      .map((p) => ({ name: p.split("/").pop(), path: p, sha: repo(cfg).get(p).sha })),
    ghPutFile: (cfg, path, b64, msg, sha) => {
      const lauf = fake.kette.then(async () => {
        const doc = path.endsWith(".md");
        if (doc) await warte(500);
        if (doc && fake.netzfehler > 0) { fake.netzfehler--; throw new Error("Failed to fetch"); }
        const cur = repo(cfg).get(path);
        if (cur ? sha !== cur.sha : sha) throw new orig.ShaConflictError();
        const text = orig.b64ToUtf8(b64);
        const neu = "sha" + (++fake.seq);
        if (doc) fake.commits.push({ repo: cfg.repo, path, msg, vorher: cur ? cur.text : "", text });
        repo(cfg).set(path, { text, sha: neu });
        if (doc) await warte(500);
        if (doc && fake.antwortVerloren > 0) { fake.antwortVerloren--; throw new Error("Failed to fetch"); }
        return { sha: neu, commitSha: "c" + neu };
      });
      fake.kette = lauf.catch(() => {});
      return lauf;
    },
    ghDeleteFile: async (cfg, path, msg, sha) => {
      const cur = repo(cfg).get(path);
      if (cur && sha !== cur.sha) throw new orig.ShaConflictError();
      repo(cfg).delete(path);
      return true;
    },
    // der neueste Eintrag ist "aktuell" und hat keinen Wiederherstellen-Knopf
    ghListCommits: async () => [
      { sha: "neu", msg: "Aktueller Stand", ts: 1, parent: null },
      { sha: "alt", msg: "Alter Stand", ts: 0, parent: null },
    ],
    ghCommitMeta: async () => ({ count: 1, lastTs: 0 }),
  };
});

vi.mock("../src/lib/anthropic.js", async (importOriginal) => ({
  ...(await importOriginal()),
  callClaude: async () => fake.antwort,
}));

vi.mock("../src/components/DocEditor.jsx", async (importOriginal) => ({
  ...(await importOriginal()),
  default: ({ initialDoc, onSave }) =>
    createElement("button", { "data-testid": "editor-speichern", onClick: () => onSave(fake.editor(initialDoc)) }, "sp"),
}));

import App from "../src/App.jsx";

const PFAD = "wissensbasis.md";
const DOC = "# Wissensbasis\n\n## Liste\n\n- [ ] Eins\n- [ ] Zwei\n- [ ] Drei\n";
const KONFLIKT = "auf einem anderen Gerät geändert";
let container, root;

const settle = (ms = 0) => act(async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
  if (ms) await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 40; i++) await Promise.resolve();
});
const $ = (sel) => container.querySelector(sel);
const druecke = async (el) => { await act(async () => { el.click(); }); await settle(); };
const kaestchen = () => [...container.querySelectorAll('input[type="checkbox"]')];
const klick = (i) => druecke(kaestchen()[i]);
const angezeigt = () => kaestchen().map((k) => k.checked);
const datei = (pfad = PFAD) => fake.files.get(pfad).text;
const fremd = (text) => fake.files.set(PFAD, { text, sha: "fremd" + (++fake.seq) });
const meldungen = () => fake.commits.map((c) => c.msg);
const tippe = async (el, wert) => {
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, wert);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const chat = async (text) => {
  await tippe($('textarea[placeholder^="Notiz eintippen"]'), text);
  await druecke($('button[title="Senden"]'));
};
const abgleich = async () => {
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await settle(100);
};

beforeEach(async () => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = () => {};
  Object.assign(fake, {
    files: new Map([[PFAD, { text: DOC, sha: "sha0" }]]),
    andere: new Map([[PFAD, { text: DOC, sha: "andere0" }]]),
    seq: 0, commits: [], netzfehler: 0, antwortVerloren: 0, leseVerzug: 0, kette: Promise.resolve(),
    versionen: { alt: { text: DOC + "Alter Stand\n", sha: "alt" } },
    antwort: { reply: "OK", ops: [] },
    editor: (d) => d + "\nAus dem Editor\n",
  });
  localStorage.setItem("notizbuch:settings",
    JSON.stringify({ owner: "o", repo: "notizbuch-data-qa", pat: "TEST", apiKey: "TEST" }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => { root.render(<App />); });
  await settle();
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
});

describe("Häkchen und Chat", () => {
  const anhaengen = {
    reply: "Ergänzt.", commit: "Vier ergänzt",
    ops: [{ type: "append_to_section", heading: "Liste", content: "- [ ] Vier" }],
  };

  it("Häkchen, während die Chat-Änderung gespeichert wird: beides bleibt, kein Banner", async () => {
    fake.antwort = anhaengen;
    await chat("Vier bitte");
    await settle(300); // der PUT des Chats läuft
    await klick(0);
    await settle(5000);
    expect(datei()).toContain("- [x] Eins");
    expect(datei()).toContain("- [ ] Vier");
    expect(meldungen()).toEqual(["Vier ergänzt", "Erledigt: Eins"]);
    expect(angezeigt()).toEqual([true, false, false, false]);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("Chat direkt nach einem Häkchen wartet auf dessen Commit", async () => {
    fake.antwort = anhaengen;
    await klick(1);
    await chat("Vier bitte");
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Zwei", "Vier ergänzt"]);
    expect(datei()).toContain("- [x] Zwei");
    expect(datei()).toContain("- [ ] Vier");
    expect(container.textContent).not.toContain(KONFLIKT);
  });
});

describe("Häkchen und andere Schreiber", () => {
  const speichern = async () => {
    await druecke($('button[title="Selbst bearbeiten"]'));
    await druecke($('[data-testid="editor-speichern"]'));
  };

  it("sofort danach im Editor speichern: nichts geht verloren, kein Banner", async () => {
    await klick(0);
    await speichern();
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Manuelle Bearbeitung"]);
    expect(datei()).toContain("- [x] Eins");
    expect(datei()).toContain("Aus dem Editor");
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("sofort danach umbenennen: Häkchen und neuer Name bleiben", async () => {
    await klick(0);
    await druecke($('button[title="Notizbuch wählen"]'));
    await druecke($('[title="⚙ Notizbücher verwalten …"]'));
    await druecke($('button[title="Umbenennen"]'));
    await tippe($('form input'), "Neuer Name");
    await druecke($('button[type="submit"][title="Umbenennen"]'));
    await settle(5000);
    expect(datei().split("\n")[0]).toBe("# Neuer Name");
    expect(datei()).toContain("- [x] Eins");
    expect(fake.commits).toHaveLength(2);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("fremde Änderung, die ein Häkchen-Konflikt lädt, überschreibt der offene Editor nicht still", async () => {
    await klick(0);
    await druecke($('button[title="Selbst bearbeiten"]'));
    fremd(DOC + "Vom Handy\n"); // noch vor dem PUT des Häkchens
    await settle(5000);
    expect(datei()).toContain("- [x] Eins");
    await druecke($('[data-testid="editor-speichern"]'));
    await settle(5000);
    expect(datei()).toContain("Vom Handy");
    expect(datei()).not.toContain("Aus dem Editor");
    expect(container.textContent).toContain(KONFLIKT);
    // Nach dem Hinweis ist erneutes Speichern gewollt (wie bisher).
    await druecke($('[data-testid="editor-speichern"]'));
    await settle(5000);
    expect(datei()).toContain("Aus dem Editor");
  });
});

describe("Häkchen und anderes Gerät", () => {
  it("Zeile darüber eingefügt: bleibt erhalten, das Häkchen sitzt am richtigen Punkt", async () => {
    fremd(DOC.replace("- [ ] Eins", "- [ ] Neu\n- [ ] Eins"));
    await klick(1); // „Zwei“
    await settle(5000);
    expect(datei()).toContain("- [ ] Neu\n- [ ] Eins\n- [x] Zwei\n- [ ] Drei");
    expect(meldungen()).toEqual(["Erledigt: Zwei"]);
    expect(angezeigt()).toEqual([false, false, true, false]);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("Punkt gelöscht: Banner, kein falsches Häkchen", async () => {
    const ohne = DOC.replace("- [ ] Zwei\n", "");
    fremd(ohne);
    await klick(1);
    await settle(5000);
    expect(datei()).toBe(ohne);
    expect(fake.commits).toEqual([]);
    expect(angezeigt()).toEqual([false, false]);
    expect(container.textContent).toContain(KONFLIKT);
  });

  it("scheitert auch der zweite Versuch: Banner, Anzeige zeigt den fremden Stand", async () => {
    fremd(DOC + "eins\n");
    await klick(0);
    await settle(400); // PUT 1 noch unterwegs
    await settle(200); // Konflikt, Nachladen, PUT 2 gestartet
    fremd(DOC + "zwei\n");
    await settle(5000);
    expect(datei()).toBe(DOC + "zwei\n");
    expect(angezeigt()).toEqual([false, false, false]);
    expect(container.textContent).toContain(KONFLIKT);
  });
});

describe("Häkchen und Netzfehler", () => {
  it("erstes scheitert, zweites gelingt: beide gespeichert", async () => {
    fake.netzfehler = 1;
    await klick(0);
    await settle(2000);
    expect(fake.commits).toEqual([]);
    expect(angezeigt()).toEqual([true, false, false]);
    await klick(1);
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Erledigt: Zwei"]);
    expect(datei()).toContain("- [x] Eins\n- [x] Zwei\n- [ ] Drei");
  });

  it("wird sonst erst beim nächsten Abgleich erneut versucht", async () => {
    await settle(16000); // Drossel des Abgleichs
    fake.netzfehler = 1;
    await klick(0);
    await settle(3000);
    expect(fake.commits).toEqual([]);
    await abgleich();
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Eins"]);
    expect(angezeigt()).toEqual([true, false, false]);
  });

  it("verlorene Antwort nach gespeichertem Stand: kein zweiter Commit", async () => {
    fake.antwortVerloren = 1;
    await klick(0);
    await settle(3000);
    await klick(1);
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Erledigt: Zwei"]);
    expect(datei()).toContain("- [x] Eins\n- [x] Zwei");
    expect(container.textContent).not.toContain(KONFLIKT);
  });
});

describe("Häkchen hin und zurück, gleichlautende Punkte", () => {
  it("setzen und sofort wieder entfernen", async () => {
    await klick(0);
    await klick(0);
    expect(angezeigt()).toEqual([false, false, false]);
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Wieder offen: Eins"]);
    expect(datei()).toBe(DOC);
    expect(angezeigt()).toEqual([false, false, false]);
  });

  it("zwei gleichlautende Punkte: genau der angeklickte, auch nach fremder Einfügung", async () => {
    const zwei = "# Wissensbasis\n\n## Liste\n\n- [ ] Brot\n- [ ] Brot\n";
    await settle(16000);
    fremd(zwei);
    await abgleich();
    fremd(zwei.replace("- [ ] Brot", "- [ ] Obst\n- [ ] Brot"));
    await klick(1);
    await settle(5000);
    expect(datei()).toContain("- [ ] Obst\n- [ ] Brot\n- [x] Brot");
  });
});

describe("Repo-Wechsel mit wartendem Häkchen", () => {
  const wechsle = async () => {
    await druecke($('button[title="Einstellungen"]'));
    await tippe($("#settings-repo"), "anderes-repo");
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
  };

  it("nach Netzfehler liegen gebliebenes Häkchen landet nicht im neuen Repo", async () => {
    await settle(16000);
    fake.netzfehler = 1;
    await klick(0);
    await settle(3000);
    await wechsle();
    await settle(30000); // inklusive Abgleich
    expect(fake.commits).toEqual([]);
    expect(fake.andere.get(PFAD).text).toBe(DOC);
    expect(angezeigt()).toEqual([false, false, false]);
  });

  it("laufender und wartender Job: nichts landet im neuen Repo", async () => {
    await klick(0);
    await klick(1);
    await wechsle();
    await settle(10000);
    expect(fake.commits.filter((c) => c.repo !== "notizbuch-data-qa")).toEqual([]);
    expect(fake.andere.get(PFAD).text).toBe(DOC);
    expect(angezeigt()).toEqual([false, false, false]);
    await klick(2); // im neuen Repo normal weiter
    await settle(5000);
    expect(fake.andere.get(PFAD).text).toBe(DOC.replace("[ ] Drei", "[x] Drei"));
  });
});

describe("Häkchen und Wiederherstellen", () => {
  const wiederherstellen = async () => {
    if (!container.textContent.includes("Alter Stand")) await druecke([...container.querySelectorAll("button")].find((b) => b.title === "Historie & Backup"));
    const knopf = () => [...container.querySelectorAll("button")].find((b) => b.textContent.includes("Diesen Stand wiederherstellen"));
    if (!knopf()) await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Alter Stand")));
    await druecke(knopf());
    await settle(5000);
  };

  it("überschreibt eine fremde Änderung nicht still, die das wartende Häkchen erst lädt", async () => {
    fake.netzfehler = 1;
    await klick(0);
    await settle(2000);
    fremd(DOC + "Vom Handy\n");
    await wiederherstellen();
    expect(datei()).toContain("Vom Handy");
    expect(datei()).toContain("- [x] Eins");
    expect(datei()).not.toContain("Alter Stand");
    expect(container.textContent).toContain(KONFLIKT);
    await wiederherstellen(); // nach dem Hinweis gewollt
    expect(datei()).toBe(DOC + "Alter Stand\n");
  });

  it("ersetzt auch ein Häkchen, das nicht vorab gespeichert werden konnte", async () => {
    fake.netzfehler = 2; // der Klick UND der Versuch vor dem Wiederherstellen
    await klick(0);
    await settle(2000);
    await wiederherstellen();
    await settle(30000); // inklusive Abgleich
    expect(fake.commits).toHaveLength(1);
    expect(datei()).toBe(DOC + "Alter Stand\n");
    expect(angezeigt()).toEqual([false, false, false]);
  });
});

describe("Häkchen während des Lesens gespeichert", () => {
  it("der Abgleich übernimmt keinen inzwischen überholten Stand", async () => {
    await klick(0);
    await settle(600); // auf dem Server, Antwort steht aus
    fake.leseVerzug = 3000;
    await abgleich();
    fake.leseVerzug = 0;
    await klick(1);
    await settle(5000); // beide gespeichert, dann erst antwortet das Lesen
    expect(angezeigt()).toEqual([true, true, false]);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Erledigt: Zwei"]);
  });

  it("Neuverbinden aufs selbe Repo behält das währenddessen gespeicherte Häkchen", async () => {
    await klick(0);
    await druecke($('button[title="Einstellungen"]'));
    fake.leseVerzug = 3000; // liest noch den Stand vor dem PUT
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
    await settle(8000);
    fake.leseVerzug = 0;
    expect(angezeigt()).toEqual([true, false, false]);
    expect(meldungen()).toEqual(["Erledigt: Eins"]);
  });
});

describe("Häkchen und Notizbuch löschen", () => {
  const ZWEITES = "notizbuecher/zwei.md";
  const oeffneZweites = async () => {
    fake.files.set(ZWEITES, { text: "# Zweites\n\n- [ ] Punkt\n", sha: "z0" });
    await abgleich();
    await druecke($('button[title="Notizbuch wählen"]'));
    await druecke($('[role="option"][title="Zweites"]'));
  };

  it("Löschen wartet auf den laufenden Häkchen-Commit", async () => {
    await oeffneZweites();
    await klick(0);
    await druecke($('button[title="Notizbuch wählen"]'));
    await druecke($('[title="⚙ Notizbücher verwalten …"]'));
    const loeschen = [...container.querySelectorAll('button[title="Löschen"]')];
    await druecke(loeschen[loeschen.length - 1]);
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.trim() === "Löschen"));
    await settle(5000);
    expect(meldungen()).toEqual(["Erledigt: Punkt"]);
    expect(fake.files.has(ZWEITES)).toBe(false);
    expect(container.textContent).not.toContain("SHA-Konflikt");
  });

  it("anderswo gelöscht, während ein Häkchen wartet: Banner, nichts neu angelegt", async () => {
    await oeffneZweites();
    fake.netzfehler = 1;
    await klick(0);
    await settle(16000);
    fake.files.delete(ZWEITES);
    fake.netzfehler = 1; // auch der Nachversuch beim Abgleich kommt nicht durch
    await abgleich();
    await settle(5000);
    expect(fake.files.has(ZWEITES)).toBe(false);
    expect(container.textContent).toContain(KONFLIKT);
  });
});
