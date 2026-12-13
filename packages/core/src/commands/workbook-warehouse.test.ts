import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { WarehousePreview, WorkbookReading, type WarehouseSource } from "@dipper/contracts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const owner = "li@acme.com",
  viewer = "sam@acme.com",
  other = "ana@acme.com";
const app = "operating-plan";
const edit = "app.workbook.edit";
const sheetId = "actuals";
const preview = "app.workbook.preview";
const source: WarehouseSource = {
  layout: "monthly",
  dataset: {
    measures: ["orders.revenue", "orders.count"],
    dimensions: ["orders.channel", "orders.country"],
    timeDimension: { dimension: "orders.sold_at", granularity: "month" },
    filters: [{ member: "orders.country", operator: "equals", values: ["US"] }],
  },
  dates: { operator: "in_last", unit: "month", count: 2, completed: true },
};
const month = "orders.sold_at.month";
const monthly = {
  annotation: {
    dimensions: {
      "orders.country": { title: "Country", type: "string" },
      "orders.channel": { title: "Channel", type: "string" },
    },
    timeDimensions: { [month]: { title: "Sold", type: "time", granularity: { name: "month" } } },
    measures: {
      "orders.count": { title: "Orders", type: "number" },
      "orders.revenue": { title: "Revenue", type: "number", format: "currency" },
    },
  },
  data: ["10", "09"].map((m, i) => ({
    "orders.channel": "Paid search",
    "orders.country": "US",
    [month]: `2026-${m}-01T00:00:00.000`,
    "orders.revenue": String(18452 - i),
    "orders.count": String(12 - i),
  })),
};
const flat: WarehouseSource = {
  layout: "flat",
  dataset: { measures: ["orders.count"], dimensions: ["orders.channel"] },
};
function counts(channel = "Email", value = 31) {
  return {
    annotation: {
      measures: { "orders.count": { type: "number", title: "Orders" } },
      dimensions: { "orders.channel": { type: "string", title: "Channel" } },
      timeDimensions: {},
    },
    data: [{ "orders.channel": channel, "orders.count": String(value) }],
  };
}
let repo: DraftsRepo;
beforeEach(async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.channel", kind: "dimension", type: "string" },
    { name: "orders.country", kind: "dimension", type: "string" },
    { name: "orders.sold_at", kind: "dimension", type: "time" },
  ]);
  fake.members.set("finance", [{ name: "orders.revenue", kind: "measure", type: "number" }]);
  repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Operating plan" });
  await repo.run(owner, "app.set", { app, visibility: "workspace" });
});

async function previewOf(input: WarehouseSource) {
  const reply = await repo.run(owner, preview, { app, revision: 1, source: input });
  if (!reply.ok) {
    throw new Error(reply.error.message);
  }
  if (!Value.Check(WarehousePreview, reply.result)) {
    throw new Error("invalid preview");
  }
  return reply.result;
}
async function attach(input: WarehouseSource, key: string) {
  const add = { op: "addWarehouse", name: "Actuals", sheetId, source: input, preview: key };
  return repo.run(owner, edit, { app, revision: 1, ops: [add] });
}

async function read(sheet: string, range: string, revision: number, as = owner) {
  const r = await repo.run(as, "app.workbook.read", { app, sheetId: sheet, range, revision });
  if (!r.ok) {
    throw new Error(r.error.message);
  }
  if (!Value.Check(WorkbookReading, r.result)) {
    throw new Error("invalid workbook reading");
  }
  return r.result.cells.map((c) => c.result);
}

it("previews complete months, the filters and all metric rows before saving only a definition", async () => {
  fake.replies.push(monthly, monthly);
  const proposed = await previewOf(source);
  expect(proposed).toMatchObject({
    source,
    columns: ["Channel", "Country", "Metric", "2026-09", "2026-10"],
    sample: [
      ["Paid search", "US", "Revenue", 18451, 18452],
      ["Paid search", "US", "Orders", 11, 12],
    ],
    truncated: false,
  });
  expect(proposed.summary).toContain("2026-09-01");
  expect(proposed.summary).toContain("2026-10-31");
  expect(proposed.summary).toContain("US");
  expect(fake.queries[0]).toMatchObject({
    timeDimensions: [
      {
        dimension: "orders.sold_at",
        granularity: "month",
        dateRange: ["2026-09-01", "2026-10-31"],
      },
    ],
  });
  expect(await attach(source, proposed.preview)).toMatchObject({
    ok: true,
    result: { revision: 2 },
  });
  const file = await readFile(join(repo.repoDir, "apps", app, "app.yaml"), "utf8");
  expect(file).toContain("orders.revenue");
  expect(file).not.toContain("Paid search");
  expect(file).not.toContain("18452");
  expect(await read(sheetId, "D2:E3", 2)).toEqual([18451, 18452, 11, 12]);
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 2,
      ops: [
        {
          op: "defineRange",
          sheetId,
          id: "oct",
          name: "oct_revenue",
          range: "E2",
          protected: false,
        },
        { op: "setCells", sheetId: "sheet-1", cells: { A1: { formula: "=oct_revenue*2" } } },
      ],
    }),
  ).toMatchObject({ ok: true, result: { revision: 3 } });
  expect(await read("sheet-1", "A1", 3)).toEqual([36904]);
});

it("uses an undated flat result, preserves formula-like labels and copies only universally readable data", async () => {
  const answer = counts("=2+2");
  fake.replies.push(answer, answer, answer, answer);
  const proposed = await previewOf(flat);
  expect(proposed).toMatchObject({ columns: ["Channel", "Orders"], sample: [["=2+2", 31]] });
  expect(fake.queries[0]).not.toHaveProperty("timeDimensions");
  expect(await attach(flat, proposed.preview)).toMatchObject({ ok: true });
  const copy = { op: "snapshot", sheetId, name: "Assumptions", id: "copy" };
  expect(await repo.run(owner, edit, { app, revision: 2, ops: [copy] })).toMatchObject({
    ok: true,
    result: { revision: 3 },
  });
  expect(await read("copy", "A2:B2", 3)).toEqual(["=2+2", 31]);
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 3,
      ops: [{ op: "setCells", sheetId: "copy", cells: { B2: { value: 39 } } }],
    }),
  ).toMatchObject({ ok: true });
  expect(await read(sheetId, "B2", 4)).toEqual([31]);
});

it("limits rows before import and refuses stale previews or spoofed results atomically", async () => {
  const small = { ...flat, dataset: { ...flat.dataset, limit: 1 } };
  const first = counts();
  first.data.push(...counts("Store", 42).data);
  fake.replies.push(first, counts("Online"));
  const proposed = await previewOf(small);
  expect(proposed).toMatchObject({ truncated: true, sample: [["Email", 31]] });
  expect(proposed.summary).toMatch(/limit|truncat/iu);
  expect(await attach(small, proposed.preview)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await repo.run(owner, "app.get", { app })).toMatchObject({
    result: { workbook: { revision: 1 } },
  });
});

it("blocks incompatible cubes and ambiguous, missing or unsuitable date selections before loading", async () => {
  for (const input of [
    { ...flat, dataset: { measures: ["orders.count", "refunds.count"] } },
    {
      ...flat,
      dataset: { measures: ["orders.count"], filters: [{ member: "users.id", operator: "set" }] },
    },
  ]) {
    const result = await repo.run(owner, preview, { app, source: input, revision: 1 });
    expect(result).toMatchObject({ error: { code: "invalid_input" } });
    expect(result.ok ? "" : result.error.message).toMatch(/separate tabs/iu);
  }
  for (const input of [
    { ...flat, layout: "monthly" },
    { ...flat, dates: source.dates },
    { ...flat, dataset: { measures: ["orders.channel"] } },
    { ...source, dates: { ...source.dates, compare: "previous_period" } },
    { ...flat, dataset: { dimensions: ["orders.channel"] } },
    {
      ...flat,
      dataset: {
        ...flat.dataset,
        filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
      },
    },
  ]) {
    expect(await repo.run(owner, preview, { app, source: input, revision: 1 })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
  expect(fake.queries).toHaveLength(0);
});

it("refuses edits, snapshots and viewer writes, including one paste spanning other sheets", async () => {
  fake.replies.push(monthly, monthly);
  expect(await attach(source, (await previewOf(source)).preview)).toMatchObject({ ok: true });
  const change = { op: "setCells", sheetId, cells: { D2: { value: 3 } } };
  for (const op of [change, { op: "setSizes", sheetId, sizes: null }]) {
    const result = await repo.run(owner, edit, {
      app,
      revision: 2,
      ops: [{ ...change, sheetId: "sheet-1" }, op],
    });
    expect(result).toMatchObject({ error: { code: "invalid_input" } });
    expect(result.ok ? "" : result.error.message).toContain("read-only");
  }
  const copy = { op: "snapshot", sheetId, id: "copied", name: "Snapshot" };
  expect(await repo.run(owner, edit, { app, revision: 2, ops: [copy] })).toMatchObject({
    error: { code: "restricted" },
  });
  expect(await repo.run(viewer, edit, { app, revision: 2, ops: [copy] })).toMatchObject({
    ok: false,
  });
  expect(await repo.run(other, "app.get", { app })).toMatchObject({
    error: { code: "restricted" },
  });
  expect(await read("sheet-1", "D2", 2)).toEqual([null]);
});
