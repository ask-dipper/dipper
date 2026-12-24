import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { entries, entryFiles, entryProblems, isEntryPath, pendingSection } from "./changes.ts";
import { tempFolder } from "../test/temp-folder.ts";

const PLAIN = "- Charts load faster.\n  Upgrade step: none.";
const BREAKING = "- Breaking: `query.run` takes `measures` only. Upgrade step: rename `metrics`.";

it("reads the folder's files by name, without its guide", async () => {
  const root = await tempFolder();
  mkdirSync(join(root, "changes"));
  mkdirSync(join(root, "changes", "sub"));
  for (const name of ["README.md", ".DS_Store", "b.md", "a.md"]) {
    writeFileSync(join(root, "changes", name), `${name}\n`);
  }
  expect(entryFiles(root)).toEqual([
    { path: "changes/a.md", text: "a.md\n" },
    { path: "changes/b.md", text: "b.md\n" },
    { path: "changes/sub", text: "" },
  ]);
  expect(isEntryPath("changes/README.md")).toBe(false);
  expect(isEntryPath("docs/changes/a.md")).toBe(false);
});

it("splits a section into its bullets, keeping their wrapped lines", () => {
  expect(entries(`${PLAIN}\n\n${BREAKING}`)).toEqual([PLAIN.slice(2), BREAKING.slice(2)]);
});

describe("pendingSection", () => {
  it("puts breaking entries first and otherwise keeps the files' order", () => {
    const files = [
      { path: "changes/a.md", text: `${PLAIN}\n` },
      { path: "changes/b.md", text: `- Last. Upgrade step: none.\n${BREAKING}\n` },
    ];
    expect(pendingSection(files)).toBe(`${BREAKING}\n${PLAIN}\n- Last. Upgrade step: none.`);
    expect(pendingSection([])).toBe("");
  });

  it("moves links up a folder, to where the changelog is", () => {
    const text = "- See [a](../docs/a.md), [b](../../connectors/b.md) and [c](https://c.com/../d).";
    expect(pendingSection([{ path: "changes/a.md", text }])).toBe(
      "- See [a](docs/a.md), [b](../connectors/b.md) and [c](https://c.com/../d).",
    );
  });
});

describe("entryProblems", () => {
  it("passes one or more bullets that name their upgrade steps", () => {
    const text = `${BREAKING}\n${PLAIN}\n`;
    expect(entryProblems({ path: "changes/faster-charts.md", text })).toEqual([]);
  });

  it.each([
    ["changes/Faster Charts.md", PLAIN, /isn't an entry/u],
    ["changes/sub", "", /isn't an entry/u],
    ["changes/notes.txt", PLAIN, /isn't an entry/u],
    ["changes/a.md", "", /holds only bullets/u],
    ["changes/a.md", "Charts load faster. Upgrade step: none.", /holds only bullets/u],
    ["changes/a.md", `${PLAIN}\n\n## 1.0.0\n`, /no headings/u],
    ["changes/a.md", `${PLAIN}\n* Breaking: gone. Upgrade step: none.\n`, /holds only bullets/u],
    ["changes/a.md", `${PLAIN}\n\nMore text.\n`, /holds only bullets/u],
    ["changes/a.md", `${PLAIN}\n- Tables too.\n`, /no upgrade step: "Tables too\."/u],
    ["changes/a.md", "- Charts. Upgrade step:\n", /no upgrade step/u],
  ])("refuses %s holding %j", (path, text, problem) => {
    expect(entryProblems({ path, text }).join("\n")).toMatch(problem);
  });
});
