import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { lastPass, runAndRecord } from "./last-pass.ts";

let dir = "";
let file = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "last-pass-"));
  file = join(dir, "cache", "check-passed");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("a passing run records the state the files were in when it started", () => {
  expect(runAndRecord(file, "state-a", ["true"])).toBe(0);
  expect(lastPass(file)).toBe("state-a");
});

test("a failing run returns its exit code and clears an earlier pass", () => {
  runAndRecord(file, "state-a", ["true"]);
  expect(runAndRecord(file, "state-a", ["sh", "-c", "exit 3"])).toBe(3);
  expect(lastPass(file)).toBeUndefined();
});

test("no pass is recorded before the first run", () => {
  expect(lastPass(file)).toBeUndefined();
});
