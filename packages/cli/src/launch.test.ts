import { expect, test } from "bun:test";
import { needsStack } from "./arguments.ts";

test("the stack launcher loads without the command registry", async () => {
  await import("./launch.ts");
  expect(Object.hasOwn(require.cache, require.resolve("@dipper/core"))).toBe(false);
});

test("only help scoped to a person needs stack settings", () => {
  expect(needsStack([])).toBe(false);
  expect(needsStack(["help", "query.run"])).toBe(false);
  expect(needsStack(["validate", "--help"])).toBe(false);
  expect(needsStack(["help", "query.run", "--as", "sam@acme.com"])).toBe(true);
  expect(needsStack(["--as", "sam@acme.com", "query.run", "-h"])).toBe(true);
});

test("version, parse errors and unsupported JSON output can skip stack setup", () => {
  expect(needsStack(["--version"])).toBe(false);
  expect(needsStack(["query.run", "--as"])).toBe(false);
  expect(needsStack(["help", "--as", "sam@acme.com", "--json"])).toBe(false);
  for (const command of ["validate", "feedback-review"]) {
    expect(needsStack([command, "--json"])).toBe(false);
    expect(needsStack([command])).toBe(true);
  }
  expect(needsStack(["--json", "query.run"])).toBe(true);
  expect(needsStack(["mcp", "--as", "sam@acme.com"])).toBe(true);
});
