import { expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ loaded: false }));
vi.mock(import("@duckdb/node-api"), async (original) => {
  database.loaded = true;
  return original();
});

it("can list commands without loading the native database", async () => {
  const { commands } = await import("../index.ts");
  expect(commands.length).toBeGreaterThan(0);
  expect(database.loaded).toBe(false);
});
