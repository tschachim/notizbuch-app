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
    ghCheckRepo: async () => {
      if (fake.offline) throw new Error("Failed to fetch");
      return true;
    },
    // "ref" liest einen alten Stand. fake.leseVerzug verzögert nur das Lesen der
    // Wurzel-Datei; geliefert wird der Stand beim AUFRUF (wie bei GitHub).
    ghGetFile: async (cfg, path, ref) => {
      const e = ref ? fake.versionen[ref] : repo(cfg).get(path);
      const antwort = e ? { ...e } : null;
      if (!ref && path === "wissensbasis.md" && fake.leseVerzug) await warte(fake.leseVerzug);
      return antwort;
    },
    ghGetBlob: async () => null,
    ghListDir: async (cfg, dir) => {
      if (dir === "bilder" && fake.bilderVerzug) await warte(fake.bilderVerzug);
      return [...repo(cfg).keys()]
        .filter((p) => (dir === "" ? !p.includes("/") : p.startsWith(dir + "/")))
        .map((p) => ({ name: p.split("/").pop(), path: p, sha: repo(cfg).get(p).sha }));
    },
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
  // fake.denkzeit: so lange "antwortet" das Modell
  callClaude: async () => {
    const antwort = fake.antwort;
    if (fake.denkzeit) await new Promise((r) => setTimeout(r, fake.denkzeit));
    return antwort;
  },
}));

vi.mock("../src/components/DocEditor.jsx", async (importOriginal) => ({
  ...(await importOriginal()),
  default: ({ initialDoc, onSave, onAddImage, onCancel }) =>
    createElement("div", null,
      createElement("button", { "data-testid": "editor-abbrechen", onClick: onCancel }, "ab"),
      createElement("button", { "data-testid": "editor-speichern", onClick: () => onSave(fake.editor(initialDoc)) }, "sp"),
      createElement("button", {
        "data-testid": "editor-bild",
        onClick: () => onAddImage(new File(["x"], "x.png", { type: "image/png" }))
          .catch((e) => { fake.bildFehler = e.message; }),
      }, "bild")),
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

const wechsle = async () => {
  await druecke($('button[title="Einstellungen"]'));
  await tippe($("#settings-repo"), "anderes-repo");
  await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
};
const ZWEITES = "notizbuecher/zwei.md";
const oeffneZweites = async (text = "# Zweites\n\n- [ ] Punkt\n") => {
  fake.files.set(ZWEITES, { text, sha: "z0" });
  await abgleich();
  await druecke($('button[title="Notizbuch wählen"]'));
  await druecke($('[role="option"][title="Zweites"]'));
};
const waehle = async (name) => {
  await druecke($('button[title="Notizbuch wählen"]'));
  await druecke($('[role="option"][title="' + name + '"]'));
};
const loescheZweites = async () => {
  await druecke($('button[title="Notizbuch wählen"]'));
  await druecke($('[title="⚙ Notizbücher verwalten …"]'));
  const loeschen = [...container.querySelectorAll('button[title="Löschen"]')];
  await druecke(loeschen[loeschen.length - 1]);
  await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.trim() === "Löschen"));
};
const bearbeiten = () => druecke($('button[title="Selbst bearbeiten"]'));
const editorSpeichern = () => druecke($('[data-testid="editor-speichern"]'));
const eingabe = () => $('textarea[placeholder^="Notiz eintippen"]').value;

beforeEach(async () => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = () => {};
  Object.assign(fake, {
    files: new Map([[PFAD, { text: DOC, sha: "sha0" }]]),
    andere: new Map([[PFAD, { text: DOC, sha: "andere0" }]]),
    seq: 0, commits: [], netzfehler: 0, antwortVerloren: 0, leseVerzug: 0, kette: Promise.resolve(),
    denkzeit: 0, bilderVerzug: 0, bildFehler: null, offline: false,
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

// v7.66 (DECISIONS #148): die restlichen Wege derselben Klasse.
const ersetzen = (zeilen) => ({
  reply: "Neu gefasst.", commit: "Liste neu",
  ops: [{ type: "replace_section", heading: "Liste", content: zeilen.join("\n") }],
});
const MIT_VIER = ["- [ ] Eins", "- [ ] Zwei", "- [ ] Drei", "- [ ] Vier"];
const ANHAENGEN = {
  reply: "Ergänzt.", commit: "Vier ergänzt",
  ops: [{ type: "append_to_section", heading: "Liste", content: "- [ ] Vier" }],
};
const EDITOR_HINWEIS = "während der Editor offen war";
const REPO_HINWEIS = "vor dem Wechsel auf ein anderes Repo geöffnet";
const STAND_HINWEIS = "bevor der Stand dieses Notizbuchs aus dem Repo geladen war";

describe("Häkchen, während der Chat antwortet", () => {
  const frage = async (antwort) => {
    fake.antwort = antwort;
    fake.denkzeit = 3000;
    await chat("Bitte");
  };

  it("ersetzt das Modell den Abschnitt, gewinnt das später gesetzte Häkchen", async () => {
    await frage(ersetzen(MIT_VIER));
    await klick(0);
    await settle(8000);
    expect(datei()).toContain("- [x] Eins\n- [ ] Zwei\n- [ ] Drei\n- [ ] Vier");
    expect(meldungen()).toEqual(["Erledigt: Eins", "Liste neu"]);
    expect(angezeigt()).toEqual([true, false, false, false]);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("auch das Entfernen eines Häkchens", async () => {
    await klick(0);
    await settle(2000);
    await frage(ersetzen(["- [x] Eins", "- [ ] Zwei", "- [ ] Drei", "- [ ] Vier"]));
    await klick(0);
    await settle(8000);
    expect(datei()).toContain("- [ ] Eins");
    expect(datei()).toContain("- [ ] Vier");
    expect(angezeigt()).toEqual([false, false, false, false]);
  });

  it("umformulierter Punkt: es gilt der Text des Modells, ohne Hinweis", async () => {
    await frage(ersetzen(["- [ ] Erstens", "- [ ] Zwei", "- [ ] Drei"]));
    await klick(0);
    await settle(8000);
    expect(datei()).toContain("- [ ] Erstens\n- [ ] Zwei\n- [ ] Drei");
    expect(datei()).not.toContain("[x]");
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("vom Modell gelöschter Punkt bleibt gelöscht", async () => {
    await frage(ersetzen(["- [ ] Zwei", "- [ ] Drei"]));
    await klick(0);
    await settle(8000);
    expect(datei()).toBe("# Wissensbasis\n\n## Liste\n\n- [ ] Zwei\n- [ ] Drei\n");
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("ein VOR dem Senden gesetztes Häkchen darf der Chat wieder entfernen", async () => {
    await frage(ersetzen(MIT_VIER));
    await klick(0); // zählt nur für diesen Lauf
    await settle(8000);
    await frage(ersetzen(MIT_VIER));
    await settle(8000);
    expect(datei()).toContain("- [ ] Eins");
  });

  it("der Chat hakt selbst einen Punkt ab", async () => {
    await frage(ersetzen(["- [ ] Eins", "- [x] Zwei", "- [ ] Drei"]));
    await klick(0);
    await settle(8000);
    expect(datei()).toContain("- [x] Eins\n- [x] Zwei\n- [ ] Drei");
    expect(angezeigt()).toEqual([true, true, false]);
  });

  it("ohne Häkchen und ohne fremde Änderung: genau der Text des Modells", async () => {
    await frage(ersetzen(MIT_VIER));
    await settle(8000);
    expect(datei()).toBe("# Wissensbasis\n\n## Liste\n\n" + MIT_VIER.join("\n") + "\n");
    expect(meldungen()).toEqual(["Liste neu"]);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("über zwei Notizbücher mit eigenem Häkchen: beide gespeichert, kein Hinweis", async () => {
    await oeffneZweites("# Zweites\n\n## Liste\n\n- [ ] Punkt\n");
    await waehle("Wissensbasis");
    await frage({
      reply: "Beides ergänzt.", commit: "Zweimal ergänzt",
      ops: [...ANHAENGEN.ops, { type: "append_to_section", heading: "Liste", notebook: "Zweites", content: "- [ ] Fünf" }],
    });
    await klick(0);
    await settle(10000);
    expect(datei()).toContain("- [x] Eins");
    expect(datei()).toContain("- [ ] Vier");
    expect(datei(ZWEITES)).toContain("- [ ] Fünf");
    expect(container.textContent).not.toContain(KONFLIKT);
  });
});

describe("Chat und fremde Änderung, die ein Häkchen-Konflikt lädt", () => {
  it("nichts überschrieben, Hinweis, Eingabe bleibt; erneutes Senden gilt", async () => {
    fake.antwort = ersetzen(MIT_VIER);
    fake.denkzeit = 3000;
    await chat("Vier bitte");
    fremd(DOC.replace("- [ ] Drei", "- [ ] Drei\n- [ ] Vom Handy"));
    await klick(0);
    await settle(8000);
    expect(datei()).toContain("- [x] Eins");
    expect(datei()).toContain("Vom Handy");
    expect(datei()).not.toContain("Vier");
    expect(meldungen()).toEqual(["Erledigt: Eins"]);
    expect(container.textContent).toContain(KONFLIKT);
    expect(eingabe()).toBe("Vier bitte");
    await druecke($('button[title="Senden"]'));
    await settle(8000);
    expect(datei()).toContain("Vier");
  });
});

describe("offener Editor und eigene Commits", () => {
  it("Chat speichert dazwischen: Hinweis beim ersten Speichern, das zweite gilt", async () => {
    await bearbeiten();
    fake.antwort = ANHAENGEN;
    await chat("Vier bitte");
    await settle(3000);
    await editorSpeichern();
    await settle(3000);
    expect(datei()).toContain("- [ ] Vier");
    expect(datei()).not.toContain("Aus dem Editor");
    expect(container.textContent).toContain(EDITOR_HINWEIS);
    await editorSpeichern();
    await settle(5000);
    expect(datei()).toContain("Aus dem Editor");
  });

  it("Umbenennen läuft noch, während der Editor aufgeht", async () => {
    await druecke($('button[title="Notizbuch wählen"]'));
    await druecke($('[title="⚙ Notizbücher verwalten …"]'));
    await druecke($('button[title="Umbenennen"]'));
    await tippe($("form input"), "Neuer Name");
    await druecke($('button[type="submit"][title="Umbenennen"]'));
    await bearbeiten(); // noch mit dem alten Titel
    await editorSpeichern();
    await settle(5000);
    expect(datei().split("\n")[0]).toBe("# Neuer Name");
    expect(datei()).not.toContain("Aus dem Editor");
    expect(container.textContent).toContain(EDITOR_HINWEIS);
  });

  it("nach dem eigenen Speichern warnt der Editor nicht", async () => {
    await bearbeiten();
    await editorSpeichern();
    await settle(5000);
    await bearbeiten();
    await editorSpeichern();
    await settle(5000);
    expect(meldungen()).toEqual(["Manuelle Bearbeitung", "Manuelle Bearbeitung"]);
    expect(container.textContent).not.toContain(EDITOR_HINWEIS);
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("speichert in sein Notizbuch, auch wenn ein Neuverbinden ein anderes aktiv setzt", async () => {
    await oeffneZweites();
    await waehle("Wissensbasis");
    await settle(5000); // state.json gespeichert
    await bearbeiten();
    fake.files.set("data/state.json", { text: JSON.stringify({ active: "zwei" }), sha: "vomHandy" });
    await druecke($('button[title="Einstellungen"]'));
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
    await settle(2000);
    expect(container.textContent).toContain("Punkt"); // jetzt ist „Zweites“ aktiv
    await editorSpeichern();
    await settle(5000);
    expect(datei()).toContain("Aus dem Editor");
    expect(datei(ZWEITES)).toBe("# Zweites\n\n- [ ] Punkt\n");
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("ein Chat in ein anderes Notizbuch löst keinen Hinweis aus", async () => {
    await oeffneZweites("# Zweites\n\n## Liste\n\n- [ ] Punkt\n");
    await waehle("Wissensbasis");
    await bearbeiten();
    fake.antwort = { ...ANHAENGEN, ops: [{ ...ANHAENGEN.ops[0], notebook: "Zweites" }] };
    await chat("Vier ins Zweite");
    await settle(3000);
    await editorSpeichern();
    await settle(5000);
    expect(datei()).toContain("Aus dem Editor");
    expect(container.textContent).not.toContain(EDITOR_HINWEIS);
  });
});

describe("offener Editor und Repo-Wechsel", () => {
  const nichtsImNeuen = () => {
    expect(fake.commits.filter((c) => c.repo !== "notizbuch-data-qa")).toEqual([]);
    expect(fake.andere.get(PFAD).text).toBe(DOC);
  };

  it("speichert nicht ins neue Repo und sagt es; nach „Abbrechen“ normal weiter", async () => {
    await bearbeiten();
    await wechsle();
    await settle(2000);
    await editorSpeichern();
    await settle(5000);
    nichtsImNeuen();
    expect(container.textContent).toContain(REPO_HINWEIS);
    expect($('[data-testid="editor-speichern"]')).not.toBeNull(); // Text bleibt rettbar
    await druecke($('[data-testid="editor-abbrechen"]'));
    await bearbeiten();
    await editorSpeichern();
    await settle(5000);
    expect(fake.andere.get(PFAD).text).toContain("Aus dem Editor");
  });

  it("auch nicht, wenn der Wechsel kommt, während das Speichern wartet", async () => {
    await klick(0); // sein Commit läuft noch
    await bearbeiten();
    await editorSpeichern();
    await wechsle();
    await settle(8000);
    nichtsImNeuen();
    expect(container.textContent).toContain(REPO_HINWEIS);
  });

  it("legt auch kein Bild im neuen Repo ab", async () => {
    await bearbeiten();
    await wechsle();
    await settle(2000);
    await druecke($('[data-testid="editor-bild"]'));
    await settle(1000);
    expect(fake.bildFehler).toContain(REPO_HINWEIS);
    expect([...fake.andere.keys()]).toEqual([PFAD]);
  });

  it("Notizbuch anlegen, Wechsel während des PUT: nicht in der Liste des neuen Repos", async () => {
    await druecke($('button[title="Notizbuch wählen"]'));
    await druecke($('[title="＋ Neues Notizbuch …"]'));
    const feld = $('input[placeholder="z. B. Kochrezepte"]');
    await tippe(feld, "Drittes");
    await druecke(feld.closest("form").querySelector('button[type="submit"]'));
    await wechsle();
    await settle(5000);
    expect(fake.files.has("notizbuecher/drittes.md")).toBe(true);
    expect([...fake.andere.keys()]).toEqual([PFAD]);
    await druecke($('button[title="Notizbuch wählen"]'));
    expect($('[role="option"][title="Wissensbasis"]')).not.toBeNull();
    expect($('[role="option"][title="Drittes"]')).toBeNull();
    expect(container.textContent).toContain("noch im vorherigen Repo angelegt");
  });
});

describe("Editor ohne Verbindung geöffnet", () => {
  // Neustart, bei dem der erste Verbindungsaufbau scheitert
  const starteOhneVerbindung = async () => {
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    fake.offline = true;
    await act(async () => { root.render(<App />); });
    await settle();
    await settle();
  };

  it("danach verbunden: schreibt nichts, auch kein Bild, und bleibt offen", async () => {
    await starteOhneVerbindung();
    await bearbeiten(); // zeigt nur den Ersatztext
    fake.offline = false;
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
    await settle(2000);
    await editorSpeichern();
    await settle(5000);
    await druecke($('[data-testid="editor-bild"]'));
    await settle(1000);
    expect(datei()).toBe(DOC);
    expect(fake.commits).toEqual([]);
    expect([...fake.files.keys()].filter((p) => p.startsWith("bilder/"))).toEqual([]);
    expect(fake.bildFehler).toContain(STAND_HINWEIS);
    expect(container.textContent).toContain(STAND_HINWEIS);
    expect($('[data-testid="editor-speichern"]')).not.toBeNull();
  });

  it("und ohne Verbindung gespeichert: wie bisher nur lokal", async () => {
    await starteOhneVerbindung();
    await bearbeiten();
    await editorSpeichern();
    await settle(2000);
    expect(fake.commits).toEqual([]);
    expect($('[data-testid="editor-speichern"]')).toBeNull();
    expect(container.textContent).toContain("Aus dem Editor");
    expect(container.textContent).not.toContain(STAND_HINWEIS);
  });
});

describe("eigener Stand nach verlorener PUT-Antwort", () => {
  const frage = async () => {
    fake.antwort = ersetzen(MIT_VIER);
    fake.denkzeit = 3000;
    await chat("Vier bitte");
    fake.antwortVerloren = 1; // trifft das erste Häkchen
  };

  it("zählt nicht als fremd, auch wenn erst das erste von zwei wartenden Häkchen drin ist", async () => {
    await frage();
    await klick(0);
    await klick(1);
    await settle(10000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Erledigt: Zwei", "Liste neu"]);
    expect(datei()).toContain("- [x] Eins\n- [x] Zwei\n- [ ] Drei\n- [ ] Vier");
    expect(container.textContent).not.toContain(KONFLIKT);
  });

  it("mit zusätzlicher fremder Änderung bleibt er fremd", async () => {
    await frage();
    await klick(0);
    await settle(1200); // gespeichert, Antwort verloren
    fremd(datei() + "Vom Handy\n");
    await klick(1);
    await settle(8000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Erledigt: Zwei"]);
    expect(datei()).toContain("Vom Handy");
    expect(datei()).not.toContain("Vier");
    expect(container.textContent).toContain(KONFLIKT);
    expect(eingabe()).toBe("Vier bitte");
  });
});

describe("Neuverbinden und Import", () => {
  it("während des Neuverbindens vergessenes Notizbuch steht nicht ohne Text da", async () => {
    await oeffneZweites("# Zweites\n\n- [x] Kiwi\n");
    await waehle("Wissensbasis");
    await druecke($('button[title="Einstellungen"]'));
    fake.bilderVerzug = 3000; // die Notizbücher sind da schon gelesen
    await druecke([...container.querySelectorAll("button")].find((b) => b.textContent.includes("Speichern & Verbinden")));
    await loescheZweites();
    await settle(8000);
    fake.bilderVerzug = 0;
    await waehle("Zweites");
    expect(angezeigt()).toEqual([true]);
  });

  it("Import schreibt vorhandene und neue Notizbücher, erst das wartende Häkchen", async () => {
    await klick(0);
    await druecke([...container.querySelectorAll("button")].find((b) => b.title === "Historie & Backup"));
    const feld = $('input[accept="application/json,.json"]');
    const backup = { v: 2, notebooks: [
      { name: "Wissensbasis", doc: DOC + "Aus dem Backup\n" },
      { name: "Neu", doc: "# Neu\n\nFrisch\n" },
    ] };
    Object.defineProperty(feld, "files", { configurable: true, value: [new File([JSON.stringify(backup)], "b.json")] });
    await act(async () => { feld.dispatchEvent(new Event("change", { bubbles: true })); });
    for (let i = 0; i < 10; i++) await settle(1000);
    expect(meldungen()).toEqual(["Erledigt: Eins", "Import: Notizbuch „Wissensbasis“", "Import: Notizbuch „Neu“"]);
    expect(datei()).toBe(DOC + "Aus dem Backup\n");
    expect(datei("notizbuecher/neu.md")).toBe("# Neu\n\nFrisch\n");
    expect(container.textContent).toContain("Import abgeschlossen");
    expect(container.textContent).not.toContain(KONFLIKT);
  });
});
