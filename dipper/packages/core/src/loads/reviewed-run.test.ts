// The guard on a deletion that can't be undone: whose preview it was, and how long ago it ended.
import { expect, test } from "bun:test";
import { testContext } from "../test/context.ts";
import { removedRows, reviewedByCaller } from "./reviewed-run.ts";
import type { OneRun } from "./run-reader.ts";

const ME = "omar@acme.com";
const context = testContext({
  cube: { apiUrl: "http://localhost:1", secret: "test" },
  repoDir: "/nowhere",
  person: { email: ME, role: "developer", groups: [], admin: false, support: false },
});

const MINUTE = 60_000;

/** A run that ended this many milliseconds ago. */
const ended = (ago: number, run: Partial<OneRun> = {}): OneRun => ({
  id: "preview",
  job: "source_table_empty",
  status: "succeeded",
  startedBy: ME,
  queuedAt: "2026-01-01T00:00:00.000Z",
  endedAt: new Date(context.now().getTime() - ago).toISOString(),
  ...run,
});

test("a preview stands for 15 minutes", () => {
  expect(reviewedByCaller(context, ended(15 * MINUTE), "preview")).toBe(true);
  expect(reviewedByCaller(context, ended(15 * MINUTE + 1), "preview")).toBe(false);
  expect(reviewedByCaller(context, ended(-1), "preview")).toBe(false);
  const { endedAt: _endedAt, ...going } = ended(0);
  expect(reviewedByCaller(context, going, "preview")).toBe(false);
});

test("only the caller's own preview counts", () => {
  expect(reviewedByCaller(context, ended(0, { startedBy: "sam@acme.com" }), "preview")).toBe(false);
  expect(reviewedByCaller(context, ended(0), "apply")).toBe(false);
  expect(reviewedByCaller(context, ended(0), undefined)).toBe(false);
});

test("counts only whole numbers of removed rows that are exact", () => {
  const fields = {
    "removed:items": "3",
    "removed:tags": "many",
    "removed:logs": "9007199254740993",
    source: "4",
  };
  expect(removedRows(fields)).toEqual({ items: 3 });
});
