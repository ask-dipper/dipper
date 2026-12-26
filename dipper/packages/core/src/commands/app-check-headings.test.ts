// app.check warns of a table heading its column's own width cuts (apps/heading-fit.ts), and of
// nothing else a table may cut, wrap or scroll.
import { beforeEach, expect, it } from "bun:test";
import { AppCheck } from "../apps/check-result.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";

const fake = salesCube();
beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.status", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
});

const HEADING = "Orders placed by returning customers";
const ROW = {
  "orders.status": "A status far too long to fit in any narrow column of the table",
  "orders.count": 1_234_567_890,
  "orders.ordered_at.month": "2026-01-01T00:00:00.000",
};

/** What app.check warns of for a table with these settings, over one row unless told otherwise. */
async function warned(settings: object, data: readonly object[] = [ROW]): Promise<string[]> {
  const repo = await draftsRepo(fake.cube);
  const dataset = {
    measures: ["orders.count"],
    dimensions: ["orders.status"],
    timeDimension: { dimension: "orders.ordered_at", granularity: "month" },
  };
  const component = { id: "by_status", type: "table", dataset: "by_status", ...settings };
  const ops = [
    { op: "dataset.add", name: "by_status", dataset },
    { op: "component.add", component },
  ];
  expect(await repo.run("li@acme.com", "app.edit", { app: "sales", ops })).toMatchObject({
    ok: true,
  });
  fake.replies.push({
    annotation: {
      measures: { "orders.count": { title: HEADING, type: "number" } },
      dimensions: { "orders.status": { title: "Status", type: "string" } },
      timeDimensions: {
        "orders.ordered_at.month": { title: "Month ordered", type: "time", granularity: "month" },
      },
    },
    data: [...data],
  });
  const reply = await repo.run("li@acme.com", "app.check", {
    app: "sales",
    draft: true,
    components: ["by_status"],
  });
  const { components } = answer(AppCheck, reply);
  expect(components).toMatchObject([
    { id: "by_status", state: data.length > 0 ? "drawn" : "empty" },
  ]);
  return components[0]?.warnings ?? [];
}

it("names the heading a set width cuts, and the ways to show it in full", async () => {
  const warnings = await warned({ cells: { "orders.count": { width: 120 } } });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain(`orders.count: 120px may cut off “${HEADING}”`);
  expect(warnings[0]).toContain("remove the width in cells");
  expect(warnings[0]).toContain("shorten the heading in labels");
});

it("is quiet once the width it suggests is set", async () => {
  const [warning = ""] = await warned({ cells: { "orders.count": { width: 120 } } });
  const width = Number(/Try (\d+)px/u.exec(warning)?.[1]);
  expect(width).toBeGreaterThan(120);
  expect(await warned({ cells: { "orders.count": { width } } })).toEqual([]);
});

it("measures the heading the table writes: its own label over the model's title", async () => {
  const cells = { "orders.count": { width: 120 } };
  expect(await warned({ cells, labels: { "orders.count": "Orders" } })).toEqual([]);
  const long = { "orders.status": "Where the order is on its way" };
  const warnings = await warned({ cells: { "orders.status": { width: 90 } }, labels: long });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("“Where the order is on its way”");
});

it("leaves cut and wrapped values alone, and columns that size themselves", async () => {
  expect(await warned({ cells: { "orders.status": { width: 90, wrap: false } } })).toEqual([]);
  expect(await warned({ cells: { "orders.status": { width: 90 } } })).toEqual([]);
  expect(await warned({ at: { x: 0, y: 8, w: 3, h: 12 } })).toEqual([]);
});

it("leaves room for the change symbol in a suggested width", async () => {
  const [warning = ""] = await warned({
    cells: { "orders.count": { width: 76 } },
    labels: { "orders.count": "Return rate Δ" },
  });
  // In Chromium the label takes 87px, plus 32px of padding and arrow.
  expect(Number(/Try (\d+)px/u.exec(warning)?.[1])).toBeGreaterThanOrEqual(119);
});

it("warns about wide letters but not the same number of narrow ones", async () => {
  const cells = { "orders.count": { width: 80 }, "orders.status": { width: 80 } };
  const labels = { "orders.count": "iiiiiiii", "orders.status": "WWWWWWWW" };
  const warnings = await warned({ cells, labels });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("“WWWWWWWW”");
});

it("does not suggest a width larger than the table allows", async () => {
  const warnings = await warned({
    cells: { "orders.count": { width: 960 } },
    labels: { "orders.count": "W".repeat(100) },
  });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("shorten");
  expect(warnings[0]).not.toContain("Try");
});

it("is quiet about a time column under its bucket, whose set width the page doesn't use", async () => {
  expect(await warned({ cells: { "orders.ordered_at": { width: 48 } } })).toEqual([]);
});

it("is quiet about a table with no rows, which shows no headings", async () => {
  expect(await warned({ cells: { "orders.count": { width: 120 } } }, [])).toEqual([]);
});
