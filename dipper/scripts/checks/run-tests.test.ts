import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { parse } from "yaml";
import { REPO, repoFiles } from "./files.ts";
import { stackRun, stackTests } from "./run-tests.ts";

const groups = ["browser", "mixed", "writers"];

test("the CI matrix runs every local stack file exactly once", () => {
  const files = repoFiles();
  const workflow: unknown = parse(
    readFileSync(resolve(REPO, ".github/workflows/stack.yml"), "utf8"),
  );
  expect(workflow).toMatchObject({
    jobs: { stack: { strategy: { matrix: { group: groups }, "fail-fast": false } } },
  });
  const local = stackTests(files);
  const selected = groups.flatMap((group) => {
    const { stack, writes } = stackTests(files, group);
    expect(stack.length + writes.length).toBeGreaterThan(0);
    return [...stack, ...writes];
  });
  expect(selected.sort()).toEqual([...local.stack, ...local.writes].sort());
});

test("new files default to readers and writers stay serial even under a browser path", () => {
  const browser = "scripts/browser/new.stack.test.ts";
  const exportApp = "packages/server/src/export.stack.test.ts";
  const port = "packages/core/src/commands/cube-portability.stack.test.ts";
  const reader = "packages/core/src/new.stack.test.ts";
  const writer = "scripts/browser/new-writes.stack.test.ts";
  const cube = "packages/core/src/commands/cube-writes.stack.test.ts";
  const files = [browser, writer, exportApp, port, reader, cube, "scripts/task.test.ts"];
  expect(stackTests(files, "browser")).toEqual({ stack: [browser, exportApp], writes: [] });
  expect(stackTests(files, "mixed")).toEqual({ stack: [port, reader], writes: [cube] });
  expect(stackTests(files, "writers")).toEqual({ stack: [], writes: [writer] });
  expect(stackTests(files)).toEqual({
    stack: [browser, exportApp, port, reader],
    writes: [writer, cube],
  });
  expect(() => stackTests(files, "typo")).toThrow("Unknown stack test group");
});

test("setup follows the selected files, including Chromium writers and positionals", () => {
  const files = [
    "scripts/browser/chat.stack.test.ts",
    "scripts/browser/publish-writes.stack.test.ts",
    "packages/core/src/cube-writes.stack.test.ts",
  ];
  expect(stackRun(files, ["--group=browser"]).setup).toBe("browser");
  expect(stackRun(files, ["--only-failures", "--group", "writers"]).setup).toBe("browser");
  expect(stackRun(files, ["cube", "--group=writers"]).setup).toBe("services");
  expect(stackRun(files, []).setup).toBe("local");
  expect(() => stackRun(files, ["--group=mixed"])).toThrow("No matching stack tests");
});
