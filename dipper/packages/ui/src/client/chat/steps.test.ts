// What a step reads as in the chat.
import { expect, it } from "bun:test";
import { activityLines, workingText } from "./steps.ts";

it("names the MCP server's tool a step called, and counts each tool by itself", () => {
  const step = (tool: string) => ({ tool: "mcp.call", ok: true, mcp: { server: "gorgias", tool } });
  expect(activityLines([step("list_tags"), step("get_ticket"), step("list_tags")])).toEqual([
    "Used list_tags from gorgias · twice",
    "Used get_ticket from gorgias",
  ]);
  expect(workingText(step("list_tags"))).toBe("Using list_tags from gorgias…");
  expect(activityLines([{ tool: "mcp.call", ok: false }])).toEqual([
    "Used an MCP server's tool · didn't work",
  ]);
});

it("says a name lookup in plain words", () => {
  const step = { tool: "subject.resolve", ok: true };
  expect(activityLines([step])).toEqual(["Looked up what a name refers to"]);
  expect(workingText(step)).toBe("Looking up what a name refers to…");
});
