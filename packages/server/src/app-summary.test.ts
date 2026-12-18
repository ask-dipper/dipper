import { mkdtempDisposable, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptedAgent } from "@dipper/agent/testing";
import { fixtureRepo, memoryLedger, startFakeCube } from "@dipper/core";
import { expect, it } from "bun:test";
import { callJson } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { memoryOnly } from "./usage.ts";

const app = `id: weekly-sales
title: Weekly sales
owner: maya@acme.com
access: { visibility: workspace }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, dataset: totals, field: orders.count }
  - id: highlights
    type: dynamic_summary
    at: { x: 0, y: 8, w: 12, h: 10 }
    prompt: How many orders?
    refresh: { kind: manual }
`;

it("writes a summary as the picker viewer and reads it back without a second model call", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "dipper-summary-"));
  const repoDir = await fixtureRepo();
  const cube = await startFakeCube();
  try {
    await writeFile(join(repoDir, "apps/weekly-sales/app.yaml"), app);
    cube.members.clear();
    cube.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    cube.replies.push({
      annotation: {
        measures: { "orders.count": { title: "Orders", type: "number" } },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.count": "123" }],
    });
    const text = "**123 orders**";
    const agent = await scriptedAgent({ repoDir, apiUrl: cube.cube.apiUrl, replies: [text] });
    const ledger = memoryLedger();
    const config = testConfig({ repoDir, cube: cube.cube, dataDir: temp.path });
    const { port } = await startTestServer({ agent, stores: { ...memoryOnly(), ledger } }, config);
    const options = { as: "sam@acme.com", body: { app: "weekly-sales", component: "highlights" } };
    const opened = await callJson(port, "/api/commands/app.summary", options);
    expect(opened).toMatchObject({ status: 200, body: { ok: true, result: { text } } });
    expect(await callJson(port, "/api/commands/app.summary.get", options)).toEqual(opened);
    expect(ledger.runs()).toMatchObject([{ person: options.as, model: "faux/faux-1" }]);
  } finally {
    await closeServers();
    cube.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
