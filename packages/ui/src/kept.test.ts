// What the page lets a person set, a command sets too (concept/settings.md), so the agent is never
// asked for a change only the page can make. Everything else the web app changes already goes
// through a command, so what a browser keeps is where the page could get ahead. This fails when
// code keeps something outside client/browser/stored.ts, or under a key whose entry in KEPT names
// no command the agent can run and gives no reason.
import { readdirSync, readFileSync } from "node:fs";
import { commandsOn } from "@dipper/core";
import { describe, expect, it } from "vitest";
import { KEPT } from "./client/browser/stored.ts";

const PACKAGE = new URL("..", import.meta.url).pathname;

/** The one module that reads and writes the browser's storage. */
const STORE = "src/client/browser/stored.ts";

/** A place a browser keeps a value past the page: storage, IndexedDB, or a cookie. */
const KEEPS = /\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\s*\.\s*cookie\b/;

/** The text without its comments, which may name storage freely. */
const code = (text: string): string =>
  text.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/(^|\s)\/\/.*$/gm, "");

const read = (file: string): string => readFileSync(`${PACKAGE}/${file}`, "utf8");

/** The web app's own source, as paths from the package's folder: no tests, stories, or server. */
function clientFiles(): string[] {
  return readdirSync(`${PACKAGE}/src`, { recursive: true, encoding: "utf8" })
    .map((file) => `src/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.tsx?$/.test(file) && !/\.(?:test|stories)\.tsx?$/.test(file))
    .filter((file) => !file.startsWith("src/server/"))
    .toSorted();
}

describe("what the browser keeps", () => {
  it("is kept only by stored.ts, under a key KEPT lists", () => {
    const others = clientFiles().filter((file) => file !== STORE && KEEPS.test(code(read(file))));
    expect(
      others,
      "These keep something in the browser themselves. Use readKept and writeKept from client/browser/stored.ts, and add the key to KEPT with its command or the reason it needs none.",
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
    const keys = [...read("index.html").matchAll(/localStorage\.getItem\("([^"]+)"\)/g)].map(
      ([, key]) => key,
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => key === undefined || !(key in KEPT))).toEqual([]);
  });
});

describe("each key the browser keeps a value under", () => {
  const entries = Object.entries(KEPT).map(([key, parity]) => ({ key, ...parity }));

  it("names a command the agent can run, when it names one", () => {
    const runnable = new Set(commandsOn({ name: "chat" }).map(({ name }) => name));
    const named = entries.flatMap((entry) => ("command" in entry ? [entry.command] : []));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !runnable.has(name))).toEqual([]);
  });
});
