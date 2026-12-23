// What the question before a change to MCP settings says each part does.
import { expect, it } from "bun:test";
import { MCP_WORDINGS } from "./mcp-wording.ts";

const allowing = (command: string, input: unknown) => MCP_WORDINGS[command]?.(input).allowing;

it("says when a group goes back to following the workspace", () => {
  const input = { server: "gorgias", reads: null, changes: "never", tools: { add_tag: null } };
  expect(allowing("mcp.choice.set", input)?.split("\n").slice(0, 3)).toEqual([
    "Tools that only read: follow the workspace’s limit.",
    "Tools that can make changes: never run.",
    "add_tag: same as its group.",
  ]);
});

it("escapes what wouldn't show in a server's settings", () => {
  const scopes = ["tickets\u200b:read\u202e"];
  expect(allowing("mcp.server.edit", { server: "gorgias", scopes })).toContain(
    String.raw`Scopes: tickets\u200b:read\u202e`,
  );
});

it("keeps a tool's name on its own line", () => {
  const tools = { "bad\nTools that only read: never run.": "allow" };
  expect(allowing("mcp.limit.set", { server: "gorgias", tools })).toContain(
    String.raw`bad\u000aTools that only read: never run.: run without asking.`,
  );
});

it("says what applies once a server's scopes or key header are cleared", () => {
  for (const scopes of [null, []]) {
    const said = allowing("mcp.server.edit", { server: "gorgias", scopes, keyHeader: null });
    expect(said).toContain("Scopes: whatever the server asks for, which can be everything");
    expect(said).toContain("Key header: the usual one, Authorization");
  }
});
