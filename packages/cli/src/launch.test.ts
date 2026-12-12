import { expect, test } from "bun:test";

test("the stack launcher loads without the command registry", async () => {
  await import("./launch.ts");
  expect(Object.hasOwn(require.cache, require.resolve("@dipper/core"))).toBe(false);
});
