// The typed tools' list names real commands, so a misspelled or removed name fails here by name
// instead of surfacing later as a missing tool or a missing guidance line.
import { commands } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";
import { TYPED_COMMANDS } from "../command-runtime/command-names.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";

const web = { member: "sales.sales_channel", operator: "equals", values: ["web"] };
/** A query whose filters nest as deep as query.run takes them. */
const NESTED = {
  measures: ["sales.net_revenue"],
  filters: [{ or: [web, { and: [web, { or: [web] }] }] }],
};

describe("TYPED_COMMANDS", () => {
  it("names only registered read commands, each once", () => {
    const effects = new Map(commands.map((command) => [command.name, command.effects]));
    const notCommands = TYPED_COMMANDS.filter((name) => !effects.has(name));
    expect(notCommands).toEqual([]);
    const notReads = TYPED_COMMANDS.filter((name) => effects.get(name) !== "read");
    expect(notReads).toEqual([]);
    expect(new Set(TYPED_COMMANDS).size).toBe(TYPED_COMMANDS.length);
  });
});

describe("the query tool", () => {
  it("declares its filters one level deep, and still takes them nested", () => {
    const query = commands.find(({ name }) => name === "query.run");
    expect(query?.toolInput).toBeDefined();
    expect(JSON.stringify(query?.toolInput).length).toBeLessThan(4500);
    expect(Value.Check(query?.toolInput ?? {}, NESTED)).toBe(true);
    expect(Value.Check(query?.input ?? {}, NESTED)).toBe(true);
    const wrong = { ...NESTED, filters: [{ neither: [web] }] };
    expect(Value.Check(query?.toolInput ?? {}, wrong)).toBe(false);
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
