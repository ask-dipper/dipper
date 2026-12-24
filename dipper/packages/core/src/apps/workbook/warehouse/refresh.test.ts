// What a warehouse tab shows after a refresh that couldn't read its rows, through the app.workbook
// commands with a fake Cube.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { WarehousePreview } from "@dipper/contracts";
import { Value } from "typebox/value";
import { clientRepo, contextIn } from "../../../commands/client-repo.ts";
import { startFakeCube, type FakeCube } from "../../../cube/fake.ts";
import { cubeForRequest } from "../../../cube/request.ts";
import { configureCubeGate, inCubeTurn } from "../../../cube/turns.ts";
import { runCommand } from "../../../registry.ts";

const LI = "li@acme.com";
const SOURCE = { layout: "flat", dataset: { measures: ["orders.count"] } };
const TAB = { app: "plan", sheetId: "rows", revision: 2 };

let fake: FakeCube;
let repoDir: string;
let down: boolean;

const run = async (command: string, input: object) =>
  runCommand(command, input, contextIn(repoDir, LI, { ...cubeForRequest(fake.cube), owner: LI }));

beforeEach(async () => {
  down = false;
  repoDir = await clientRepo(true);
  fake = await startFakeCube({
    load(_query, response) {
      if (down) {
        response.destroy();
        return;
      }
      response.end(
        JSON.stringify({
          annotation: {
            measures: { "orders.count": { title: "Orders", type: "number" } },
            dimensions: {},
            timeDimensions: {},
          },
          data: [{ "orders.count": 12 }],
        }),
      );
    },
  });
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  await run("app.workbook.create", { app: "plan", title: "Plan" });
  const shown = await run("app.workbook.preview", { app: "plan", revision: 1, source: SOURCE });
  const { preview } = Value.Parse(WarehousePreview, shown.ok ? shown.result : undefined);
  const tab = { op: "addWarehouse", sheetId: "rows", name: "Rows", source: SOURCE, preview };
  await run("app.workbook.edit", { app: "plan", revision: 1, ops: [tab] });
});

afterEach(() => {
  fake.close();
  configureCubeGate({ slots: 10, perOwner: 4 });
});

/** Refreshes the tab, then reads it. */
const refreshed = async () => [
  await run("app.workbook.refresh", TAB),
  await run("app.workbook.read", { ...TAB, range: "A1:A2" }),
];
const KEPT = [
  {
    ok: true,
    result: {
      status: "stale",
      message: "Refresh failed. Showing the last successful values.",
    },
  },
  { ok: true, result: { cells: [{}, { result: 12 }] } },
];

it("keeps the last values when Cube gives no answer", async () => {
  down = true;
  expect(await refreshed()).toMatchObject(KEPT);
});

it("keeps the last values when Dipper is too busy to ask Cube", async () => {
  configureCubeGate({ slots: 1, perOwner: 1 });
  const stop = new AbortController();
  const held = Promise.withResolvers<undefined>();
  // One runs and 200 wait, which is all one person's line holds.
  const line = Array.from({ length: 201 }, async () =>
    inCubeTurn({ owner: LI }, stop.signal, async () => held.promise),
  );
  expect(await refreshed()).toMatchObject(KEPT);
  stop.abort();
  held.resolve(undefined);
  await Promise.allSettled(line);
});
