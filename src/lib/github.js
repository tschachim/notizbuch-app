/* ------------------------------------------------------------------ */
/* GitHub Contents API als Speicher-Schicht                            */
/*                                                                     */
/* - Lesen/Schreiben über GET/PUT /repos/{owner}/{repo}/contents/{p}   */
/* - SHA des zuletzt gelesenen Stands wird vom Aufrufer mitgeführt;    */
/*   bei SHA-Konflikt wirft ghPutFile einen ShaConflictError.          */
/* - Alle Schreibzugriffe laufen durch eine Warteschlange, weil jeder  */
/*   Contents-PUT einen Commit auf main erzeugt und parallele Commits  */
/*   auf denselben Branch kollidieren würden.                          */
/* - Alle Requests laufen mit cache:"no-cache" (siehe ghFetch, #141).   */
/* ------------------------------------------------------------------ */

const GH_API = "https://api.github.com";

export class ShaConflictError extends Error {
  constructor(message) {
    super(message || "SHA-Konflikt: Datei wurde zwischenzeitlich geändert");
    this.name = "ShaConflictError";
  }
}

function baseHeaders(cfg) {
  return {
    Authorization: "Bearer " + cfg.pat,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function contentsUrl(cfg, path, ref) {
  return (
    `${GH_API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}` +
    `/contents/${path}` +
    (ref ? `?ref=${encodeURIComponent(ref)}` : "")
  );
}

// v7.61 (DECISIONS #141): GitHub antwortet auf Contents-GETs mit
// "Cache-Control: private, max-age=60" + ETag. Chrome verwirft den gecachten
// GET nach einem erfolgreichen PUT/DELETE derselben URL, Firefox nicht – dort
// lieferte der Hintergrund-Refresh bis zu 60 s den ALTEN Stand (Chat-Antwort
// verschwindet, nächster PUT mit veralteter SHA -> 409). "no-cache" erzwingt
// die Revalidierung per If-None-Match; unveränderte Dateien kommen als 304
// zurück, und die zählen bei GitHub nicht gegen das Rate-Limit (deshalb
// bewusst NICHT "no-store"). Zentral hier, damit keine Aufrufstelle es
// vergessen kann; Aufrufer-Optionen stehen dahinter und behalten Vorrang.
async function ghFetch(url, opts) {
  try {
    return await fetch(url, { cache: "no-cache", ...opts });
  } catch (e) {
    throw new Error("Keine Verbindung zu GitHub – bitte Netzwerk prüfen");
  }
}

function errorFor(res, detail) {
  if (res.status === 401) return new Error("GitHub-PAT ungültig oder abgelaufen (401) – bitte in den Einstellungen prüfen");
  if (res.status === 403) return new Error("GitHub-Zugriff verweigert (403) – hat der PAT die Berechtigung „Contents: Read and write“ für das Daten-Repo?");
  if (res.status === 404) return new Error("Nicht gefunden (404) – GitHub-Owner, Repo-Name und PAT-Repo-Zugriff prüfen");
  return new Error("GitHub-Fehler " + res.status + (detail ? ": " + detail : ""));
}

/* --- Base64 mit UTF-8 --- */

export function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* --- Lesen --- */

// Textdatei lesen: { text, sha } oder null bei 404.
export async function ghGetFile(cfg, path, ref) {
  const res = await ghFetch(contentsUrl(cfg, path, ref), { headers: baseHeaders(cfg) });
  if (res.status === 404) return null;
  if (!res.ok) throw errorFor(res);
  const data = await res.json();
  // Ab ~1 MB liefert die Contents API encoding "none" und leeren content.
  // Dann den Inhalt über den raw-Medientyp nachladen, statt still leeren
  // Text zurückzugeben (der beim nächsten Commit den Inhalt überschriebe).
  if (data.encoding !== "base64" || (!data.content && data.size > 0)) {
    const raw = await ghFetch(contentsUrl(cfg, path, ref), {
      headers: { ...baseHeaders(cfg), Accept: "application/vnd.github.raw+json" },
    });
    if (!raw.ok) throw errorFor(raw);
    // sha stammt aus dem ersten GET; ändert sich die Datei zwischen den beiden
    // Requests, fängt der reguläre ShaConflictError das beim nächsten PUT ab.
    return { text: await raw.text(), sha: data.sha };
  }
  return { text: b64ToUtf8(data.content || ""), sha: data.sha };
}

// Binärdatei (z. B. Bild) als Blob lesen – funktioniert auch über 1 MB,
// weil der raw-Medientyp den Inhalt direkt liefert.
export async function ghGetBlob(cfg, path, ref) {
  const res = await ghFetch(contentsUrl(cfg, path, ref), {
    headers: { ...baseHeaders(cfg), Accept: "application/vnd.github.raw+json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw errorFor(res);
  return await res.blob();
}

// Verzeichnis listen: [{ name, path, sha }], [] bei 404.
export async function ghListDir(cfg, path) {
  const res = await ghFetch(contentsUrl(cfg, path), { headers: baseHeaders(cfg) });
  if (res.status === 404) return [];
  if (!res.ok) throw errorFor(res);
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.filter((f) => f.type === "file").map((f) => ({ name: f.name, path: f.path, sha: f.sha }));
}

/* --- Notizbuch-Abgleich für den Hintergrund-Refresh (v7.47) --- */

// Gleicht die lokal bekannte Notizbuch-Liste gegen die IDs ab, die eine
// ghListDir-Auflistung von "notizbuecher/" (+ Root) tatsächlich noch
// kennt (siehe App.jsx, maybeRefresh): Notizbücher, die remote nicht mehr
// existieren (z. B. auf einem anderen Gerät gelöscht), werden lokal
// ebenfalls entfernt; war eines davon das aktive Notizbuch, wechselt die
// Aktivität auf das erste verbleibende. Bewusst OHNE jeden Seiteneffekt
// (kein State/Ref) – der Aufrufer räumt docCache/docShas/collapsedAll/
// quickNotesAll anhand von "removedIds" auf und ruft React-Setter nur bei
// "changed:true" auf.
//
// v7.47-Fix (E2E-Befund, Race Condition): Ursache eines Fehlers, bei dem
// ein GERADE ERST angelegtes (und sofort im Anschluss verschobenes)
// Notizbuch kurzzeitig aus dem Verwalten-Dialog verschwand UND das aktive
// Notizbuch unerwartet zur Wissensbasis wechselte, war NICHT diese
// Zuordnungslogik selbst (sie verhält sich für eine tatsächlich veraltete
// Eingabe korrekt), sondern dass "remoteIds" aus einer ghListDir-Anfrage
// stammen kann, die VOR der lokalen Neuanlage gestartet wurde und deren
// Antwort danach ankommt – das frisch angelegte Notizbuch fehlt in dieser
// Momentaufnahme naturgemäß noch, obwohl es lokal (und remote, nach dem
// bereits abgeschlossenen Commit) längst existiert. Diese Funktion kann
// "wie alt" ihre Eingabe ist nicht selbst beurteilen (sie kennt keine
// Epoche) – das übernimmt der Aufrufer (App.jsx, "notebookEpoch"-Ref,
// analog zum bereits bestehenden "taskEpoch"-Muster bei
// toggleTask/commitDocNb): eine Auflistung, die vor der letzten lokalen
// Notizbuch-Anlage/-Löschung gestartet wurde, wird dort verworfen, statt
// hier angewendet zu werden. Siehe tests/github.test.js für die reine
// Zuordnungslogik und DECISIONS für die Herleitung des Gesamt-Fixes.
export function reconcileNotebooksWithRemote(localNotebooks, activeId, remoteIds) {
  const known = new Set(remoteIds);
  const removedIds = localNotebooks.filter((n) => !known.has(n.id)).map((n) => n.id);
  if (!removedIds.length) return { changed: false, notebooks: [...localNotebooks], activeId, removedIds: [] };
  const kept = localNotebooks.filter((n) => known.has(n.id));
  // Bliebe NICHTS übrig (z. B. eine komplett leere/kurzzeitig unlesbare
  // Auflistung), lieber gar nichts tun, als den Nutzer vor einer leeren
  // Notizbuch-Liste stehen zu lassen (wie zuvor in App.jsx inline).
  if (!kept.length) return { changed: false, notebooks: [...localNotebooks], activeId, removedIds: [] };
  const nextActiveId = removedIds.includes(activeId) ? kept[0].id : activeId;
  return { changed: true, notebooks: kept, activeId: nextActiveId, removedIds };
}

/* --- Schreiben (serialisiert) --- */

let writeQueue = Promise.resolve();
function enqueue(job) {
  const run = writeQueue.then(job, job);
  writeQueue = run.then(() => undefined, () => undefined);
  return run;
}

// Datei schreiben/anlegen. content ist bereits Base64.
// sha weglassen = Datei neu anlegen; sonst Update mit Konfliktschutz.
// Liefert { sha, commitSha }.
export function ghPutFile(cfg, path, base64Content, message, sha) {
  return enqueue(async () => {
    const res = await ghFetch(contentsUrl(cfg, path), {
      method: "PUT",
      headers: { ...baseHeaders(cfg), "Content-Type": "application/json" },
      body: JSON.stringify({
        message: message || "Aktualisierung",
        content: base64Content,
        ...(sha ? { sha } : {}),
      }),
    });
    if (res.status === 409) throw new ShaConflictError();
    if (res.status === 422) {
      const detail = await res.text().catch(() => "");
      if (/sha/i.test(detail)) throw new ShaConflictError();
      throw errorFor(res, detail.slice(0, 200));
    }
    if (!res.ok) throw errorFor(res);
    const data = await res.json();
    return {
      sha: data.content && data.content.sha,
      commitSha: data.commit && data.commit.sha,
    };
  });
}

// Datei löschen (z. B. Wissensdatei). Läuft durch dieselbe Warteschlange.
export function ghDeleteFile(cfg, path, message, sha) {
  return enqueue(async () => {
    const res = await ghFetch(contentsUrl(cfg, path), {
      method: "DELETE",
      headers: { ...baseHeaders(cfg), "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || "Datei gelöscht", sha }),
    });
    if (res.status === 409) throw new ShaConflictError();
    if (!res.ok && res.status !== 404) throw errorFor(res);
    return true;
  });
}

/* --- Historie (echte Git-Commits) --- */

// Commits, die eine Datei berührt haben – neueste zuerst.
// [{ sha, msg, ts, parent }]
export async function ghListCommits(cfg, path, perPage = 30) {
  const url =
    `${GH_API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}` +
    `/commits?path=${encodeURIComponent(path)}&per_page=${perPage}`;
  const res = await ghFetch(url, { headers: baseHeaders(cfg) });
  if (!res.ok) throw errorFor(res);
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.map((c) => ({
    sha: c.sha,
    msg: ((c.commit && c.commit.message) || "").split("\n")[0],
    ts: new Date((c.commit && c.commit.committer && c.commit.committer.date) || 0).getTime(),
    parent: c.parents && c.parents[0] ? c.parents[0].sha : null,
  }));
}

// v7.51-Fix (E2E-Befund 🟡): GitHubs /commits?path=… liefert ALLE Commits,
// die einen Dateipfad je berührt haben – auch die eines FRÜHER GELÖSCHTEN,
// gleichnamigen Notizbuchs (der Pfad wird aus dem Namen abgeleitet, ein
// erneut angelegtes Notizbuch mit demselben Namen landet also wieder auf
// demselben Pfad und "erbt" dessen komplette Vorgänger-Historie). Statt das
// über den Dateiinhalt zu erraten, kontrolliert die App die relevanten
// Commit-Botschaften selbst und markiert damit ihre eigenen Grenzen:
// "Notizbuch „X“ angelegt" (App.jsx#createNotebook) beginnt eine neue
// Inkarnation INKLUSIVE dieses Commits (die Anlage gehört noch dazu, alles
// Ältere ist Vorgänger); "Notizbuch „X“ gelöscht" (App.jsx#deleteNotebook)
// beendet die VORHERIGE Inkarnation EXKLUSIVE dieses Commits (der
// Lösch-Commit selbst gehört noch zum Vorgänger, nicht zur neuen). Von
// NEU nach ALT gelesen gewinnt der ERSTE Treffer eines der beiden Muster.
// "Notizbuch umbenannt: „A“ → „B“" (renameNotebook) committet auf DENSELBEN
// Pfad und ist bewusst KEINE Grenze, sondern eine normale Version – die
// Anlage-Grenze bleibt dahinter (älter) weiterhin sichtbar, auch wenn der
// Name beim Anlegen ein anderer war (deshalb .* statt eines konkreten
// Namens im Muster – und bewusst NICHT [^“]*: der Notizbuchname selbst darf
// typografische Anführungszeichen enthalten, z. B. „Zitate „Goethe““; ein
// nicht-gieriges [^“]* könnte einen solchen Namen nicht überspannen und die
// Grenze bliebe für genau diese Notizbücher dauerhaft unerkannt, Review-Fix
// 🔵 v7.51). Die Lösch-Suffixe ("… gelöscht: Wissensdatei entfernt"
// / "… gelöscht: Icon entfernt", App.jsx#deleteNotebook) committen auf
// ANDEREN Pfaden (bilder/wissen-Dateien), tauchen hier also ohnehin nicht
// auf – die Muster sind trotzdem mit ^…$ verankert, damit sie niemals als
// Teilstring-Treffer durchrutschen könnten. Kein Treffer: Liste unverändert
// (z. B. die Root-Wissensbasis, die nie über diese Botschaften angelegt/
// gelöscht wird, oder eine Grenze, die jenseits der abgefragten Seite liegt
// – siehe ghCommitMeta-Fallback unten).
const RE_NB_CREATED = /^Notizbuch „.*“ angelegt$/;
const RE_NB_DELETED = /^Notizbuch „.*“ gelöscht$/;

export function truncateToCurrentIncarnation(commits) {
  for (let i = 0; i < commits.length; i++) {
    const msg = commits[i].msg || "";
    if (RE_NB_CREATED.test(msg)) return commits.slice(0, i + 1); // inklusive
    if (RE_NB_DELETED.test(msg)) return commits.slice(0, i); // exklusive
  }
  return commits.slice();
}

// Anzahl der Commits einer Datei + Zeitstempel des jüngsten.
// v7.51: EIN Request mit per_page=100, durch truncateToCurrentIncarnation
// geschnitten (siehe dort). Wurde eine Grenze gefunden ODER kamen weniger
// als 100 Einträge (die Rohliste ist dann ohnehin vollständig): count/lastTs
// stehen direkt fest. "Grenze gefunden" heißt dabei: die geschnittene Liste
// ist KÜRZER als die Rohliste ODER ihr ältester Eintrag ist selbst der
// Anlage-Commit (inklusiver Schnitt EXAKT an Position 100 kürzt nichts,
// die Grenze war aber sichtbar – ohne diese Zusatzprüfung fiele genau
// dieser Randfall fälschlich in den Fallback und zeigte wieder die
// Gesamtzahl inkl. Vorgänger, Review-Fix 🔵 v7.51). Der seltene Rest –
// exakt 100 Treffer UND KEINE erkennbare Grenze (>100 Versionen der
// aktuellen Inkarnation, oder eine sehr alte Datei von vor diesem Fix
// ohne Grenz-Commit) – fällt zurück auf
// den bisherigen Link-Header-Trick (separater per_page=1-Request), damit
// dieser Fall wenigstens die korrekte GESAMT-Anzahl zeigt statt fälschlich
// "100".
export async function ghCommitMeta(cfg, path) {
  const url =
    `${GH_API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}` +
    `/commits?path=${encodeURIComponent(path)}&per_page=100`;
  const res = await ghFetch(url, { headers: baseHeaders(cfg) });
  if (!res.ok) throw errorFor(res);
  const data = await res.json();
  if (!Array.isArray(data) || !data.length) return { count: 0, lastTs: null };
  const list = data.map((c) => ({
    msg: ((c.commit && c.commit.message) || "").split("\n")[0],
    ts: new Date((c.commit && c.commit.committer && c.commit.committer.date) || 0).getTime(),
  }));
  const truncated = truncateToCurrentIncarnation(list);
  if (truncated.length < list.length || list.length < 100
      || RE_NB_CREATED.test(truncated[truncated.length - 1].msg)) {
    return { count: truncated.length, lastTs: truncated[0] ? truncated[0].ts : null };
  }
  // Fallback: exakt 100 Einträge, keine Grenze gefunden – lastTs steht
  // trotzdem bereits fest (jüngster Commit, unabhängig vom Grenzfund), nur
  // die genaue Gesamtzahl braucht den zweiten Request.
  const legacyUrl =
    `${GH_API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}` +
    `/commits?path=${encodeURIComponent(path)}&per_page=1`;
  const legacyRes = await ghFetch(legacyUrl, { headers: baseHeaders(cfg) });
  if (!legacyRes.ok) throw errorFor(legacyRes);
  let count = 100;
  const link = legacyRes.headers.get("Link") || "";
  const m = /[?&]page=(\d+)>;\s*rel="last"/.exec(link);
  if (m) count = parseInt(m[1], 10);
  return { count, lastTs: list[0].ts };
}

/* --- Verbindungscheck für den Settings-Dialog --- */

export async function ghCheckRepo(cfg) {
  const res = await ghFetch(
    `${GH_API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
    { headers: baseHeaders(cfg) }
  );
  if (!res.ok) throw errorFor(res);
  return true;
}
