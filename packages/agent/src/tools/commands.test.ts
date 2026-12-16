// The query tool's compact declaration still has to accept nested filters.
import { commands, startFakeCube } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";

const web = { member: "sales.sales_channel", operator: "equals", values: ["web"] };
/** A query whose filters nest as deep as query.run takes them. */
const NESTED = {
  measures: ["sales.net_revenue"],
  filters: [{ or: [web, { and: [web, { or: [web] }] }] }],
};

describe("the query tool", () => {
  it("declares its filters one level deep, and still takes them nested", () => {
    const query = commands.find(({ name }) => name === "query.run");
    expect(query?.toolInput).toBeDefined();
    expect(JSON.stringify(query?.toolInput).length).toBeLessThan(4500);
    expect(Value.Check(query?.toolInput ?? {}, NESTED)).toBe(true);
    const wrong = { ...NESTED, filters: [{ neither: [web] }] };
    expect(Value.Check(query?.toolInput ?? {}, wrong)).toBe(false);
  });

  it("avoids repeating broken SQL for parallel periods and lets a corrected query run", async () => {
    const period = (dateRange: string) => ({
      measures: ["sales.net_revenue"],
      timeDimensions: [{ dimension: "sales.happened_at", dateRange }],
    });
    const dates = ["today", "yesterday", "last week"];
    const batch = dates.map((date, index) =>
      fauxToolCall(
        "query_run",
        { ...period(date), sql: "SELECT missing_column FROM result" },
        { id: `bad-${String(index)}` },
      ),
    );
    const before = shared.cube.queries.length;
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [
        fauxAssistantMessage(batch, { stopReason: "toolUse" }),
        fauxAssistantMessage(
          dates.map((date) => fauxToolCall("query_run", period(date), { id: date })),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Done."),
      ],
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.send(SAM, id, { text: "Compare revenue across periods" });
      await agent.idle(SAM, id);
      const reads = shared.cube.queries.slice(before);
      expect(reads).toHaveLength(4);
      for (const date of dates) {
        expect(reads.slice(1)).toContainEqual<unknown>(expect.objectContaining(period(date)));
      }
    } finally {
      await agent.close();
    }
  });

  it("still reads the other period when only one date is invalid", async () => {
    const cube = await startFakeCube();
    cube.members.set("everyone", [
      { name: "sales.net_revenue", kind: "measure" },
      { name: "sales.happened_at", kind: "dimension", type: "time" },
    ]);
    cube.replies.push(
      { status: 400, error: "Invalid date range" },
      {
        annotation: {
          measures: { "sales.net_revenue": { type: "number" } },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "sales.net_revenue": "12" }],
      },
    );
    const batch = ["invalid", "today"].map((dateRange) =>
      fauxToolCall(
        "query_run",
        {
          measures: ["sales.net_revenue"],
          timeDimensions: [{ dimension: "sales.happened_at", dateRange }],
        },
        { id: dateRange },
      ),
    );
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: cube.cube.apiUrl,
      responses: [
        fauxAssistantMessage(batch, { stopReason: "toolUse" }),
        fauxAssistantMessage("Done."),
      ],
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.send(SAM, id, { text: "Compare dates" });
      await agent.idle(SAM, id);
      expect(cube.queries).toHaveLength(2);
    } finally {
      await agent.close();
      cube.close();
    }
  });

  it("runs a query whose filters nest three deep", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [calls("query_run", NESTED), fauxAssistantMessage("Done.")],
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "Net revenue on the web?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toMatchObject({ type: "run_end" });
    });
    await stop();
    await agent.close();
    expect(events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", tool: "query.run", ok: true }),
    );
  });
});
