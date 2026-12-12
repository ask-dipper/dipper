import { expect, test } from "bun:test";
import { typeProjects } from "./types.ts";

test("checks the repo's root, then each package with a tsconfig.json", () => {
  const hasConfig = (folder: string) => folder !== "packages/data-core";
  expect(typeProjects(["core", "data-core", "ui"], hasConfig)).toEqual([
    ".",
    "packages/core",
    "packages/ui",
  ]);
});
