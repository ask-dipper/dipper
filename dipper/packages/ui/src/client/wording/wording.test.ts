// Every screen's texts keep to their level: no jargon in a plain one, and every level of a critical
// one written out. A new file in this folder is checked without being listed.
import { wordingProblems, type Wording } from "@dipper/wording";
import { expect, it } from "bun:test";
import { globSync } from "node:fs";

function isWording(value: unknown): value is Wording<unknown> {
  return typeof value === "object" && value !== null && "definition" in value && "at" in value;
}

const files = globSync("*.ts", { cwd: import.meta.dirname }).filter(
  (name) => !name.endsWith(".test.ts"),
);

it.each(files)("%s keeps to its levels", async (name) => {
  const screen: unknown = await import(`./${name}`);
  const texts =
    typeof screen === "object" && screen !== null ? Object.values(screen).filter(isWording) : [];
  expect(texts.length).toBeGreaterThan(0);
  expect(texts.flatMap((each) => wordingProblems(each))).toEqual([]);
});
