// @vitest-environment jsdom
//
// Schnell hintereinander gesetzte Häkchen: echte App gegen ein Daten-Repo im
// Speicher, dessen Schreibzugriffe (wie GitHub) rund eine Sekunde dauern.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const fake = vi.hoisted(() => ({ files: new Map(), seq: 0, commits: [], putMs: 1000, listMs: 0, kette: Promise.resolve() }));

vi.mock("../src/lib/github.js", async (importOriginal) => {
  const orig = await importOriginal();
  const warte = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  return {
    ...orig,
    ghCheckRepo: async () => true,
    ghGetFile: async (cfg, path) => { const e = fake.files.get(path); return e ? { ...e } : null; },
    ghGetBlob: async () => null,
    ghListDir: async (cfg, dir) => {
      const liste = [...fake.files.keys()]
        .filter((p) => (dir === "" ? !p.includes("/") : p.startsWith(dir + "/")))
        .map((p) => ({ name: p.split("/").pop(), path: p, sha: fake.files.get(p).sha }));
      await warte(fake.listMs);
      return liste;
    },
    ghPutFile: (cfg, path, b64, msg, sha) => {
      // wie die echte Warteschlange: ein PUT nach dem anderen
      const lauf = fake.kette.then(async () => {
        await warte(path.endsWith(".md") ? fake.putMs / 2 : 0);
        const cur = fake.files.get(path);
        if (cur && sha !== cur.sha) throw new orig.ShaConflictError();
        const text = orig.b64ToUtf8(b64);
        const neu = "sha" + (++fake.seq);
        if (path.endsWith(".md")) fake.commits.push({ msg, vorher: cur ? cur.text : "", text });
        fake.files.set(path, { text, sha: neu });
        await warte(path.endsWith(".md") ? fake.putMs / 2 : 0);
        return { sha: neu, commitSha: "c" + neu };
      });
      fake.kette = lauf.catch(() => {});
      return lauf;
    },
    ghDeleteFile: async () => true,
    ghListCommits: async () => [],
    ghCommitMeta: async () => ({ count: 1, lastTs: 0 }),
  };
});

import App from "../src/App.jsx";

const DOC = "# Wissensbasis\n\n## Liste\n\n- [ ] Eins\n- [ ] Zwei\n- [ ] Drei\n";
let container, root;

const settle = (ms = 0) => act(async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  if (ms) await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 30; i++) await Promise.resolve();
});
const kaestchen = () => [...container.querySelectorAll('input[type="checkbox"]')];
const klick = async (i) => { await act(async () => { kaestchen()[i].click(); }); };
const angezeigt = () => kaestchen().map((k) => k.checked);
const geaenderteZeilen = ({ vorher, text }) => {
  const v = vorher.split("\n");
  return text.split("\n").filter((z, i) => z !== v[i]);
};

beforeEach(async () => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = () => {};
  Object.assign(fake, { files: new Map(), seq: 0, commits: [], putMs: 1000, listMs: 0, kette: Promise.resolve() });
  fake.files.set("wissensbasis.md", { text: DOC, sha: "sha0" });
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

describe("Häkchen schnell hintereinander", () => {
  it("das dritte Häkchen nimmt das zweite nicht zurück (Vorfälle 2026-12-09 und 2027-01-01)", async () => {
    await klick(0);
    await settle(600);
    await klick(1);
    await settle(700); // der erste Commit ist durch, der zweite läuft
    await klick(2);
    expect(angezeigt()).toEqual([true, true, true]);
    await settle(5000);
    expect(fake.commits.map((c) => c.msg)).toEqual(["Erledigt: Eins", "Erledigt: Zwei", "Erledigt: Drei"]);
    for (const c of fake.commits) expect(geaenderteZeilen(c), c.msg).toHaveLength(1);
    expect(fake.files.get("wissensbasis.md").text).toBe(DOC.replaceAll("[ ]", "[x]"));
  });

  it("der Hintergrund-Abgleich nimmt ein noch nicht gespeichertes Häkchen nicht zurück", async () => {
    await settle(20000); // die 15-s-Drossel ist abgelaufen
    await klick(0);
    await settle(300);
    await klick(1);
    await settle(300); // Commit 1 ist auf dem Server, seine Antwort steht noch aus
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle(100);
    expect(angezeigt()).toEqual([true, true, false]);
    await settle(5000);
    expect(angezeigt()).toEqual([true, true, false]);
    expect(fake.files.get("wissensbasis.md").text).toContain("- [x] Eins\n- [x] Zwei\n- [ ] Drei");
  });
});
