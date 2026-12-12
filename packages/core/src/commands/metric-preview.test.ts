// draft.preview of a metric over a made-up client repo and a fake Cube.
import { mkdir, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context, Envelope } from "../command.ts";
import { CubeQuery } from "../cube/schema.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { draftsOf, storesIn } from "../test/metric-repo.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, supportContext } from "./client-repo.ts";

const SALES = `cubes:
  - name: sales
    sql_table: lake.marts.fct_sales
    meta: { date: sold_at }
    measures:
      - name: units
        title: Units
        sql: quantity
        type: sum
      - name: revenue
        title: Revenue
        sql: "{CUBE}.amount"
        type: sum
      - name: cost
        title: Cost
        sql: unit_cost
        type: sum
    dimensions:
      - name: sold_at
        sql: sold_at
        type: time
    access_policy:
      - group: everyone
        member_level: { includes: "*", excludes: [cost] }
      - group: finance
        member_level: { includes: "*" }
`;

const STOCK = `cubes:
  - name: stock
    sql_table: lake.marts.dim_stock
    measures:
      - name: items
        title: Items
        type: count
`;

const RETURNS = {
  cube: "sales",
  title: "Refunded revenue",
  description: "Revenue of sales that were refunded.",
  type: "sum",
  sql: "amount",
  filter: "is_refunded",
  format: "currency",
  better: "lower",
};

const fake = fakeCube(({ members }) => {
  members.set(
    "everyone",
    ["sales.units", "sales.revenue", "sales.refunded_revenue", "stock.items", "stock.spare"].map(
      (name) => ({ name, kind: "measure" as const }),
    ),
  );
  members.get("everyone")?.push({ name: "sales.sold_at", kind: "dimension", type: "time" });
  members.set("finance", [{ name: "sales.cost", kind: "measure" }]);
});

async function repoWithModel(): Promise<string> {
  const repoDir = await clientRepo(false);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await writeFile(join(repoDir, "model", "cubes", "sales.yml"), SALES);
  await writeFile(join(repoDir, "model", "cubes", "stock.yml"), STOCK);
  return repoDir;
}

const stores = (repoDir: string) => ({
  cubeDrafts: draftsOf(repoDir),
  draftStores: storesIn(repoDir),
});
const omar = (repoDir: string): Context => ({
  ...fake.as("omar@acme.com", repoDir),
  ...stores(repoDir),
});

/** Drafts the metric, then previews that draft, as the same person. */
async function previewDrafted(
  { compare, ...draft }: Record<string, unknown>,
  context: Context,
): Promise<Envelope> {
  const drafted = await runCommand("metric.draft", draft, context);
  if (!drafted.ok) {
    throw new Error(`metric.draft refused: ${drafted.error.message}`);
  }
  const { name } = Value.Parse(Type.Object({ name: Type.String() }), drafted.result);
  return runCommand(
    "draft.preview",
    { kind: "metric", name, ...(compare === undefined ? {} : { compare }) },
    context,
  );
}

const PreviewQuery = Type.Object({
  measures: Type.Array(Type.String()),
  timeDimensions: CubeQuery.properties.timeDimensions,
});

/** Cube's answer to a query: one row of 7s, or two months of them when it asks by month. */
const answer = (query: unknown): Record<string, unknown> => answering(query, 7);

/** The same answer with another number in each cell. */
function answering(query: unknown, value: number): Record<string, unknown> {
  const { measures: names, timeDimensions } = Value.Parse(PreviewQuery, query);
  const row = Object.fromEntries(names.map((name) => [name, value]));
  const months = timeDimensions?.some(({ granularity }) => granularity === "month") ?? false;
  const key = "sales.sold_at.month";
  return {
    annotation: {
      measures: Object.fromEntries(names.map((name) => [name, { title: name, type: "number" }])),
      dimensions: {},
      timeDimensions: months ? { [key]: { title: "Month", type: "time" } } : {},
    },
    data: months
      ? ["2025-11-01T00:00:00.000", "2025-12-01T00:00:00.000"].map((m) => ({ [key]: m, ...row }))
      : [row],
  };
}

describe("draft.preview of a metric", () => {
  it("compares a new metric over the last 30 days and 12 months without publishing it", async () => {
    const repoDir = await repoWithModel();
    fake.replies.push(answer, answer);
    const preview = await previewDrafted(RETURNS, omar(repoDir));
    const row = { "sales.refunded_revenue": 7, "sales.revenue": 7 };
    expect(preview).toMatchObject({
      ok: true,
      result: {
        name: "sales.refunded_revenue",
        description: "Revenue of sales that were refunded.",
        sql: "amount",
        filter: "is_refunded",
        visibleTo: ["everyone"],
        // The cube's other sum of the amount column.
        comparedWith: ["sales.revenue"],
        days: { from: "2026-10-19", to: "2026-11-17" },
        months: { from: "2025-11-01", to: "2026-10-31" },
        total: { rows: [row] },
        byMonth: { rows: [row, row] },
      },
    });
    expect(preview).not.toHaveProperty("result.before");
    expect(fake.queries).toHaveLength(2);
    for (const period of [
      { dateRange: ["2026-10-19", "2026-11-17"] },
      { dateRange: ["2025-11-01", "2026-10-31"], granularity: "month" },
    ]) {
      expect(fake.queries).toContainEqual<unknown>(
        expect.objectContaining({ timeDimensions: [{ dimension: "sales.sold_at", ...period }] }),
      );
    }

    expect(await readFile(join(repoDir, "model", "cubes", "sales.yml"), "utf8")).toBe(SALES);
    expect(await readdir(draftsOf(repoDir))).toEqual([]);
  });

  it("shows the metrics the calculation names, or the ones the person names", async () => {
    const repoDir = await repoWithModel();
    fake.members.get("everyone")?.push({ name: "sales.price", kind: "measure" });
    const price = {
      ...RETURNS,
      title: "Price",
      type: "number",
      sql: "{revenue} / NULLIF({units}, 0)",
      filter: undefined,
    };
    fake.replies.push(answer, answer, answer, answer);
    const draft = Object.fromEntries(Object.entries(price).filter(([, v]) => v !== undefined));
    expect(await previewDrafted(draft, omar(repoDir))).toMatchObject({
      ok: true,
      result: { comparedWith: ["sales.revenue", "sales.units"] },
    });
    expect(
      await previewDrafted({ ...draft, compare: ["sales.units"] }, omar(repoDir)),
    ).toMatchObject({ ok: true, result: { comparedWith: ["sales.units"] } });
  });

  it("shows a metric the model already has as it is now, beside what the draft makes it", async () => {
    const repoDir = await repoWithModel();
    // Cube answers 7 from the draft, and 5 from the live model, which it is asked without one.
    const live = (query: unknown): Record<string, unknown> => answering(query, 5);
    fake.replies.push(answer, answer, live, live);
    const net = { ...RETURNS, name: "revenue", title: "Net revenue", filter: "NOT is_refunded" };
    const preview = await previewDrafted(net, omar(repoDir));
    expect(preview).toMatchObject({
      ok: true,
      result: {
        name: "sales.revenue",
        comparedWith: ["sales.units"],
        total: { rows: [{ "sales.revenue": 7 }] },
        before: {
          total: { columns: [{ name: "sales.revenue" }], rows: [{ "sales.revenue": 5 }] },
        },
      },
    });
    expect(fake.queries).toHaveLength(4);
  });

  it("gives a cube with no date one number over all time", async () => {
    const repoDir = await repoWithModel();
    fake.replies.push(answer);
    const spare = {
      ...RETURNS,
      cube: "stock",
      title: "Spare",
      sql: "spare",
      filter: "on_hand > 0",
    };
    const preview = await previewDrafted(spare, omar(repoDir));
    expect(preview).toMatchObject({
      ok: true,
      result: {
        comparedWith: ["stock.items"],
        total: { rows: [{ "stock.spare": 7 }] },
        byMonth: null,
      },
    });
    expect(preview).not.toHaveProperty("result.days");
    expect(preview).not.toHaveProperty("result.months");
    expect(fake.queries).toHaveLength(1);
  });

  it("gives no numbers to someone whose groups wouldn't see the metric", async () => {
    const repoDir = await repoWithModel();
    const support = { ...supportContext(repoDir, fake.cube), ...stores(repoDir) };
    const costly = { ...RETURNS, title: "Refunded cost", sql: "unit_cost" };
    const preview = await previewDrafted(costly, support);
    expect(preview).toMatchObject({
      ok: true,
      result: {
        visibleTo: ["finance"],
        hidden:
          "You can't see this metric's numbers. It would be for finance, and you aren't in that group.",
        total: null,
        byMonth: null,
      },
    });
    expect(fake.queries).toHaveLength(0);
  });

  it("removes a draft that a cut-off run left over an hour ago", async () => {
    const repoDir = await repoWithModel();
    const [old, recent] = ["old-draft", "recent-draft"].map((name) =>
      join(draftsOf(repoDir), name),
    );
    await mkdir(old ?? "", { recursive: true });
    await mkdir(recent ?? "", { recursive: true });
    // The tests' clock is Nov 18, 2026, 2 p.m. UTC.
    await utimes(old ?? "", new Date("2026-11-18T12:00:00Z"), new Date("2026-11-18T12:00:00Z"));
    await utimes(recent ?? "", new Date("2026-11-18T13:30:00Z"), new Date("2026-11-18T13:30:00Z"));
    fake.replies.push(answer, answer);
    await previewDrafted(RETURNS, omar(repoDir));
    expect(await readdir(draftsOf(repoDir))).toEqual(["recent-draft"]);
  });
});
