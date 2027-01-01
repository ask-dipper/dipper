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

const table = (columns: string[], more: object = {}) => ({
  op: "component.add",
  component: { id: "months", type: "table", dataset: "by_month", columns, ...more },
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
