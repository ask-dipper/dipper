import { describe, expect, it } from "bun:test";
import { driverTreeDepth } from "@dipper/contracts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepo, contextIn, fixtureRepo } from "./client-repo.ts";
import type { DraftBody } from "../apps/drafts/schema.ts";
import { openDraftStores } from "./draft.ts";
import { memoryDrafts } from "../drafts/store.ts";

const cube = fakeCube();

describe("CLI papercuts (#173)", () => {
  it("hints the cube's date and time dimensions when query.run names a wrong timeDimension", async () => {
    const repo = await fixtureRepo();
    cube.members.set("everyone", [
      { name: "sales.net_revenue", kind: "measure", shortTitle: "Net revenue" },
      { name: "sales.happened_at", kind: "dimension", type: "time", shortTitle: "Happened at" },
      { name: "sales.shipped_at", kind: "dimension", type: "time", shortTitle: "Shipped at" },
    ]);
    cube.cubeMeta.set("sales", { date: "happened_at" });

    const res = await runCommand(
      "query.run",
      {
        measures: ["sales.net_revenue"],
        timeDimensions: [{ dimension: "sales.day" }],
      },
      cube.as("sam@acme.com", repo),
    );
    expect(res).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const serialized = JSON.stringify(res);
    expect(serialized).toContain("sales.day isn't in the Cube model.");
    expect(serialized).toContain("sales's date is sales.happened_at.");
    expect(serialized).toContain("sales.shipped_at");
  });

  it("accepts query as an alias for text in discover", async () => {
    const repo = await fixtureRepo();
    cube.members.set("everyone", [{ name: "orders.count", kind: "measure", shortTitle: "Orders" }]);
    const byQuery = await runCommand(
      "discover",
      { query: "orders" },
      cube.as("sam@acme.com", repo),
    );
    expect(byQuery).toMatchObject({ ok: true });
    const both = await runCommand(
      "discover",
      { text: "orders", query: "orders" },
      cube.as("sam@acme.com", repo),
    );
    expect(both).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("reports driver tree depth and remaining levels in app.draft.get and app.check", async () => {
    const repoDir = await clientRepo(true);
    const appDrafts = memoryDrafts<DraftBody>();
    const draftStores = openDraftStores(memoryDrafts);
    const ctx = {
      ...contextIn(repoDir, "li@acme.com", cube.cube),
      drafts: appDrafts,
      draftStores,
    };
    cube.members.set("everyone", [
      { name: "orders.revenue", kind: "measure", shortTitle: "Revenue" },
      { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    ]);

    const created = await runCommand("app.create", { app: "tree-app", title: "Tree app" }, ctx);
    expect(created).toMatchObject({ ok: true });

    const edited = await runCommand(
      "app.edit",
      {
        app: "tree-app",
        ops: [
          {
            op: "dataset.add",
            name: "kpis",
            dataset: { measures: ["orders.revenue", "orders.count"] },
          },
          {
            op: "component.add",
            fill: true,
            component: {
              id: "rev_tree",
              type: "driver_tree",
              root: {
                id: "rev",
                dataset: "kpis",
                field: "orders.revenue",
                children: [{ id: "ord", dataset: "kpis", field: "orders.count" }],
              },
            },
          },
        ],
      },
      ctx,
    );
    expect(edited).toMatchObject({
      ok: true,
      result: {
        driverTrees: [{ component: "rev_tree", depth: 2, maxDepth: 6, levelsRemaining: 4 }],
      },
    });

    const draftView = await runCommand("app.draft.get", { app: "tree-app" }, ctx);
    expect(draftView).toMatchObject({
      ok: true,
      result: {
        driverTrees: [{ component: "rev_tree", depth: 2, maxDepth: 6, levelsRemaining: 4 }],
      },
    });

    cube.replies.push({
      annotation: {
        measures: {
          "orders.revenue": { title: "Revenue", type: "number" },
          "orders.count": { title: "Orders", type: "number" },
        },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.revenue": 1000, "orders.count": 10 }],
    });
    const checked = await runCommand("app.check", { app: "tree-app", draft: true }, ctx);
    expect(checked).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            id: "rev_tree",
            type: "driver_tree",
            state: "drawn",
            treeDepth: { depth: 2, maxDepth: 6, levelsRemaining: 4 },
          },
        ],
      },
    });

    // Also verify private-by-default note on app.publish
    const published = await runCommand("app.publish", { app: "tree-app" }, ctx);
    expect(published).toMatchObject({
      ok: true,
      result: {
        app: { visibility: "restricted", groups: [] },
        note: "Only the owner and admins can see this app. Share it with app.set.",
      },
    });

    // Pure helper sanity check
    expect(
      driverTreeDepth({
        id: "t",
        type: "driver_tree",
        root: { dataset: "kpis", field: "orders.revenue" },
      }),
    ).toEqual({ depth: 1, maxDepth: 6, levelsRemaining: 5 });
  });
});
