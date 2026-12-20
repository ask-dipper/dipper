// app.check and an edit agree on a column's name: a time dimension comes back under its bucket, such
// as orders.ordered_at.month, and a chart's own format is for its values, not its x.
import { beforeEach, expect, it } from "bun:test";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
  repo = await draftsRepo(fake.cube);
});

const monthly = {
  measures: ["orders.count"],
  timeDimension: { dimension: "orders.ordered_at", granularity: "month" },
};

const byMonth = {
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {
      "orders.ordered_at.month": { title: "Ordered at", type: "time", granularity: "month" },
    },
  },
  data: [{ "orders.ordered_at.month": "2026-01-01T00:00:00.000", "orders.count": 12 }],
};

const table = (columns: string[], more: object = {}) => ({
  op: "component.add",
  component: { id: "months", type: "table", dataset: "by_month", columns, ...more },
});

it("draws a table's time dimension from the bucketed column its dataset returns", async () => {
  const ops = [
    { op: "dataset.add", name: "by_month", dataset: monthly },
    table(["orders.ordered_at", "orders.count"], { labels: { "orders.ordered_at": "Month" } }),
  ];
  expect(await repo.run("li@acme.com", "app.edit", { app: "sales", ops })).toMatchObject({
    ok: true,
  });
  fake.replies.push(byMonth);
  const reply = await repo.run("li@acme.com", "app.check", {
    app: "sales",
    draft: true,
    components: ["months"],
  });
  expect(reply).toMatchObject({
    ok: true,
    result: { components: [{ id: "months", state: "drawn", shows: [["Month", "Orders"], {}] }] },
  });
});

it("says to name the time dimension when an edit names its bucketed column", async () => {
  const ops = [
    { op: "dataset.add", name: "by_month", dataset: monthly },
    table(["orders.ordered_at.month", "orders.count"]),
  ];
  const reply = await repo.run("li@acme.com", "app.edit", { app: "sales", ops });
  expect(reply).toMatchObject({ ok: false });
  expect(reply).toHaveProperty(
    "error.message",
    expect.stringContaining(
      "months shows orders.ordered_at.month, which dataset by_month returns for orders.ordered_at: name orders.ordered_at instead.",
    ),
  );
});

it("writes a chart's numeric x plainly when the chart sets a format for its values", async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.days_to_ship", kind: "dimension" },
  ]);
  const ops = [
    {
      op: "dataset.add",
      name: "by_days",
      dataset: { measures: ["orders.count"], dimensions: ["orders.days_to_ship"] },
    },
    {
      op: "component.add",
      component: {
        id: "curve",
        type: "line",
        dataset: "by_days",
        x: "orders.days_to_ship",
        y: ["orders.count"],
        format: { style: "percent" },
      },
    },
  ];
  expect(await repo.run("li@acme.com", "app.edit", { app: "sales", ops })).toMatchObject({
    ok: true,
  });
  fake.replies.push({
    annotation: {
      measures: { "orders.count": { title: "Orders", type: "number" } },
      dimensions: { "orders.days_to_ship": { title: "Days to ship", type: "number" } },
      timeDimensions: {},
    },
    data: [{ "orders.days_to_ship": 15, "orders.count": 0.25 }],
  });
  const reply = await repo.run("li@acme.com", "app.check", {
    app: "sales",
    draft: true,
    components: ["curve"],
  });
  expect(reply).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          id: "curve",
          shows: [
            ["Days to ship", "Orders"],
            ["15", "25%"],
          ],
        },
      ],
    },
  });
});
