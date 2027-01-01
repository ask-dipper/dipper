// The logos SourceIcon draws, and the files they are in.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { LOGOS } from "./source-icon.tsx";

it("has a file for each logo, and no other", () => {
  const files = readdirSync(join(import.meta.dirname, "../../../public/logos"));
  expect(files.toSorted()).toEqual(LOGOS.map((name) => `${name}.png`));
});
