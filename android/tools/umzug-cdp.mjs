// EINMALIGER Emulator-Test des Umzugs (DECISIONS #143): veroeffentlichte alte
// App -> neue App, mit der Website des Branches statt der Live-Website. Wird
// samt Workflow-Job "umzug" vor dem Merge wieder entfernt.
// Gueltig nur VOR dem Website-Deploy von v7.62 (danach nimmt die Live-Seite die Nutzlast schon vor dem CDP-Anschluss an, das Neuladen verwirft den Dialog)
// und VOR dem neuen Release (danach ist das "alte" APK schon notizbuch2).
// Aufruf im android-emulator-runner (Node >= 22: fetch + WebSocket global):
//   node android/tools/umzug-cdp.mjs <alt.apk> <neu-debug.apk> <dist>
// Alle Werte sind Testwerte; api.github.com und api.anthropic.com antworten
// hier mit 401, es geht nichts hinaus. Die Zugangsdaten und die Nutzlast nie
// als adb-Argument uebergeben: sie stuenden sonst selbst im logcat.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const OLD = {
  pkg: "io.github.tschachim.notizbuch",
  activity: "io.github.tschachim.notizbuch/.MainActivity",
  port: 9222,
  served: 0,
};
const NEU = {
  pkg: "io.github.tschachim.notizbuch2",
  activity: "io.github.tschachim.notizbuch2/io.github.tschachim.notizbuch.MainActivity",
  port: 9223,
  served: 0,
};
const SITE = "https://tschachim.github.io/notizbuch-app/";
const PAT = "TEST-PAT-123";
const KEY = "TEST-KEY-123";
// Feldreihenfolge wie in appUmzug.js, damit die erwartete Nutzlast auch dann
// gesucht werden kann, wenn der Ablauf vor ihrer Erfassung abbricht.
const SETTINGS = {
  owner: "qa-umzug",
  repo: "qa-umzug-data",
  pat: PAT,
  apiKey: KEY,
  linkProviders: [{
    id: "qa-prov",
    type: "custom",
    name: "Pr\u00fcf-Anbieter \u00dcbersicht",
    prefix: "https://qa.example.com/",
    icon: "",
    pat: "",
    email: "",
  }],
};
const payloads = [Buffer.from(JSON.stringify({ v: 1, settings: SETTINGS }), "utf8").toString("base64url")];

// Nutzlast in Stuecken suchen: lange logcat-Zeilen werden abgeschnitten.
const needles = () => {
  const list = [PAT, KEY];
  for (const p of payloads) {
    for (let i = 0; i < p.length; i += 32) {
      const part = p.slice(i, i + 32);
      if (part.length >= 16) list.push(part);
    }
  }
  return list;
};
const redact = (s) => needles().reduce((t, n) => t.split(n).join("***"), String(s))
  .replace(/notizbuch-umzug:\/\/\S*/g, "[Umzugs-Adresse]");
const failures = [];
const fail = (msg) => { failures.push(msg); console.error("UMZUG-FEHLER: " + redact(msg)); };

const [oldApk, newApk, distArg] = process.argv.slice(2);
const dist = path.resolve(distArg || "dist");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) =>
  execFileSync("adb", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

async function waitFor(what, fn, timeoutMs = 90000, stepMs = 500) {
  const t0 = Date.now();
  let last = "";
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
      last = "";
    } catch (e) { last = e.message; /* weiter warten */ }
    await sleep(stepMs);
  }
  throw new Error("Zeitueberschreitung: " + what + (last ? ` (zuletzt: ${last})` : ""));
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (!m.id) { handlers.get(m.method)?.(m.params); return; }
    const cb = pending.get(m.id);
    if (cb) { pending.delete(m.id); cb(m); }
  };
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const myId = ++id;
    const t = setTimeout(() => { pending.delete(myId); reject(new Error("CDP-Timeout: " + method)); }, timeoutMs);
    pending.set(myId, (m) => {
      clearTimeout(t);
      if (m.error) reject(new Error(method + ": " + m.error.message));
      else resolve(m.result);
    });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  // userGesture: die Klicks sollen wie ein Antippen wirken. Die Ausnahme-
  // Details werden nie ausgegeben (sie koennen den Ausdruck zitieren).
  const evaluate = async (expression, timeoutMs = 20000) => {
    const r = await send("Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeoutMs);
    if (r.exceptionDetails) throw new Error("Ausnahme in der Seite");
    return r.result.value;
  };
  return { ready, send, evaluate, on: (method, fn) => handlers.set(method, fn) };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

// Website aus dist ausliefern; alle anderen abgefangenen Ziele sind die APIs.
async function answer(app, cdp, { requestId, request }) {
  const url = new URL(request.url);
  if (url.hostname !== "tschachim.github.io") {
    const asked = Object.entries(request.headers)
      .find(([k]) => k.toLowerCase() === "access-control-request-headers");
    return cdp.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: request.method === "OPTIONS" ? 204 : 401,
      responseHeaders: [
        { name: "Access-Control-Allow-Origin", value: "*" },
        { name: "Access-Control-Allow-Methods", value: "GET, POST, PUT, PATCH, DELETE" },
        { name: "Access-Control-Allow-Headers", value: asked ? asked[1] : "authorization, content-type" },
      ],
    });
  }
  const rel = decodeURIComponent(url.pathname.slice("/notizbuch-app/".length)) || "index.html";
  const file = path.join(dist, rel);
  if (!file.startsWith(dist + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    return cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 404 });
  }
  if (rel === "index.html") app.served++;
  return cdp.send("Fetch.fulfillRequest", {
    requestId,
    responseCode: 200,
    responseHeaders: [
      { name: "Content-Type", value: MIME[path.extname(file)] || "application/octet-stream" },
      { name: "Cache-Control", value: "no-store" },
    ],
    body: readFileSync(file).toString("base64"),
  });
}

// Fertig geladene UND gerenderte App in einem NEUEN Dokument (window.__alt
// markiert das vorige).
const READY = `!window.__alt && document.readyState === "complete" && !!document.querySelector('button[title^="Einstellungen"]')`;

async function freshPage(cdp, what, trigger) {
  await cdp.evaluate("window.__alt = true");
  await trigger();
  await waitFor(what, () => cdp.evaluate(READY, 10000), 120000);
}

const reload = (cdp) =>
  freshPage(cdp, "Seite neu geladen", () => cdp.send("Page.reload", { ignoreCache: true }));

// Diagnose nach einem Abbruch: je DevTools-Verbindung mitschreiben, was
// abgefangen wurde und was die Seite an Fehlern meldet.
const sessions = [];
function watch(s, cdp) {
  s.cdp = cdp;
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
    s.errors.push(`Ausnahme: ${d.exception?.description || d.text} (${d.url || "?"}:${d.lineNumber})`));
  cdp.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") s.errors.push("Konsole: " + p.args.map((a) => a.value ?? a.description).join(" "));
  });
  cdp.on("Log.entryAdded", ({ entry: e }) => {
    if (e.level === "error") s.errors.push(`Log: ${e.text} ${e.url || ""}`);
  });
}

// Erst redact(), dann kuerzen: sonst entgeht ihm eine angeschnittene Angabe.
const short = (v, max = 300) => redact(v).replace(/\s+/g, " ").slice(0, max);

async function diagnose({ app, cdp, requests, errors }) {
  const log = (line) => console.error("Diagnose " + app.pkg + ": " + line);
  try {
    const v = await (await fetch(`http://127.0.0.1:${app.port}/json/version`,
      { signal: AbortSignal.timeout(5000) })).json();
    log(short(`${v.Browser} (${v["Android-Package"] || "?"})`));
  } catch (e) { log("Version nicht lesbar: " + short(e.message)); }
  try {
    const list = await (await fetch(`http://127.0.0.1:${app.port}/json`,
      { signal: AbortSignal.timeout(5000) })).json();
    log(`${list.length} DevTools-Ziele`);
    for (const t of list.slice(0, 10)) log("  " + short(`${t.type} ${t.url}`));
  } catch (e) { log("Zielliste nicht lesbar: " + short(e.message)); }
  if (!cdp) { log("keine DevTools-Verbindung"); return; }
  try {
    const p = await cdp.evaluate(`({ href: location.href, ready: document.readyState,
      alt: !!window.__alt, text: document.body ? document.body.innerText : "" })`, 5000);
    log(short(`href=${p.href} readyState=${p.ready} __alt=${p.alt} Textlaenge=${p.text.length}`));
    log("Text: " + short(p.text, 600));
  } catch (e) { log("Seite antwortet nicht: " + short(e.message)); }
  log(`${requests.length} abgefangene Anfragen, index.html ${app.served}x ausgeliefert`);
  // Auffaellige aeltere zusaetzlich zu den letzten 30.
  const odd = requests.slice(0, -30)
    .filter((r) => !r.done || ![200, 204, 401].includes(r.code)).slice(0, 30);
  for (const r of [...odd, ...requests.slice(-30)]) {
    log(short(`  ${r.done ? "" : "UNBEANTWORTET "}${r.code ?? "-"} ${r.method} ${r.url}`));
  }
  log(`${errors.length} Seitenfehler`);
  for (const e of errors.slice(0, 15)) log("  " + short(e, 500));
}

// DevTools der App verbinden, Netz abfangen, mit der Branch-Website neu laden.
async function attach(app) {
  const seen = { app, cdp: null, requests: [], errors: [] };
  sessions.push(seen);
  const pid = await waitFor(app.pkg + " laeuft", () => adb("shell", "pidof", app.pkg));
  const sock = `webview_devtools_remote_${pid}`;
  await waitFor("DevTools-Socket " + app.pkg, () => adb("shell", "cat", "/proc/net/unix").includes(sock));
  adb("forward", `tcp:${app.port}`, `localabstract:${sock}`);
  const page = await waitFor("App-Seite " + app.pkg, async () => {
    const list = await (await fetch(`http://127.0.0.1:${app.port}/json`)).json();
    return list.find((p) => p.type === "page" && String(p.url).startsWith(SITE));
  }, 120000);
  const cdp = connect(page.webSocketDebuggerUrl);
  await cdp.ready;
  watch(seen, cdp);
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  // Wie im Smoke-Test erst die Live-Seite fertig laden lassen (Verdacht, nicht
  // belegt: Neuladen mitten im Kaltstart).
  const at = await cdp.evaluate(`[location.href, document.readyState]`, 5000).catch(() => ["?", "?"]);
  console.log(short(`Anschluss ${app.pkg}: ${at[0]} ${at[1]}`));
  const t0 = Date.now();
  await waitFor("erste Seite fertig " + app.pkg, () => cdp.evaluate(READY, 10000), 120000);
  console.log(`erste Seite ${app.pkg} fertig nach ${Date.now() - t0} ms`);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  cdp.on("Fetch.requestPaused", (p) => {
    const r = { method: p.request.method, url: p.request.url, done: false };
    seen.requests.push(r);
    const send = async (method, params) => {
      r.code = params.responseCode;
      await cdp.send(method, params);
      r.done = true;
    };
    answer(app, { send }, p).catch((e) => console.error("Abfangen: " + redact(e.message)));
  });
  await cdp.send("Fetch.enable", {
    patterns: [
      { urlPattern: SITE + "*" },
      { urlPattern: "https://api.github.com/*" },
      { urlPattern: "https://api.anthropic.com/*" },
    ],
  });
  await reload(cdp);
  if (app.served === 0) throw new Error("Branch-Website wurde nicht ausgeliefert: " + app.pkg);
  return cdp;
}

// Wie ein Antippen des Symbols: holt eine laufende App nach vorn, ohne eine
// zweite Activity anzulegen.
const launch = (app) => adb("shell", "am", "start", "-W",
  "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-n", app.activity);

const inFront = (app) => adb("shell", "dumpsys", "activity", "activities").split("\n")
  .some((l) => l.includes("ResumedActivity") && l.includes(" " + app.pkg + "/"));

const running = (app) => {
  try { return !!adb("shell", "pidof", app.pkg); } catch { return false; }
};

const has = (cdp, selector) => cdp.evaluate(`!!document.querySelector('${selector}')`);
const count = (cdp, selector) => cdp.evaluate(`document.querySelectorAll('${selector}').length`);
const click = (cdp, selector) =>
  cdp.evaluate(`(() => { const e = document.querySelector('${selector}'); if (!e) return false; e.click(); return true; })()`);

async function tapSend(old) {
  await waitFor("Knopf 'In neue App uebernehmen'", () => has(old, "[data-umzug-senden]"));
  if (!(await click(old, "[data-umzug-senden]"))) throw new Error("Knopf verschwunden");
  await waitFor("neue App im Vordergrund", () => inFront(NEU));
}

async function flow() {
  if (!oldApk || !newApk || !existsSync(path.join(dist, "index.html"))) {
    throw new Error("Aufruf: umzug-cdp.mjs <alt.apk> <neu-debug.apk> <dist>");
  }
  adb("install", "-r", oldApk);
  if (!adb("shell", "pm", "list", "packages", OLD.pkg).split(/\r?\n/).includes("package:" + OLD.pkg)) {
    throw new Error("Das als alt uebergebene APK ist nicht " + OLD.pkg + " (neues Release schon veroeffentlicht?)");
  }
  adb("install", "-r", newApk);
  adb("logcat", "-G", "16M");
  adb("logcat", "-c");

  launch(OLD);
  const old = await attach(OLD);
  await old.evaluate(`localStorage.setItem("notizbuch:settings", ${JSON.stringify(JSON.stringify(SETTINGS))})`);
  await reload(old);

  // 1) Kaltstart der neuen App
  if (running(NEU)) throw new Error("neue App laeuft schon, kein Kaltstart moeglich");
  await tapSend(old);
  const neu = await attach(NEU);
  await waitFor("Bestaetigungsdialog (Kaltstart)", () => has(neu, "[data-umzug-dialog]"));
  await freshPage(neu, "Neuladen nach Uebernehmen", async () => {
    if (!(await click(neu, "[data-umzug-annehmen]"))) throw new Error("Knopf 'Uebernehmen' fehlt");
  });
  const stored = JSON.parse(await neu.evaluate(`localStorage.getItem("notizbuch:settings")`));
  if (!isDeepStrictEqual(stored, SETTINGS)) {
    const wrong = Object.keys({ ...SETTINGS, ...stored })
      .filter((k) => !isDeepStrictEqual(stored?.[k], SETTINGS[k]));
    fail("notizbuch:settings weicht ab in: " + wrong.join(", "));
  }
  await waitFor("Mikrofon-Knopf", () => has(neu, "[data-dictation]"));
  await sleep(3000);
  if ((await count(neu, "[data-umzug-dialog]")) !== 0) fail("Nutzlast nach dem Neuladen erneut geliefert");
  console.log("Durchgang 1 (Kaltstart) gelaufen.");

  // 2) Neue App laeuft schon: Lieferung ohne Neuladen, genau einmal
  const wrapped = await neu.evaluate(`(() => {
    const prev = window.__notizbuchAndroidImport;
    if (typeof prev !== "function") return false;
    const u = window.__umzug = { calls: 0, dialogs: 0, payload: "" };
    window.__notizbuchAndroidImport = (p) => { u.calls++; u.payload = p; prev(p); };
    const seen = new WeakSet();
    new MutationObserver(() => {
      for (const e of document.querySelectorAll("[data-umzug-dialog]")) {
        if (!seen.has(e)) { seen.add(e); u.dialogs++; }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
    return true;
  })()`);
  if (!wrapped) throw new Error("neue Seite hat keine Empfangsfunktion");
  launch(OLD);
  await waitFor("alte App im Vordergrund", () => inFront(OLD));
  await tapSend(old);
  await waitFor("Bestaetigungsdialog (laufende App)", () => has(neu, "[data-umzug-dialog]"));
  await sleep(4000);
  const u = await neu.evaluate("window.__umzug");
  if (u.payload) payloads.push(u.payload);
  const open = await count(neu, "[data-umzug-dialog]");
  if (u.calls !== 1 || u.dialogs !== 1 || open !== 1) {
    fail(`nicht genau einmal: ${u.calls}x geliefert, ${u.dialogs} Dialog(e) erschienen, ${open} offen`);
  }
  console.log("Durchgang 2 (laufende App) gelaufen.");
}

// Laeuft auch nach einem Abbruch: was durchsickert, ist dann schon passiert.
function checkLeaks() {
  const sources = {
    logcat: () => adb("logcat", "-d", "-b", "all"),
    "dumpsys activity recents": () => adb("shell", "dumpsys", "activity", "recents"),
    "dumpsys activity activities": () => adb("shell", "dumpsys", "activity", "activities"),
  };
  for (const [name, read] of Object.entries(sources)) {
    const text = read();
    // Gegenprobe: ohne die Startmeldung des Umzugs belegt "nichts gefunden" nichts.
    if (name === "logcat" && !text.includes("notizbuch-umzug:")) {
      fail("logcat enthaelt den Umzug-Start nicht, Suche waere wertlos");
    }
    const found = needles().filter((n) => text.includes(n));
    if (found.length) {
      const what = found.some((n) => n === PAT || n === KEY) ? "Zugangsdaten" : "Teile der Nutzlast";
      fail(`${name} enthaelt ${what}`);
    } else {
      console.log(`${name}: keine Zugangsdaten, keine Nutzlast`);
    }
  }
}

async function main() {
  try {
    await flow();
  } catch (e) {
    fail("abgebrochen: " + (e && e.message));
    for (const s of sessions) {
      try { await diagnose(s); } catch (d) { console.error("Diagnose fehlgeschlagen: " + redact(d.message)); }
    }
    try {
      // Ohne -t: es kuerzte vermutlich vor dem Filtern (in der CI blieb nichts).
      const text = adb("logcat", "-d", "-s",
        "NotizbuchSpeech:*", "AndroidRuntime:E", "chromium:E", "ActivityTaskManager:I");
      console.error(redact(text).split("\n").slice(-300).join("\n"));
    } catch { /* egal */ }
  }
  try {
    checkLeaks();
  } catch (e) {
    fail("Durchsickern nicht pruefbar: " + (e && e.message));
  }
}

main().then(() => {
  if (failures.length) { console.error(`${failures.length} Umzug-Fehler`); process.exit(1); }
  console.log("Umzug-Test bestanden.");
  process.exit(0);
});
