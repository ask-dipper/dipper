import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, repoWithModel, resetCube } from "../test/metric-repo.ts";
import type { MetricDraft } from "../metrics/draft.ts";
import { planMetricWithDrafts } from "./model-batch.ts";

const fake = fakeCube(resetCube);

const calculated = (name: string, sql: string): MetricDraft => ({
  cube: "orders",
  name,
  title: name,
  description: `Calculated as ${sql}.`,
  type: "number",
  sql,
  format: "number",
  better: "higher",
});

it("plans a metric over the open drafts it reads, theirs included, in its cube and a joined one", async () => {
  const who = authorIn(fake, "omar@acme.com", await repoWithModel());
  const drafts = [
    BIG,
    { ...BIG, cube: "products", title: "Big products" },
    calculated("doubled", "{big_orders} * 2"),
  ];
  for (const draft of drafts) {
    expect(await runCommand("metric.draft", draft, who)).toMatchObject({ ok: true });
  }

  const plan = await planMetricWithDrafts(
    who,
    calculated("mixed", "{doubled} / {products.big_products} / {count}"),
  );

  expect(plan.reliesOn).toEqual([
    { kind: "metric", name: "orders.big_orders" },
    { kind: "metric", name: "orders.doubled" },
    { kind: "metric", name: "products.big_products" },
  ]);
  expect(plan.reads).toEqual(["orders.doubled", "products.big_products", "orders.count"]);
  expect(plan.text).toContain("name: big_orders");
  expect(plan.beside?.map(({ file }) => file)).toEqual(["model/cubes/products.yml"]);
});

it("refuses drafts that read each other", async () => {
  const who = authorIn(fake, "omar@acme.com", await repoWithModel());
  for (const draft of [BIG, calculated("doubled", "{big_orders} * 2")]) {
    expect(await runCommand("metric.draft", draft, who)).toMatchObject({ ok: true });
  }
  const circular = { ...calculated("big_orders", "{doubled} / 2"), version: 1 };
  expect(await runCommand("metric.draft", circular, who)).toMatchObject({
    ok: false,
    error: { message: "Drafts form a cycle through orders.big_orders." },
  });
});
