// Runs cube.list against the real Cube in the local stack (compose.yaml), so the cubes and the
// columns only other groups see come from Acme's model in fixtures/client/model through Cube's
// /meta. `pnpm test:stack` starts the stack first.
import { describe, expect, it } from "bun:test";
import { CubeList } from "../cubes/listed.ts";
import { answer } from "../test/result.ts";
import { runAs } from "../test/stack.ts";

async function listed(email: string): Promise<CubeList> {
  return answer(CubeList, await runAs(email, "cube.list", {}));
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

  it("refuses a viewer", async () => {
    expect(await runAs("sam@acme.com", "cube.list", {})).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
