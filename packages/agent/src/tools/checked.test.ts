// After the agent changes an app's draft, the result says what the components now show, so it sees
// one it broke (concept/agent-runtime.md#checking-an-edit).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "bun:test";
import { rulesFirst } from "../test/rules-first.ts";
import { answerAfter, calls, testAgent, toolTexts } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";

const shared = sharedRepoAndCube();
const MAYA = "maya@acme.com";

// The tests share one draft of weekly sales: the first adds the rounded dataset the second reads.
let dataDir: string;
beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "dipper-agent-data-"));
});

const rounded = {
  op: "dataset.add",
  name: "rounded",
  dataset: { source: "derived", sql: "SELECT ROUND(sales_net_revenue) AS revenue FROM totals" },
};

/** What the AI model is sent back after it runs the command. */
async function resultOf(command: string, input: JsonObject): Promise<string> {
  const seen: Message[][] = [];
  const responses = [calls("run_command", { command, input }), answerAfter(seen)];
  const { repoDir, cube } = shared;
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    responses: rulesFirst(responses),
    dataDir,
  });
  const { id } = await agent.create(MAYA);
  await agent.send(MAYA, id, { text: "Round the revenue." });
  await agent.idle(MAYA, id);
  await agent.close();
  return toolTexts(seen.at(-1) ?? []).join("\n");
}

describe("the check after an app edit", () => {
  it("shows the agent a component its edit broke, and why", async () => {
    const text = await resultOf("app.edit", {
      app: "weekly-sales",
      ops: [
        rounded,
        { op: "component.update", id: "rev", set: { dataset: "rounded", field: "rev" } },
      ],
    });
    expect(text).toContain(
      '{"id":"rev","type":"kpi","state":"failed","problem":"Dataset rounded has no rev. Its columns are: revenue."}',
    );
  });

  it("shows a changed component's value as the page writes it", async () => {
    const text = await resultOf("app.edit", {
      app: "weekly-sales",
      ops: [{ op: "component.update", id: "rev", set: { field: "revenue" } }],
    });
    expect(text).toContain(
      '"check":[{"id":"rev","type":"kpi","state":"drawn","rows":1,"shows":[["revenue"],["41,200"]],"warnings":["revenue: no unit declared. Check the source and set currency if the value is money."]}]',
    );
  });

  it("looks up inline bars before saving a checked table edit", async () => {
    const previous = { "sales.net_revenue": { width: 180 } };
    const setup = await resultOf("app.edit", {
      app: "weekly-sales",
      ops: [
        { op: "component.update", id: "channels", set: { dataset: "totals", cells: previous } },
      ],
    });
    expect(setup).toContain('"width":180');
    const help = await resultOf("command.describe", {
      name: "app.edit",
      op: "component.update",
      type: "table",
      field: "cells",
    });
    expect(help).toContain('"examples":[{"sales.net_revenue":{"show":"bar"}}]');
    expect(help).toContain("instead of guessing");
    expect(help).toContain("doesn't inspect the rendered page");
    const cells = { "sales.net_revenue": { ...previous["sales.net_revenue"], show: "bar" } };
    const text = await resultOf("app.edit", {
      app: "weekly-sales",
      ops: [{ op: "component.update", id: "channels", set: { cells } }],
    });
    expect(text).toContain(JSON.stringify(cells));
    expect(text).toContain(
      '{"id":"channels","type":"table","state":"drawn","rows":1,"shows":[["Net revenue"],["41,200"]],"warnings":["sales.net_revenue: no unit declared. Check the source and set currency if the value is money."]}',
    );
  });

  it("reports independent expectations against the actual draft to chat", async () => {
    const edited = await resultOf("app.edit", {
      app: "weekly-sales",
      ops: [
        {
          op: "component.update",
          id: "rev",
          set: { dataset: "totals", field: "sales.net_revenue", title: "Revenue check" },
        },
      ],
    });
    expect(edited).toContain('"title":"Revenue check"');
    const text = await resultOf("app.check", {
      app: "weekly-sales",
      draft: true,
      components: ["rev"],
      expected: [{ component: "rev", current: 60000 }],
    });
    expect(text).toContain('"status":"mismatch"');
    expect(text).toContain('"current":41200');
  });

  it("adds no check to a result that isn't an app's draft", async () => {
    const text = await resultOf("app.draft.get", { app: "weekly-sales" });
    expect(text).not.toContain('"check"');
  });
});
