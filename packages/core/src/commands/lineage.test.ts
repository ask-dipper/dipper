// lineage.get command tests: role enforcement, neighborhood slicing, and unknown-node errors.
import { Value } from "typebox/value";
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { LineageGraph } from "../lineage/schema.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { fixtureRepo, supportContext } from "../commands/client-repo.ts";

const cube = fakeCube();
let acme: string;

beforeAll(async () => {
  acme = await fixtureRepo();
});

beforeEach(() => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "sales.net_revenue", kind: "measure" },
  ]);
  cube.cubeWording.set("orders", { title: "Orders" });
  cube.cubeWording.set("sales", { title: "Sales" });
});

describe("lineage.get", () => {
  it("restricts lineage.get to developers and Dipper support", async () => {
    const viewer = await runCommand("lineage.get", {}, cube.as("sam@acme.com", acme));
    expect(viewer).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const editor = await runCommand("lineage.get", {}, cube.as("li@acme.com", acme));
    expect(editor).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const support = await runCommand("lineage.get", {}, supportContext(acme, cube.cube));
    expect(support.ok).toBe(true);
  });

  it("slices upstream, downstream, and hop-bounded neighborhoods", async () => {
    const dev = cube.as("omar@acme.com", acme);

    const upstream = await runCommand(
      "lineage.get",
      { node: "fct_orders", direction: "upstream", hops: 1 },
      dev,
    );
    expect(upstream.ok).toBe(true);
    if (!upstream.ok) {
      return;
    }
    const upResult = Value.Parse(LineageGraph, upstream.result);
    const upIds = new Set(upResult.nodes.map((n) => n.id));
    expect(upIds).toEqual(
      new Set(["model:fct_orders", "model:fct_sales", "model:stg_shopify_orders__orders"]),
    );
    expect(upResult.edges.map((edge) => edge.id).toSorted()).toEqual([
      "model:fct_sales->model:fct_orders",
      "model:stg_shopify_orders__orders->model:fct_orders",
    ]);

    const downstream = await runCommand(
      "lineage.get",
      { node: "fct_orders", direction: "downstream" },
      dev,
    );
    expect(downstream.ok).toBe(true);
    if (!downstream.ok) {
      return;
    }
    const downResult = Value.Parse(LineageGraph, downstream.result);
    const downIds = new Set(downResult.nodes.map((n) => n.id));
    expect(downIds.has("cube:orders")).toBe(true);
    expect(downIds.has("consumer:app:weekly-sales")).toBe(true);
    expect(downIds.has("model:stg_shopify_orders__orders")).toBe(false);
  });

  it("returns not_found when node does not exist", async () => {
    const answer = await runCommand(
      "lineage.get",
      { node: "no_such_model" },
      cube.as("omar@acme.com", acme),
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
