// What a tool call sends back, and the input schemas hosts read.
import { fixtureRepo, startFakeCube } from "@dipper/core";
import Type, { type TSchema } from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { call, closeServers, listen } from "./mcp-harness.ts";
import { toolResult } from "./result.ts";
import { commandTools, jsonSchema } from "./tools.ts";

const rows = { columns: [], rows: [], truncated: false };

describe("a tool's result", () => {
  it("says asOf is unknown as null, and leaves it out of a result that has none", () => {
    expect(toolResult({ ok: true, result: rows, asOf: null }).structuredContent).toStrictEqual({
      result: rows,
      asOf: null,
    });
    expect(toolResult({ ok: true, result: rows }).structuredContent).toStrictEqual({
      result: rows,
    });
  });
});

it("sends the chart its actual query context without changing a query's existing result", async () => {
  const cube = await startFakeCube();
  try {
    const repoDir = await fixtureRepo();
    cube.members.set("everyone", [
      { name: "orders.count", kind: "measure", type: "number" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
      { name: "orders.channel", kind: "dimension", type: "string" },
      { name: "orders.returning_customers", kind: "segment" },
    ]);
    const port = await listen({ repoDir, dataDir: repoDir, cube: cube.cube });
    const queryContext = {
      limit: 10,
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-03-01", "2026-03-31"] }],
      filters: [{ member: "orders.channel", operator: "equals", values: ["online"] }],
      segments: ["orders.returning_customers"],
    };
    const count = { type: "number", title: "Orders" };
    cube.replies.push({
      annotation: { measures: { "orders.count": count }, dimensions: {}, timeDimensions: {} },
      data: [{ "orders.count": 12 }],
    });
    const input = { measures: ["orders.count"], ...queryContext, sql: "SELECT * FROM result" };
    const response = await call({ port }, "/mcp?as=sam@acme.com", "tools/call", {
      name: "query",
      arguments: input,
    });
    expect(cube.queries.at(-1)).toMatchObject(queryContext);
    const content = {
      result: {
        columns: [{ name: "orders.count", ...count }],
        rows: [{ "orders.count": 12 }],
        truncated: false,
      },
      asOf: null,
    };
    expect(response.body).toMatchObject({
      result: {
        _meta: { queryContext: { ...queryContext, hasSql: true } },
        structuredContent: content,
      },
    });
    const TextReply = Type.Object({
      result: Type.Object({
        content: Type.Tuple([Type.Object({ type: Type.Literal("text"), text: Type.String() })]),
      }),
    });
    const { text } = Value.Parse(TextReply, response.body).result.content[0];
    expect(JSON.parse(text)).toEqual(content);
  } finally {
    closeServers();
    cube.close();
  }
});

describe("the table of command tools", () => {
  it("names only commands the MCP server offers, and fails at once on one it doesn't", () => {
    expect(commandTools().map(({ tool }) => tool)).toContain("list_apps");
    expect(() => commandTools([{ tool: "list_apps", command: "app.lsit" }])).toThrow(
      "The MCP tool list_apps names app.lsit, which the MCP server doesn't offer.",
    );
  });

  it("keeps every fixed tool's input schema compact, listing edit_app's ops by name", () => {
    for (const { tool, input } of commandTools()) {
      expect(JSON.stringify(input).length, `${tool} input schema size`).toBeLessThan(16 * 1024);
    }
    const editApp = commandTools().find(({ tool }) => tool === "edit_app");
    const serialized = JSON.stringify(editApp === undefined ? {} : editApp.input);
    expect(serialized.length).toBeLessThan(5 * 1024);
    expect(serialized).toContain("component.add");
    expect(serialized).toContain("command.describe");
  });
});

/** The schema as hosts read it. */
const hosted = (schema: TSchema) =>
  jsonSchema(schema)["~standard"].jsonSchema.input({ target: "draft-2020-12" });

describe("a tool's input schema", () => {
  it("is in JSON Schema 2020-12, with a tuple's list under prefixItems", () => {
    const schema = Type.Object({ pair: Type.Tuple([Type.String(), Type.Number()]) });
    expect(hosted(schema)).toStrictEqual({
      type: "object",
      required: ["pair"],
      properties: {
        pair: {
          type: "array",
          prefixItems: [{ type: "string" }, { type: "number" }],
          items: false,
          minItems: 2,
        },
      },
    });
  });
});
