import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { repoFiles, ROOT } from "./checks/files.ts";

test("every stack runs one Cube image, pinned to its content", () => {
  const images = repoFiles()
    .filter((path) => /^(?:compose\.yaml$|stack\/|scripts\/)/.test(path))
    .flatMap((path) => [
      ...readFileSync(resolve(ROOT, path), "utf8").matchAll(/cubejs\/cube:[\w.@:-]+/g),
    ])
    .map(([image]) => image);
  expect(new Set(images).size).toBe(1);
  expect(images[0]).toMatch(/^cubejs\/cube:v[\d.]+@sha256:[0-9a-f]{64}$/);
});
