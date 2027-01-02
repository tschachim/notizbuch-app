// Häkchen als ABSICHT statt als Volltext (v7.65, DECISIONS #147).
//
// Ein Klick merkt sich, WELCHE Zeile welchen Zustand bekommen soll. Angewendet
// wird das erst auf den Text, der dann gerade gilt – nie wird ein beim Klick
// gebauter Gesamttext gespeichert. Rein (kein React, kein Netz).
import { TASK_RE } from "./markdown.jsx";

// Zeilennummern aller Checklisten-Zeilen mit genau diesem Inhalt (ohne Kästchen).
function linesWithContent(lines, content) {
  const hits = [];
  lines.forEach((line, i) => {
    const m = TASK_RE.exec(line);
    if (m && m[4].trim() === content) hits.push(i);
  });
  return hits;
}

// Absicht aus dem Text, auf den der Nutzer geklickt hat. null = keine Checklisten-Zeile.
export function taskIntent(text, lineIdx, checked) {
  const lines = String(text).split("\n");
  const m = TASK_RE.exec(lines[lineIdx] || "");
  if (!m) return null;
  const content = m[4].trim();
  const twins = linesWithContent(lines, content);
  return { line: lineIdx, content, checked: !!checked, nth: twins.indexOf(lineIdx), total: twins.length };
}

// Liefert den Text mit gesetztem Zustand, UNVERÄNDERT denselben Text, wenn der
// Zustand schon stimmt, und null, wenn die Zeile nicht sicher zu finden ist:
// – eindeutiger Punkt: die Zeile an der Nummer, sonst die einzige mit gleichem Inhalt;
// – gleichlautende Punkte: derselbe in der Reihenfolge, nur solange ihre Anzahl
//   stimmt (die Zeilennummer allein träfe nach einer Einfügung den Nachbarn).
export function applyTaskIntent(text, intent) {
  const lines = String(text).split("\n");
  const hits = linesWithContent(lines, intent.content);
  let idx;
  if (intent.total > 1) idx = hits.length === intent.total ? hits[intent.nth] : undefined;
  else if (hits.includes(intent.line)) idx = intent.line;
  else if (hits.length === 1) idx = hits[0];
  if (idx === undefined) return null;
  const m = TASK_RE.exec(lines[idx]);
  if ((m[2] !== " ") === intent.checked) return text;
  lines[idx] = m[1] + (intent.checked ? "x" : " ") + m[3] + m[4];
  return lines.join("\n");
}

// Alle wartenden Absichten in Klickreihenfolge; nicht anwendbare bleiben außen
// vor (über sie entscheidet erst das Speichern, dort mit Hinweis).
export function applyTaskIntents(text, intents) {
  return (intents || []).reduce((cur, intent) => applyTaskIntent(cur, intent) ?? cur, text);
}

export function taskCommitMessage(content, checked) {
  const label = String(content).replace(/<[^>]+>/g, "").replace(/[*_~`]/g, "").trim().slice(0, 40);
  return (checked ? "Erledigt: " : "Wieder offen: ") + (label || "Aufgabe");
}
