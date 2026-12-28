import { expect, it } from "bun:test";
import { parseReleaseNotes } from "./notes.ts";

it("splits bullet entries, flags breaking changes, and strips 'Upgrade step: none.'", () => {
  const markdown = [
    "- Breaking: `stack.get` returns an object under `dipper`. Upgrade step: update scripts that read `dipper` as a string.",
    "- Adds a faster chart loader. Upgrade step: none.",
    "- Supports adopting copied history. Upgrade step: upgrade Dipper Connectors to 11.0.0.",
    "- Plain bullet with no upgrade step note.",
  ].join("\n");

  expect(parseReleaseNotes(markdown)).toEqual([
    {
      text: "`stack.get` returns an object under `dipper`.",
      breaking: true,
      upgradeStep: "update scripts that read `dipper` as a string.",
    },
    {
      text: "Adds a faster chart loader.",
      breaking: false,
    },
    {
      text: "Supports adopting copied history.",
      breaking: false,
      upgradeStep: "upgrade Dipper Connectors to 11.0.0.",
    },
    {
      text: "Plain bullet with no upgrade step note.",
      breaking: false,
    },
  ]);
});

it("handles multiline bullets and empty notes", () => {
  expect(parseReleaseNotes("")).toEqual([]);
  expect(parseReleaseNotes("- First line\n  continues here.\n  Upgrade\n  step: none.")).toEqual([
    { text: "First line\n  continues here.", breaking: false },
  ]);
});
