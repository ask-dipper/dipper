import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepo } from "../test/client-repo.ts";

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders", aggType: "count" },
  ]);
  cube.cubeMeta.set("orders", { sources: ["shopify_orders"] });
});

/** What metric.list answers a viewer whose one metric counts orders that aren't tests. */
async function listed(input: unknown) {
  const repoDir = await clientRepo(false);
  await mkdir(join(repoDir, "model/cubes"), { recursive: true });
  await writeFile(
    join(repoDir, "model/cubes/orders.yml"),
    `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        title: Orders
        type: count
        filters:
          - sql: "is_test = false"
`,
  );
  return runCommand("metric.list", input, {
    ...fake.as("sam@acme.com", repoDir),
    surface: { name: "mcp", profile: "analyst", scope: "read" },
  });
}

it("keeps an unlisted date but never offers a hidden column as the Data page date", async () => {
  const repo = await clientRepo(false);
  const who = fake.as("omar@acme.com", repo);
  fake.cubeMeta.set("orders", { date: "placed" });
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.placed", kind: "dimension", type: "time", meta: { unlisted: true, pii: true } },
  ]);
  const full = { ...who, person: { ...who.person, scopes: ["pii"] } };
  expect(await runCommand("cube.list", {}, full)).toMatchObject({
    ok: true,
    result: { cubes: [{ name: "orders", date: "orders.placed" }] },
  });
  expect(await runCommand("metric.list", {}, full)).toMatchObject({
    ok: true,
    result: { metrics: [{ name: "orders.count", date: "orders.placed", splitBy: [] }] },
  });
  const person = { ...who.person, scopes: [] };
  const filtered = await runCommand("cube.list", {}, { ...who, person });
  expect(filtered).toMatchObject({
    ok: true,
    result: {
      cubes: [{ name: "orders", columns: [{ name: "orders.count" }], restrictedColumns: 1 }],
    },
  });
  expect(filtered).not.toHaveProperty("result.cubes.0.date");
});

describe("metric.list include_calculation", () => {
  it("omits calculation and sources by default", async () => {
    const reply = await listed({});
    expect(reply).toMatchObject({ ok: true, result: { metrics: [{ name: "orders.count" }] } });
    expect(JSON.stringify(reply)).not.toContain('"calculation"');
    expect(JSON.stringify(reply)).not.toContain('"sources"');
  });

  it("includes calculation and sources for any viewer when requested", async () => {
    expect(await listed({ include_calculation: true })).toMatchObject({
      ok: true,
      result: {
        metrics: [
          {
            name: "orders.count",
            calculation: {
              aggregation: "count",
              filters: ["is_test = false"],
            },
            sources: ["shopify_orders"],
          },
        ],
      },
    });
  });
});
