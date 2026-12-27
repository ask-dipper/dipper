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
  cube.cubeMeta.clear();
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

it("offers only compatible dimensions and dates across a multi-fact view's catalogs", async () => {
  const repo = await clientRepo(false);
  await mkdir(join(repo, "model/cubes"), { recursive: true });
  await mkdir(join(repo, "model/views"), { recursive: true });
  await writeFile(
    join(repo, "model/cubes/shop.yml"),
    `cubes:
  - name: orders
    measures: [{ name: sales }]
    dimensions: [{ name: placed, type: time }]
    joins: [{ name: calendar, relationship: many_to_one }]
  - name: ads
    measures: [{ name: spend }]
    dimensions: [{ name: network }, { name: internal }]
    joins: [{ name: calendar, relationship: many_to_one }]
  - name: calendar
    dimensions: [{ name: day, type: time }]
`,
  );
  await writeFile(
    join(repo, "model/views/shop.yml"),
    `views:
  - name: shop
    cubes:
      - { join_path: orders, includes: "*" }
      - { join_path: ads, includes: "*" }
      - { join_path: calendar, includes: "*" }
    measures:
      - { name: ratio, sql: "{sales} / {spend}" }
`,
  );
  const who = fake.as("omar@acme.com", repo);
  fake.cubeMeta.set("shop", { date: "placed" });
  fake.members.set("everyone", [
    { name: "shop.sales", kind: "measure" },
    { name: "shop.spend", kind: "measure" },
    { name: "shop.ratio", kind: "measure" },
    { name: "shop.placed", kind: "dimension", type: "time" },
    { name: "shop.network", kind: "dimension", meta: { nuance: "Where the ad ran" } },
    { name: "shop.internal", kind: "dimension", meta: { unlisted: true } },
    { name: "shop.day", kind: "dimension", type: "time" },
  ]);
  const day = { name: "shop.day" };
  const placed = { name: "shop.placed", splitsOnly: ["shop.sales"] };
  const network = { name: "shop.network", splitsOnly: ["shop.spend"] };
  const metrics = await runCommand("metric.list", {}, who);
  expect(metrics).toMatchObject({
    ok: true,
    result: {
      metrics: [
        { name: "shop.sales", date: "shop.placed", splitBy: [{ name: "shop.placed" }, day] },
        {
          name: "shop.spend",
          splitBy: [{ name: "shop.network", nuance: "Where the ad ran" }, day],
        },
        { name: "shop.ratio", splitBy: [day] },
      ],
    },
  });
  expect(metrics).not.toHaveProperty("result.metrics.1.date");
  expect(metrics).not.toHaveProperty("result.metrics.2.date");
  const cubes = await runCommand("cube.list", {}, who);
  expect(cubes).toMatchObject({
    ok: true,
    result: {
      cubes: [
        {
          columns: [
            placed,
            network,
            { name: "shop.internal", splitsOnly: ["shop.spend"] },
            day,
            { name: "shop.sales" },
            { name: "shop.spend" },
            { name: "shop.ratio" },
          ],
        },
      ],
    },
  });
  expect(cubes).not.toHaveProperty("result.cubes.0.date");
  expect(await runCommand("discover", { text: "" }, who)).toMatchObject({
    ok: true,
    result: {
      definitions: [
        day,
        network,
        placed,
        { name: "shop.ratio" },
        { name: "shop.sales" },
        { name: "shop.spend" },
      ],
    },
  });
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
