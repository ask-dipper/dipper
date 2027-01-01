import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { parse } from "yaml";
import { REPO, repoFiles } from "./files.ts";
import { shares, STACK_GROUPS, stackTests } from "./run-tests.ts";

test("the CI matrix runs every local stack file exactly once", () => {
  const files = repoFiles();
  const workflow: unknown = parse(
    readFileSync(resolve(REPO, ".github/workflows/stack.yml"), "utf8"),
  );
  expect(workflow).toMatchObject({
    jobs: { stack: { strategy: { matrix: { group: STACK_GROUPS }, "fail-fast": false } } },
  });
  const local = stackTests(files);
  const selected = STACK_GROUPS.flatMap((group) => {
    const { stack, writes } = stackTests(files, group);
    expect(stack.length + writes.length).toBeGreaterThan(0);
    return [...stack, ...writes];
  });
  expect(selected.sort()).toEqual([...local.stack, ...local.writes].sort());
});

test("new files default to readers and writers stay serial even under a browser path", () => {
  const browser = "scripts/browser/new.stack.test.ts";
  const hosted = "packages/server/src/export-hosted.stack.test.ts";
  const port = "packages/core/src/commands/cube-portability.stack.test.ts";
  const reader = "packages/core/src/new.stack.test.ts";
  const writer = "scripts/browser/new-writes.stack.test.ts";
  const files = [browser, writer, hosted, port, reader, "scripts/task.test.ts"];
  const inKind = (kind: string) => {
    const groups = STACK_GROUPS.filter((group) => group.startsWith(kind)).map((group) =>
      stackTests(files, group),
    );
    return {
      stack: groups.flatMap(({ stack }) => stack).toSorted(),
      writes: groups.flatMap(({ writes }) => writes),
    };
  };
  expect(inKind("browser")).toEqual({ stack: [hosted, browser], writes: [] });
  expect(inKind("readers")).toEqual({ stack: [port, reader], writes: [] });
  expect(inKind("writers")).toEqual({ stack: [], writes: [writer] });
  expect(stackTests(files)).toEqual({ stack: [browser, hosted, port, reader], writes: [writer] });
  for (const group of ["typo", "browser", "browser-0", "browser-4"]) {
    expect(() => stackTests(files, group)).toThrow("Unknown stack test group");
  }
});

test("every file goes to one runner, and the slowest are kept apart", () => {
  const ms: Record<string, number> = { a: 1, b: 9, c: 2, d: 8, e: 3 };
  expect(shares(Object.keys(ms), 2, (file) => ms[file] ?? 0)).toEqual([
    ["b", "c", "a"],
    ["d", "e"],
  ]);
  expect(shares(["b", "a", "c"], 2)).toEqual([["a", "c"], ["b"]]);
  expect(shares(["a"], 3)).toEqual([["a"], [], []]);
});
