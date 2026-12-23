import { expect, test } from "bun:test";
import { typeProjects } from "./types.ts";

test("checks dipper/, then each package with a tsconfig.json", () => {
  const hasConfig = (folder: string) => folder !== "packages/data-core";
  expect(typeProjects(["core", "data-core", "ui"], hasConfig)).toEqual([
    ".",
    "packages/core",
    "packages/ui",
  ]);
});
