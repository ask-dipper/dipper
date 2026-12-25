// Keep browser preferences local and require all storage keys to be listed.
import { describe, expect, it } from "bun:test";
import { readStyleSource as read, styleSources } from "../test/client/style-sources.ts";
import { KEPT } from "./client/browser/stored.ts";

/** The one module that reads and writes the browser's storage. */
const STORE = "ui/src/client/browser/stored.ts";

/** A place a browser keeps a value past the page: storage, IndexedDB, or a cookie. */
const KEEPS = /\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\s*\.\s*cookie\b/;

/** The text without its comments, which may name storage freely. */
const code = (text: string): string =>
  text.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/(^|\s)\/\/.*$/gm, "");

/** The web app's own code: no tests or stories. */
const clientFiles = (): string[] =>
  styleSources().filter((file) => file.startsWith("ui/src/") && /(?<!\.stories)\.tsx?$/.test(file));

describe("what the browser keeps", () => {
  it("is kept only by stored.ts, under a key KEPT lists", () => {
    const others = clientFiles().filter((file) => file !== STORE && KEEPS.test(code(read(file))));
    expect(
      others,
      "These keep something in the browser themselves. Use readKept and writeKept from client/browser/stored.ts, and add the key to KEPT with a description.",
    ).toEqual([]);
  });

  it("finds storage a file reaches for, and not storage a comment names", () => {
    expect(KEEPS.test(code('window.localStorage.setItem("density", next);'))).toBe(true);
    expect(KEEPS.test(code("document.cookie = `density=${next}`;"))).toBe(true);
    expect(KEEPS.test(code("// Kept in localStorage.\nconst a = 1; /* sessionStorage */"))).toBe(
      false,
    );
  });

  it("reads only listed keys before the first paint", () => {
    const keys = [...read("ui/index.html").matchAll(/localStorage\.getItem\("([^"]+)"\)/g)].map(
      ([, key]) => key,
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => key === undefined || !(key in KEPT))).toEqual([]);
  });
});
