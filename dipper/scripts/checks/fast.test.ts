import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { fastChecks } from "./fast.ts";
import { packageScripts, ROOT } from "./files.ts";

const HEAVY = ["check:lint", "check:types", "check:test", "check:py-test"];

test("runs every check except the heavy ones, so a new check is included", () => {
  expect(fastChecks(["dipper", "check", "check-fast", ...HEAVY, "check:format", "check:new"])).toBe(
    "/^check:(format|new)$/",
  );
});

test("keeps a check whose name only starts like a heavy one", () => {
  expect(fastChecks([...HEAVY, "check:test-files", "check:py-types"])).toBe(
    "/^check:(test-files|py-types)$/",
  );
});

test("fails when a heavy check is renamed, instead of running it as a light one", () => {
  expect(() => fastChecks(["check:eslint", "check:types", "check:test", "check:py-test"])).toThrow(
    "check:lint is listed as a heavy check, but package.json has no such script.",
  );
});

test("covers new commands' words, so the push hook stops one without them", () => {
  expect("check:command-words").toMatch(new RegExp(fastChecks(packageScripts()).slice(1, -1)));
});

test("the tests package.json names exist, since Bun skips a missing one without failing", () => {
  const files = readFileSync(resolve(ROOT, "package.json"), "utf8").match(/\.\/\S+\.test\.tsx?/g);
  expect(files).not.toBeNull();
  expect(files?.filter((file) => !existsSync(resolve(ROOT, file)))).toEqual([]);
});
