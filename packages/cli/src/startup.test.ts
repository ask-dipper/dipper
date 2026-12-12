import { expect, test, vi } from "vitest";

const loaded = vi.hoisted(() => ({ commands: false, mcp: false }));

vi.mock(import("@dipper/core"), async (original) => {
  loaded.commands = true;
  return original();
});
vi.mock(import("@dipper/mcp-server"), async (original) => {
  loaded.mcp = true;
  return original();
});

test("the stack launcher loads without the command registry", async () => {
  await import("./launch.ts");
  expect(loaded.commands).toBe(false);
});

test("ordinary commands do not start up the MCP server", async () => {
  const { main } = await import("./cli.ts");
  const out = vi.fn();
  expect(await main(["--help"], { out, err: vi.fn() })).toBe(0);
  expect(out).toHaveBeenCalled();
  expect(loaded.mcp).toBe(false);
});
