import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it, onTestFinished } from "bun:test";
import { Value } from "typebox/value";
import {
  WarehouseRefresh,
  WarehousePreview,
  WorkbookReading,
  type WarehouseSource,
} from "@dipper/contracts";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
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
    order: [
      ["orders.channel", "asc"],
      ["orders.country", "asc"],
      ["orders.sold_at", "asc"],
    ],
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

it("breaks metric ties consistently before limiting, reviewing and adding a warehouse tab", async () => {
  const ranked: WarehouseSource = {
    ...flat,
    dataset: { ...flat.dataset, order: [["orders.count", "desc"]], limit: 1 },
  };
  const tied = channels(["Email", 7], ["Store", 7]);
  fake.replies.push(tied, tied, tied);
  const proposed = await previewOf(ranked);
  expect((await previewOf(ranked)).preview).toBe(proposed.preview);
  expect(await attach(ranked, proposed.preview)).toMatchObject({ ok: true });
  expect(fake.queries).toHaveLength(3);
  for (const query of fake.queries) {
    expect(query).toMatchObject({
      order: [
        ["orders.count", "desc"],
        ["orders.channel", "asc"],
      ],
      limit: 2,
    });
  }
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
  for (const op of [
    change,
    { op: "lockSheet", sheetId, locked: false },
    { op: "duplicateSheet", sheetId, id: "copy", name: "Copy" },
    { op: "insertLines", sheetId, axis: "column", start: 1, count: 1 },
    { op: "deleteLines", sheetId, axis: "row", start: 1, count: 1 },
    { op: "moveLines", sheetId, axis: "row", start: 2, count: 1, to: 3 },
    { op: "setSizes", sheetId, sizes: null },
  ]) {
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

const refresh = "app.workbook.refresh";
const force = async (revision: number, confirm?: string) =>
  repo.run(owner, refresh, {
    app,
    revision,
    sheetId,
    ...(confirm !== undefined ? { confirm } : {}),
  });
function channels(...rows: [string, number][]) {
  return { ...counts(), data: rows.flatMap(([label, value]) => counts(label, value).data) };
}
async function fromChannels() {
  const original = channels(["Web", 10], ["Email", 20]);
  fake.replies.push(original, original);
  expect(await attach(flat, (await previewOf(flat)).preview)).toMatchObject({
    result: { revision: 2 },
  });
  return original;
}
async function forecast(at: string, revision = 2) {
  const name = {
    op: "defineRange",
    id: "actual",
    name: "actual_value",
    sheetId,
    range: at,
    protected: false,
  };
  const formula = {
    op: "setCells",
    sheetId: "sheet-1",
    cells: { B1: { formula: "=actual_value*2" }, B2: { formula: "=B1+1" } },
  };
  const total = {
    op: "defineRange",
    id: "total",
    name: "forecast_total",
    sheetId: "sheet-1",
    range: "B2",
    protected: false,
  };
  expect(await repo.run(owner, edit, { app, revision, ops: [name, formula, total] })).toMatchObject(
    { result: { revision: revision + 1 } },
  );
}
async function outcome(revision: number) {
  const result = await force(revision);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  if (!Value.Check(WarehouseRefresh, result.result)) {
    throw new Error("Invalid refresh response");
  }
  return result.result;
}
it("matches reordered categories by identity, appends new categories, recalculates formulas and leaves snapshots alone", async () => {
  const original = await fromChannels();
  fake.replies.push(original);
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 2,
      ops: [{ op: "snapshot", sheetId, id: "copy", name: "Yesterday" }],
    }),
  ).toMatchObject({ result: { revision: 3 } });
  await forecast("B3", 3);
  const changed = channels(["Email", 31], ["Retail", 420], ["Web", 12]);
  fake.replies.push(changed);
  expect(await outcome(4)).toMatchObject({ status: "refreshed", revision: 5 });
  expect(await read(sheetId, "A2:B4", 5)).toEqual(["Web", 12, "Email", 31, "Retail", 420]);
  expect(await read("sheet-1", "B1:B2", 5)).toEqual([62, 63]);
  expect(await read("copy", "B2:B3", 5)).toEqual([10, 20]);
  expect(await repo.run(owner, "app.draft.get", { app })).toMatchObject({ ok: false });
  fake.replies.push(channels(["Web", 12], ["Email", 31], ["Retail", 420]));
  expect(await read("sheet-1", "B2", 5, viewer)).toEqual([63]);
  expect(await force(4)).toMatchObject({ error: { code: "conflict" } });
}, 20000);

it("previews the full impact of a disappearing category and binds approval to the checked result", async () => {
  await fromChannels();
  await forecast("B3");
  const loss = channels(["Web", 11], ["Store", 42]);
  fake.replies.push(loss, channels(["Web", 500]), loss);
  const review = await outcome(3);
  expect(review).toMatchObject({ status: "review", revision: 3 });
  if (review.status !== "review") {
    throw new Error("expected review");
  }
  for (const name of ["Actuals!B3", "actual_value", "Sheet1!B1", "Sheet1!B2", "forecast_total"]) {
    expect(review.affected.join(" ")).toContain(name);
  }
  expect(await read("sheet-1", "B2", 3)).toEqual([41]);
  expect(await force(3, review.confirm)).toMatchObject({ error: { code: "conflict" } });
  expect(await force(3, review.confirm)).toMatchObject({
    result: { status: "refreshed", revision: 4 },
  });
  expect(await read("sheet-1", "B2", 4)).toEqual(["#N/A"]);
  expect(await read(sheetId, "A4:B4", 4)).toEqual(["Store", 42]);
  const restored = channels(["Email", 21], ["Web", 11], ["Store", 42]);
  // A new reader has no cached rows. Their live query sees the restored category before approval.
  fake.replies.push(restored, restored);
  expect(await read("sheet-1", "B2", 4, viewer)).toEqual(["#N/A"]);
  const back = await outcome(4);
  if (back.status !== "review") {
    throw new Error("Expected review before restoring a referenced category");
  }
  fake.replies.push(restored, restored);
  expect(await force(4, back.confirm)).toMatchObject({ result: { status: "refreshed" } });
  expect(await read("sheet-1", "B2", 5)).toEqual([43]);
  expect(await read("sheet-1", "B2", 5, viewer)).toEqual([43]);
}, 30000);

it("keeps month and metric coordinates through a rolling pivot even when the result is reordered", async () => {
  fake.replies.push(monthly, monthly);
  await attach(source, (await previewOf(source)).preview);
  await forecast("D2");
  const shifted = {
    ...monthly,
    data: monthly.data.map((row, i) => ({
      ...row,
      [month]: `2026-${i === 0 ? "11" : "10"}-01T00:00:00.000`,
      "orders.revenue": String(900 - i),
    })),
  };
  fake.replies.push(shifted, shifted);
  const change = await outcome(3);
  if (change.status !== "review") {
    throw new Error("Expected rolling period review");
  }
  expect(change.affected.join(" ")).toContain("Actuals!D2");
  expect(await force(3, change.confirm)).toMatchObject({
    result: { status: "refreshed", revision: 4 },
  });
  expect(await read(sheetId, "E1:F3", 4)).toEqual(["2026-10", "2026-11", 899, 900, 11, 12]);
  expect(await read("sheet-1", "B2", 4)).toEqual(["#N/A"]);
  fake.replies.push(monthly);
  expect(await read(sheetId, "D1:D2", 4, viewer)).toEqual(["Unavailable", "#N/A"]);
}, 25000);

it("keeps the permitted last result stale after a failure and clears the warning on recovery", async () => {
  await fromChannels();
  fake.replies.push({ status: 500, error: "Failed to query upstream" });
  expect(await outcome(2)).toMatchObject({ revision: 2, status: "stale" });
  expect(await repo.run(owner, "app.get", { app })).toMatchObject({
    result: { workbook: { sheets: [{}, { status: { canSnapshot: false } }] } },
  });
  expect(await read(sheetId, "B3", 2)).toEqual([20]);
  fake.replies.push(channels(["Email", 40], ["Web", 10]));
  expect(await outcome(2)).toMatchObject({ revision: 3, status: "refreshed" });
  expect(await read(sheetId, "B3", 3)).toEqual([40]);
});

it("keeps a permitted result stale if the load connection drops after authorization", async () => {
  let online = true;
  const interrupted = await startFakeCube({
    load: (_query, response) => {
      if (online) {
        response.end(JSON.stringify(counts()));
      } else {
        response.destroy();
      }
    },
  });
  onTestFinished(() => {
    interrupted.close();
  });
  interrupted.members.set("everyone", fake.members.get("everyone") ?? []);
  repo = await draftsRepo(interrupted.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Operating plan" });
  expect(await attach(flat, (await previewOf(flat)).preview)).toMatchObject({ ok: true });
  online = false;
  expect(await outcome(2)).toMatchObject({ revision: 2, status: "stale" });
  expect(await read(sheetId, "B2", 2)).toEqual([31]);
});

it("never treats a refused query token as a temporary load failure", async () => {
  await fromChannels();
  for (const status of [401, 403]) {
    fake.replies.push({ status, error: "Authorization failed" });
    expect(await force(2)).toMatchObject({ ok: false, error: { code: "upstream" } });
    fake.replies.push({ status, error: "Authorization failed" });
    expect(await repo.run(owner, "app.get", { app })).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    fake.replies.push(channels(["Web", 10], ["Email", 20]));
    expect(await read(sheetId, "B3", 2)).toEqual([20]);
  }
});

it("reads fresh values when the same reader loses a scope but stays in the same groups", async () => {
  await fromChannels();
  const sam = repo.as(viewer);
  const scoped = { ...sam, person: { ...sam.person, scopes: ["pii"] } };
  const input = { app, sheetId, revision: 2, range: "B3" };
  fake.replies.push(channels(["Web", 10], ["Email", 42]));
  expect(await runCommand("app.workbook.read", input, scoped)).toMatchObject({
    ok: true,
    result: { cells: [{ result: 42 }] },
  });
  fake.replies.push(channels(["Web", 10], ["Email", 20]));
  expect(await read(sheetId, "B3", 2, viewer)).toEqual([20]);
});

it("doesn't trust cached values after a model removal, a scope loss, or a change in app sharing", async () => {
  fake.replies.push(monthly, monthly, monthly);
  await attach(source, (await previewOf(source)).preview);
  await forecast("D2");
  expect(await read("sheet-1", "B2", 3, viewer)).toEqual([36903]);
  expect(
    await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["marketing"] }),
  ).toMatchObject({ ok: false });
  fake.members.set("finance", [{ name: "orders.renamed", kind: "measure", type: "number" }]);
  const removed = await outcome(3);
  expect(removed.status).toBe("blocked");
  expect(removed.affected.join(" ")).toContain("Sheet1!B2");
  expect(
    await repo.run(viewer, "app.workbook.read", {
      app,
      sheetId: "sheet-1",
      revision: 3,
      range: "B2",
    }),
  ).toMatchObject({ ok: false });
  fake.members.set("marketing", [{ name: "orders.revenue", kind: "measure", type: "number" }]);
  const denied = await repo.run(viewer, "app.get", { app });
  expect(denied).toMatchObject({ ok: false, error: { code: "restricted" } });
  expect(JSON.stringify(denied)).not.toMatch(/18451|36903|Paid search/iu);
  expect(await force(3)).toMatchObject({ error: { code: "restricted" } });
}, 20000);

it("reviews a missing category in just one month even when every row and column still exists", async () => {
  const store = monthly.data.map((row) => ({ ...row, "orders.channel": "Store" }));
  const original = { ...monthly, data: [...monthly.data, ...store] };
  const missing = { ...monthly, data: [...monthly.data.slice(0, 1), ...store] };
  fake.replies.push(original, original, missing, missing);
  await attach(source, (await previewOf(source)).preview);
  await forecast("D2");
  const proposal = await outcome(3);
  if (proposal.status !== "review") {
    throw new Error("Expected a warning for the missing September amount");
  }
  expect(proposal.affected).toContain("Actuals!D2");
  expect(await force(3, proposal.confirm)).toMatchObject({ result: { status: "refreshed" } });
  expect(await read(sheetId, "D2:E2", 4)).toEqual(["#N/A", 18452]);
  expect(await read("sheet-1", "B2", 4)).toEqual(["#N/A"]);
  fake.replies.push(original);
  expect(await read(sheetId, "D2:E2", 4, viewer)).toEqual(["#N/A", 18452]);
}, 20000);

it("preserves unavailable warehouse positions as errors through a linked range and SUM", async () => {
  await fromChannels();
  const range = {
    op: "defineRange",
    sheetId,
    id: "counts",
    name: "channel_counts",
    range: "B2:B3",
    protected: false,
  };
  expect(await repo.run(owner, edit, { app, revision: 2, ops: [range] })).toMatchObject({
    ok: true,
  });
  const board = "channel-board";
  await repo.run(owner, "app.workbook.create", { app: board, title: "Channel board" });
  const link = {
    op: "addOutput",
    sheetId: "counts",
    name: "Counts",
    source: { app, id: "counts" },
  };
  const sum = {
    op: "setCells",
    sheetId: "sheet-1",
    cells: { A1: { formula: "=SUM(Counts!A1:A2)" } },
  };
  expect(await repo.run(owner, edit, { app: board, revision: 1, ops: [link, sum] })).toMatchObject({
    ok: true,
  });
  const total = async () =>
    repo.run(owner, "app.workbook.read", {
      app: board,
      revision: 2,
      sheetId: "sheet-1",
      range: "A1",
    });
  expect(await total()).toMatchObject({ result: { cells: [{ result: 30 }] } });
  const onlyWeb = channels(["Web", 10]);
  fake.replies.push(onlyWeb, onlyWeb);
  const review = await outcome(3);
  if (review.status !== "review") {
    throw new Error("Expected review of the linked range");
  }
  expect(review.affected.join(" ")).toContain("Channel board");
  expect(await force(3, review.confirm)).toMatchObject({ result: { status: "refreshed" } });
  expect(await total()).toMatchObject({ result: { cells: [{ result: "#N/A" }] } });
}, 20000);

it("propagates stale warnings through a linked total, then rechecks both the reader and draft owner after access loss", async () => {
  fake.replies.push(monthly, monthly, monthly);
  await attach(source, (await previewOf(source)).preview);
  await forecast("D2");
  const summary = "board";
  const linked = {
    op: "addOutput",
    sheetId: "revenue",
    name: "Revenue",
    source: { app, id: "total" },
  };
  await repo.run(owner, "app.workbook.create", { app: summary, title: "Board" });
  await repo.run(owner, "app.set", { app: summary, visibility: "workspace" });
  expect(await repo.run(owner, edit, { app: summary, revision: 1, ops: [linked] })).toMatchObject({
    ok: true,
  });
  const total = async (who: string) =>
    repo.run(who, "app.workbook.read", {
      app: summary,
      revision: 2,
      sheetId: "revenue",
      range: "A1",
    });
  expect(await total(viewer)).toMatchObject({ result: { cells: [{ result: 36903 }] } });
  fake.replies.push({ status: 500, error: "No warehouse connection" });
  expect(await outcome(3)).toMatchObject({ status: "stale" });
  expect(await total(owner)).toMatchObject({
    result: { cells: [{ result: 36903 }], warnings: [expect.stringContaining("last successful")] },
  });
  const change = {
    op: "setCells",
    sheetId: "sheet-1",
    cells: { B1: { formula: "=actual_value*3" } },
  };
  expect(await repo.run(owner, edit, { app, revision: 3, ops: [change] })).toMatchObject({
    result: { draft: { version: 1 } },
  });
  fake.members.set("finance", []);
  fake.members.set("marketing", [{ name: "orders.revenue", kind: "measure", type: "number" }]);
  for (const denied of [
    await total(viewer),
    await total(owner),
    await repo.run(owner, "app.draft.get", { app }),
    await repo.run(owner, "app.publish", { app, version: 1 }),
  ]) {
    expect(denied).toMatchObject({ ok: false });
    expect(JSON.stringify(denied)).not.toMatch(/36903|55354|18451/);
  }
}, 30000);

it("refuses removing a warehouse tab while a formula still reads it, including remove and replace", async () => {
  await fromChannels();
  const set = { op: "setCells", sheetId: "sheet-1", cells: { A2: { formula: "=Actuals!B2" } } };
  expect(await repo.run(owner, edit, { app, revision: 2, ops: [set] })).toMatchObject({ ok: true });
  const remove = { op: "removeSheet", sheetId };
  expect(await repo.run(owner, edit, { app, revision: 3, ops: [remove] })).toMatchObject({
    error: { code: "invalid_input" },
  });
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 3,
      ops: [remove, { op: "addSheet", sheetId, name: "Actuals" }],
    }),
  ).toMatchObject({ error: { code: "invalid_input" } });
  expect(await read("sheet-1", "A2", 3)).toEqual([10]);
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 3,
      ops: [{ ...set, cells: { A2: null } }, remove],
    }),
  ).toMatchObject({ ok: true });
}, 15000);
