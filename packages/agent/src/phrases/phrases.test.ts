// The phrases Dipper settles without the AI model (concept/agent-runtime.md#phrases): an exact
// match after trimming, lowercasing, and dropping trailing punctuation, and nothing looser.
import { describe, expect, it } from "bun:test";
import { checkPhrases, matchPhrase, PHRASES, type Phrase } from "./phrases.ts";

describe("matching a phrase", () => {
  it("knows dark mode, light mode, and opening Settings", () => {
    expect(matchPhrase("dark mode")).toMatchObject({
      command: "view.set",
      input: { mode: "dark" },
      reply: "Switched to dark mode.",
    });
    expect(matchPhrase("light mode")).toMatchObject({
      command: "view.set",
      input: { mode: "light" },
      reply: "Switched to light mode.",
    });
    expect(matchPhrase("open settings")).toMatchObject({
      command: "view.open",
      input: { page: "settings" },
      reply: "Opened Settings.",
    });
  });

  it("ignores case, the spaces around it, and punctuation at the end", () => {
    expect(matchPhrase("  Dark Mode!  ")?.input).toEqual({ mode: "dark" });
    expect(matchPhrase("Open Settings.")?.input).toEqual({ page: "settings" });
    expect(matchPhrase("light mode?!")?.input).toEqual({ mode: "light" });
  });

  it("matches nothing else, even close", () => {
    for (const text of [
      "",
      "dark",
      "dark mode please",
      "switch to dark mode",
      "go to settings",
      "is dark mode on?",
      "what is dark mode",
      "open settings and switch to dark mode",
      "open settngs",
      "dark-mode",
      "open apps",
    ]) {
      expect(matchPhrase(text)).toBeUndefined();
    }
  });
});

describe("the phrases", () => {
  it("each run a command that only reads, so none skips asking the person", () => {
    expect(() => {
      checkPhrases();
    }).not.toThrow();
    const write: Phrase = {
      phrases: ["rename it"],
      command: "app.set",
      input: {},
      reply: "Renamed.",
    };
    expect(() => {
      checkPhrases([...PHRASES, write]);
    }).toThrow(/app\.set/);
  });

  it("name each phrase once, written as it is matched", () => {
    const all = PHRASES.flatMap(({ phrases }) => phrases);
    expect(new Set(all).size).toBe(all.length);
    for (const phrase of all) {
      expect(matchPhrase(phrase)).toBeDefined();
    }
  });
});
