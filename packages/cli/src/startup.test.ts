import { expect, test, vi } from "bun:test";

test("ordinary commands do not start up the MCP server", async () => {
  const { main } = await import("./cli.ts");
  const out = vi.fn();
  expect(await main(["--help"], { out, err: vi.fn() })).toBe(0);
  expect(out).toHaveBeenCalled();
  expect(Object.hasOwn(require.cache, require.resolve("@dipper/mcp-server"))).toBe(false);
});
