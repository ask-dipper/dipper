// What a step reads as in the chat.
import { expect, it } from "bun:test";
import { activityLines, workingText } from "./steps.ts";

it("names the MCP server's tool a step called, and counts each tool by itself", () => {
  const step = (tool: string) => ({ tool: "mcp.call", ok: true, mcp: { server: "gorgias", tool } });
  expect(
    activityLines([step("list_tags"), step("get_ticket"), step("list_tags")], "technical"),
  ).toEqual(["Used list_tags from gorgias · twice", "Used get_ticket from gorgias"]);
  expect(workingText(step("list_tags"), "technical")).toBe("Using list_tags from gorgias…");
  expect(activityLines([{ tool: "mcp.call", ok: false }], "technical")).toEqual([
    "Used an MCP server's tool · didn't work",
  ]);
});

it("says a name lookup in plain words", () => {
  const step = { tool: "subject.resolve", ok: true };
  expect(activityLines([step], "technical")).toEqual(["Looked up what a name refers to"]);
  expect(workingText(step, "technical")).toBe("Looking up what a name refers to…");
});

it("tells a search of what people wrote from opening one, and still names old recall steps", () => {
  const line = (tool: string) => activityLines([{ tool, ok: true }], "plain")[0];
  expect(line("context.search")).toBe("Searched what people wrote");
  expect(line("context.get")).toBe("Opened something people wrote");
  expect(line("recall")).toBe("Gathered what people wrote about this");
});

it("says it in everyday words to someone who isn't technical", () => {
  const steps = [
    { tool: "dbt.draft", ok: true },
    { tool: "mcp.call", ok: false },
  ];
  expect(activityLines(steps, "plain")).toEqual([
    "Saved a table's draft",
    "Used a connected tool · didn't work",
  ]);
  expect(activityLines(steps, "engineer")).toEqual([
    "Saved a dbt model's draft",
    "Used an MCP server's tool · didn't work",
  ]);
});
