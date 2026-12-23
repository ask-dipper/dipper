// Runs cube.list against the real Cube in the local stack (compose.yaml), so the cubes and the
// columns only other groups see come from Acme's model in fixtures/client/model through Cube's
// /meta. `pnpm test:stack` starts the stack first.
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { CubeList } from "../cubes/listed.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

async function listed(email: string): Promise<CubeList> {
  const outcome = await runCommand(
    "cube.list",
    {},
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.error.message);
  }
  return Value.Parse(CubeList, outcome.result);
}

describe("cube.list against Cube", () => {
  it("lists Acme's cubes for a developer, each with the date its metrics are counted by", async () => {
    const { cubes, restrictedCubes } = await listed("dev@acme.com");
    const orders = cubes.find((cube) => cube.name === "orders");
    expect(orders).toMatchObject({ title: "Orders", date: "orders.ordered_at" });
    expect(orders?.columns.map((column) => column.name)).toContain("orders.order_value");
    expect(restrictedCubes).toBe(0);
    expect(orders?.segments.map((segment) => segment.name)).toContain("orders.returning_customers");
    const sales = cubes.find((cube) => cube.name === "sales");
    expect(sales?.joins).toEqual([
      { cube: "orders", relationship: "many_to_one" },
      { cube: "products", relationship: "many_to_one" },
      { cube: "calendar", relationship: "many_to_one" },
    ]);
  });

  it("lets an admin in whatever their role, and counts what only other groups see", async () => {
    // Maya is an editor and an admin, in finance and pii but not marketing.
    const maya = await listed("maya@acme.com");
    const dev = await listed("dev@acme.com");
    const columns = (list: CubeList): number =>
      list.cubes.reduce((sum, cube) => sum + cube.columns.length + cube.restrictedColumns, 0);
    expect(maya.cubes.length + maya.restrictedCubes).toBeLessThanOrEqual(dev.cubes.length);
    expect(columns(maya)).toBeLessThanOrEqual(columns(dev));
  });

  it("refuses a viewer", async () => {
    const outcome = await runCommand(
      "cube.list",
      {},
      await contextFor(config, "sam@acme.com", { name: "cli", via: "process", scope: "write" }),
    );
    expect(outcome).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
