import { afterAll, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newerThan, readReleases } from "./releases.ts";

const folder = await mkdtemp(join(tmpdir(), "dipper-releases-"));
afterAll(async () => rm(folder, { recursive: true, force: true }));

const release = (version: string) => ({
  version,
  breaking: false,
  needsSteps: true,
  notes: "- No upgrade step.",
});
const [first, second, third] = [release("0.9.0"), release("0.10.0"), release("1.0.0")];
const changelog = { releases: [first, second, third], unreleased: "- Next." };

it("compares the pinned version with the changelog's", () => {
  expect(newerThan("nightly", changelog)).toEqual({
    pinned: "nightly",
    latest: "1.0.0",
    newer: [],
    unreleased: "- Next.",
  });
  expect(newerThan("1.0.0", changelog)).toEqual({ pinned: "1.0.0", latest: "1.0.0", newer: [] });
  expect(newerThan("0.9.0", changelog)).toEqual({
    pinned: "0.9.0",
    latest: "1.0.0",
    newer: [second, third],
  });
  expect(newerThan("0.8.0", changelog)).toBeUndefined();
});

it.each([
  ["- Rounds totals. Upgrade step: none.", false, false],
  ["- Adds a column. Upgrade step: none; the next load fills it.", false, false],
  ["- Rounds totals. Upgrade\n  step: none.", false, false],
  ["- Renames a tag. Upgrade\n  step: rename it in saved runs.", false, true],
  [
    "- Rounds totals. Upgrade step: none.\n- Drops a table. Upgrade step: load it again.",
    false,
    true,
  ],
  ["- Reads a setting. Upgrade step: none, unless a model names it.", false, true],
  ["- Moves state. Upgrade step: none beyond letting\n  its loads finish.", false, true],
  ["- Names no step.", false, true],
  ["- Breaking: `orders_load` is gone. Upgrade step: none.", true, true],
  ["", false, false],
])("says whether a release needs steps: %j", async (notes, breaking, needsSteps) => {
  const path = join(folder, "CHANGELOG.md");
  await writeFile(path, `# Changelog\n\n## 1.0.0\n\n${notes}\n`);
  expect((await readReleases(path))?.releases).toEqual([
    { version: "1.0.0", breaking, needsSteps, notes },
  ]);
});
