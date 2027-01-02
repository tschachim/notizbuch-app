import { describe, it, expect } from "vitest";
import { taskIntent, applyTaskIntent, applyTaskIntents, taskCommitMessage } from "../src/lib/tasks.js";

const DOC = "# Buch\n\n## Liste\n\n- [ ] Eins\n- [ ] Zwei\n* [x] Drei\n";

describe("taskIntent", () => {
  it("merkt Zeile, Inhalt ohne Kästchen und neuen Zustand", () => {
    expect(taskIntent(DOC, 5, true)).toEqual({ line: 5, content: "Zwei", checked: true, nth: 0, total: 1 });
  });

  it("ist null bei einer Zeile ohne Kästchen und außerhalb des Texts", () => {
    expect(taskIntent(DOC, 2, true)).toBe(null);
    expect(taskIntent(DOC, 99, true)).toBe(null);
  });
});

describe("applyTaskIntent", () => {
  const zwei = taskIntent(DOC, 5, true);

  it("ändert genau die Zeile an der Nummer", () => {
    expect(applyTaskIntent(DOC, zwei)).toBe(DOC.replace("[ ] Zwei", "[x] Zwei"));
  });

  it("entfernt ein Häkchen und behält Einrückung und Aufzählungszeichen", () => {
    const text = "  * [X] Tief\n";
    expect(applyTaskIntent(text, taskIntent(text, 0, false))).toBe("  * [ ] Tief\n");
  });

  it("liefert denselben Text, wenn der Zustand schon stimmt (auch bei großem X)", () => {
    const text = "- [X] Eins\n";
    expect(applyTaskIntent(text, taskIntent(text, 0, true))).toBe(text);
  });

  it("findet die verschobene Zeile über den Inhalt", () => {
    const neu = DOC.replace("- [ ] Eins", "- [ ] Neu\n- [ ] Eins");
    expect(applyTaskIntent(neu, zwei)).toBe(neu.replace("[ ] Zwei", "[x] Zwei"));
  });

  it("ist null, wenn die Zeile gelöscht oder umformuliert wurde", () => {
    expect(applyTaskIntent(DOC.replace("- [ ] Zwei\n", ""), zwei)).toBe(null);
    expect(applyTaskIntent(DOC.replace("Zwei", "Zwei Liter"), zwei)).toBe(null);
  });

  it("ist null, wenn die verschobene Zeile mehrfach vorkommt", () => {
    // Auf der gemerkten Nummer steht jetzt „Eins“, „Zwei“ gibt es zweimal.
    const neu = DOC.replace("- [ ] Eins", "- [ ] Zwei\n- [ ] Eins");
    expect(applyTaskIntent(neu, zwei)).toBe(null);
  });

  it("trifft bei gleichlautenden Punkten denselben, auch nach einer Einfügung darüber", () => {
    const text = "- [ ] Brot\n- [ ] Brot\n";
    const zweites = taskIntent(text, 1, true);
    expect(applyTaskIntent(text, zweites)).toBe("- [ ] Brot\n- [x] Brot\n");
    // Zeile 1 ist jetzt das ERSTE Brot – die Nummer allein träfe den Falschen.
    expect(applyTaskIntent("- [ ] Obst\n" + text, zweites)).toBe("- [ ] Obst\n- [ ] Brot\n- [x] Brot\n");
  });

  it("ist null, wenn sich die Zahl gleichlautender Punkte geändert hat", () => {
    const zweites = taskIntent("- [ ] Brot\n- [ ] Brot\n", 1, true);
    expect(applyTaskIntent("- [ ] Brot\n", zweites)).toBe(null);
  });
});

describe("applyTaskIntents", () => {
  it("wendet in Klickreihenfolge an und überspringt nicht Anwendbares", () => {
    const intents = [
      taskIntent(DOC, 4, true),
      { line: 0, content: "gibt es nicht", checked: true, nth: 0, total: 1 },
      { ...taskIntent(DOC, 4, true), checked: false },
      taskIntent(DOC, 5, true),
    ];
    expect(applyTaskIntents(DOC, intents)).toBe(DOC.replace("[ ] Zwei", "[x] Zwei"));
    expect(applyTaskIntents(DOC, undefined)).toBe(DOC);
  });
});

describe("taskCommitMessage", () => {
  it("nutzt den Text ohne Markup, gekürzt auf 40 Zeichen", () => {
    expect(taskCommitMessage("**Fett** <u>unten</u>", true)).toBe("Erledigt: Fett unten");
    expect(taskCommitMessage("a".repeat(50), false)).toBe("Wieder offen: " + "a".repeat(40));
    expect(taskCommitMessage("", true)).toBe("Erledigt: Aufgabe");
  });
});
