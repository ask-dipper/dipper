import { expect, it } from "bun:test";

it("can list commands without loading the native database", async () => {
  const { commands } = await import("../index.ts");
  expect(commands.length).toBeGreaterThan(0);
  expect(Object.hasOwn(require.cache, require.resolve("@duckdb/node-api"))).toBe(false);
});
