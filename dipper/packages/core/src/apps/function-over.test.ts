// An app's datasets that a Python function works out (concept/datasets.md#function-datasets): what
// the function is given, what it may be given, and how its rows are marked. A stand-in plays the
// sandbox.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { unexplained, type App, type DatasetResult } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { functionSandbox, returnedFixture, type Start } from "../functions/fixtures.ts";
import { openDraftStores } from "../commands/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { functionDrafts } from "../functions/stored.ts";
import { contextIn, fixtureRepo } from "../test/client-repo.ts";
import { matching } from "../test/matching.ts";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { checkApp } from "./check.ts";
import { runDataset } from "./run.ts";

const REVENUE = "orders.net_revenue";
const TIME = "orders.ordered_at";
const SAM = "sam@acme.com";

/** Hands its rows back, with a row count beside them. */
const FORECAST = `"""Forecast."""
def run(data: pd.DataFrame, value: str, time: str = "", weeks: int = 6): ...
`;

let cube: FakeCube;
let repoDir: string;
let received: Start[];

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: REVENUE, kind: "measure", type: "number" },
    { name: TIME, kind: "dimension", type: "time", granularities: ["week_sunday"] },
    { name: "orders.email", kind: "dimension", type: "string" },
  ]);
  repoDir = await fixtureRepo();
  received = [];
  await saved("forecast", FORECAST);
});
afterEach(() => {
  cube.close();
});

async function saved(name: string, source: string): Promise<void> {
  await mkdir(join(repoDir, "functions"), { recursive: true });
  await writeFile(join(repoDir, "functions", `${name}.py`), source);
}

const reply = (tables: Record<string, unknown> = rowsOf(3), warnings: string[] = []) => ({
  ...returnedFixture(),
  warnings,
  tables,
});
const rowsOf = (value: number) => ({
  forecast: {
    columns: [{ name: "expected", title: "expected", type: "number" }],
    rows: [{ expected: value }],
  },
});

const as = (more: Partial<Context> = {}, answer: () => unknown = reply): Context => ({
  ...contextIn(repoDir, SAM, cube.cube),
  // A Wednesday.
  now: () => new Date("2026-11-11T17:00:00Z"),
  sandbox: functionSandbox(answer, received),
  ...more,
});

/** Cube's weekly rows, one for each Monday. */
function weeks(mondays: readonly string[], grain = "week") {
  return {
    annotation: {
      measures: { [REVENUE]: { type: "number", title: "Net revenue" } },
      dimensions: {},
      timeDimensions: { [`${TIME}.${grain}`]: { type: "time", title: "Week", granularity: grain } },
    },
    data: mondays.map((day, i) => ({
      [REVENUE]: 10 * (i + 1),
      [`${TIME}.${grain}`]: `${day}T00:00:00.000`,
    })),
  };
}

type Datasets = NonNullable<App["datasets"]>;
const weekly: Datasets[string] = {
  measures: [REVENUE],
  timeDimension: { dimension: TIME, granularity: "week", dateRange: "$range" },
};
const forecast = {
  source: "function",
  function: "workspace.forecast",
  tables: { data: "weekly" },
  params: { value: REVENUE, weeks: "$horizon" },
} as const;

const app = (datasets: Datasets): App => ({
  id: "sales",
  title: "Sales",
  inputs: {
    range: {
      type: "date_range",
      default: { operator: "between", start: "2026-10-19", end: "2026-11-15" },
    },
    horizon: { type: "number" },
  },
  datasets: { weekly, ...datasets },
  layout: [],
});

interface Opened {
  readonly inputs?: Record<string, unknown>;
  readonly context?: Context;
  readonly draft?: boolean;
}

const run = async (
  datasets: Datasets,
  dataset: string,
  { inputs = {}, context = as(), draft }: Opened = {},
): Promise<DatasetResult> => runDataset(context, { app: app(datasets), dataset, inputs, draft });

/** The numbers in the column of them the function was sent, by run. */
const sent = () =>
  received.map(({ given }) => {
    const [, column = ""] = /\[(\d[\d,]*)\]/u.exec(JSON.stringify(given)) ?? [];
    return column.split(",").map(Number);
  });

const MONDAYS = ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"];
const overSql = {
  doubled: { source: "derived", sql: `SELECT * FROM weekly` },
  forecast: { ...forecast, tables: { data: "doubled" }, params: { value: "orders_net_revenue" } },
} as const;

describe("a function dataset", () => {
  it("gets its rows without the unfinished week, and is marked not governed", async () => {
    cube.replies.push(weeks(MONDAYS));
    const result = await run({ forecast }, "forecast", {
      context: as({}, () => reply(rowsOf(3), ["Few weeks."])),
    });
    expect(result).toMatchObject({
      columns: [{ name: "expected", title: "Expected" }],
      current: { rows: [{ expected: 3 }], truncated: false },
      ungoverned: {
        warnings: ["Unfinished periods were left out.", "Few weeks."],
      },
    });
    expect(sent()).toEqual([[10, 20, 30]]);
    // An input without a value is left out, so the function's own default holds.
    expect(received[0]?.given).toMatchObject({ params: { value: REVENUE } });
    expect(JSON.stringify(received[0]?.given)).not.toContain("horizon");
  });

  it("gets the same through SQL, whose own page keeps the unfinished week", async () => {
    cube.replies.push(weeks(MONDAYS), weeks(MONDAYS));
    const result = await run(overSql, "forecast");
    expect(result.ungoverned).toEqual({
      how: ["Forecast."],
      warnings: ["Unfinished periods were left out."],
    });
    expect(sent()).toEqual([[10, 20, 30]]);
    const page = await run(overSql, "doubled");
    expect(page.current.rows).toHaveLength(4);
    expect(page.ungoverned).toBeUndefined();
  });

  it.each([
    ["straight", { forecast }],
    ["through SQL", overSql],
  ])("is refused over a missing week, %s", async (_, datasets) => {
    cube.replies.push(weeks(["2026-10-19", "2026-11-02"]));
    expect(await rejectionOf(run(datasets, "forecast"))).toMatchObject({
      code: "invalid_input",
      message: matching(/weekly has no row for 1 week period: 2026-10-26/u),
    });
    expect(received).toEqual([]);
  });

  it("keeps unfinished weeks and gaps when asked to", async () => {
    cube.replies.push(weeks(["2026-10-19", "2026-11-09"]));
    await run({ forecast: { ...forecast, includeIncomplete: true } }, "forecast");
    expect(sent()).toEqual([[10, 20]]);
  });

  it("runs again when the page's inputs change, and not when they are the same", async () => {
    cube.replies.push(weeks(MONDAYS), weeks(MONDAYS), weeks(MONDAYS));
    const context = as();
    await run({ forecast }, "forecast", { context });
    await run({ forecast }, "forecast", { context });
    expect(received).toHaveLength(1);
    await run({ forecast }, "forecast", { context, inputs: { horizon: 4 } });
    expect(received).toHaveLength(2);
    expect(received[1]?.given).toMatchObject({ params: { weeks: 4 } });
  });

  it("runs over both periods of a comparison", async () => {
    cube.replies.push(weeks(MONDAYS), weeks(["2026-09-21", "2026-09-28"]));
    const range = {
      ...{ operator: "between", start: "2026-10-19", end: "2026-11-08" },
      compare: "previous_period",
    };
    const result = await run({ forecast: { ...forecast, compare: true } }, "forecast", {
      inputs: { range },
    });
    expect(received).toHaveLength(2);
    expect(result.comparison?.rows).toEqual([{ expected: 3 }]);
  });

  it("names a custom week's column as the app does", async () => {
    cube.replies.push(weeks(["2026-10-18", "2026-10-25"], "week_sunday"));
    await run({ forecast }, "forecast", { context: as({ weekStart: "sunday" }) });
    expect(received[0]?.given).toMatchObject({
      tables: { data: { columns: [{ name: `${TIME}.week` }, { name: REVENUE }] } },
    });
  });

  it("holds no contact details where an AI model reads the answer", async () => {
    cube.replies.push({
      annotation: {
        measures: {},
        timeDimensions: {},
        dimensions: { "orders.email": { type: "string", title: "Email" } },
      },
      data: [{ "orders.email": "ana@example.com" }],
    });
    const people = { dimensions: ["orders.email"] };
    const over = { ...forecast, tables: { data: "people" }, params: { value: "x" } };
    await run({ people, forecast: over }, "forecast", {
      context: as({ surface: { name: "chat" } }),
    });
    expect(received).toHaveLength(1);
    expect(JSON.stringify(received)).not.toContain("ana@example.com");
  });

  it("shows the table it names of several, and says which there are", async () => {
    const two = { ...rowsOf(1), error: { columns: [], rows: [] } };
    cube.replies.push(weeks(MONDAYS), weeks(MONDAYS));
    const context = as({}, () => reply(two));
    expect(await rejectionOf(run({ forecast }, "forecast", { context }))).toMatchObject({
      message:
        "Dataset forecast: workspace.forecast returned the tables forecast and error. Name the one to show in the dataset's table.",
    });
    const named = { ...forecast, table: "forecast" };
    expect((await run({ forecast: named }, "forecast", { context })).current.rows).toEqual([
      { expected: 1 },
    ]);
  });

  it("marks SQL over its rows too", async () => {
    cube.replies.push(weeks(MONDAYS));
    const best: Datasets[string] = {
      source: "derived",
      sql: "SELECT max(expected) AS m FROM forecast",
    };
    const result = await run({ forecast, best }, "best");
    expect(result).toMatchObject({
      current: { rows: [{ m: 3 }] },
      ungoverned: { how: ["Forecast."], warnings: ["Unfinished periods were left out."] },
    });
  });

  it("says how in the dataset's own words, which cover what it reads", async () => {
    cube.replies.push(weeks(MONDAYS), weeks(MONDAYS));
    const worded = { ...forecast, how: "Carries the last four weeks forward." } as const;
    const best: Datasets[string] = { source: "derived", sql: "SELECT expected FROM forecast" };
    const how = "Takes the best week of the forecast.";
    expect((await run({ forecast: worded, best }, "best")).ungoverned?.how).toEqual([worded.how]);
    const own = { forecast: worded, best: { ...best, how } };
    expect((await run(own, "best")).ungoverned?.how).toEqual([how]);
    expect(unexplained({ forecast, best }, "best")).toEqual(["forecast"]);
    expect(unexplained(own, "best")).toEqual([]);
  });

  it("starts one run for each of 8, however many read them", async () => {
    const eight = Array.from({ length: 8 }, (_, i) => i);
    const datasets: Datasets = Object.fromEntries(
      eight.flatMap((i): [string, Datasets[string]][] => [
        [`f${String(i)}`, { ...forecast, params: { value: REVENUE, weeks: i + 1 } }],
        [`a${String(i)}`, { source: "derived", sql: `SELECT * FROM f${String(i)}` }],
        [`b${String(i)}`, { source: "derived", sql: `SELECT expected FROM f${String(i)}` }],
      ]),
    );
    const names = Object.keys(datasets);
    cube.replies.push(...names.map(() => weeks(MONDAYS)));
    const context = as();
    const all = await Promise.all(names.map(async (name) => run(datasets, name, { context })));
    expect(all.every(({ ungoverned }) => ungoverned !== undefined)).toBe(true);
    expect(received).toHaveLength(8);
  });

  it("can't be a function that reads for itself, or one that isn't there", async () => {
    await saved("reader", '"""Read."""\nimport dipper\ndef run(data): dipper.query({})\n');
    cube.replies.push(weeks(MONDAYS), weeks(MONDAYS));
    const reader = { ...forecast, function: "workspace.reader", params: {} };
    expect(await rejectionOf(run({ forecast: reader }, "forecast"))).toMatchObject({
      message: matching(/reads for itself/u),
    });
    const missing = { ...forecast, function: "workspace.nope" };
    expect(await rejectionOf(run({ forecast: missing }, "forecast"))).toMatchObject({
      code: "not_found",
    });
  });

  it("uses a draft its author can see, only for the app's own draft", async () => {
    const author = as({ draftStores: openDraftStores(memoryDrafts) });
    await saveDraft(functionDrafts.drafts, author, {
      definition: { name: "workspace.fresh", source: FORECAST },
      expected: undefined,
    });
    const fresh = { ...forecast, function: "workspace.fresh" };
    cube.replies.push(...MONDAYS.map(() => weeks(MONDAYS)));
    expect(
      (await run({ forecast: fresh }, "forecast", { context: author, draft: true })).ungoverned,
    ).toBeDefined();
    expect(
      await rejectionOf(run({ forecast: fresh }, "forecast", { context: author })),
    ).toMatchObject({ code: "not_found" });
  });
});

describe("an app's file", () => {
  const problems = (datasets: object, layout: object[] = []) => {
    const checked = checkApp({ ...app({}), datasets, layout }, "monday");
    return checked.ok ? [] : checked.problems;
  };

  it("may hold function datasets over the ones above", () => {
    expect(problems({ weekly, forecast })).toEqual([]);
  });

  it("is refused where one can't work", () => {
    expect(problems({ forecast, weekly })).toEqual([
      "Dataset forecast gives its function weekly as data, and no dataset above it has that name. In tables, name a dataset declared above forecast.",
    ]);
    expect(problems({ weekly, forecast: { ...forecast, params: { value: "$range" } } })).toEqual([
      "Dataset forecast's value is $range, which needs .start or .end, since range is a date range.",
    ]);
    const { tables: _tables, ...untabled } = forecast;
    expect(problems({ weekly, forecast: untabled }).join(" ")).toContain("tables");
  });

  it("holds at most 8, and no Home badge over one", () => {
    const nine = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`f${String(i)}`, forecast]),
    );
    expect(problems({ weekly, ...nine }).join(" ")).toContain("an app can have 8");
    const badge = {
      ...{ id: "late", type: "kpi", dataset: "worst", field: "m", homeBadge: "Late" },
      at: { x: 0, y: 0, w: 3, h: 2 },
    };
    const worst = { source: "derived", sql: "SELECT max(expected) AS m FROM forecast" };
    expect(problems({ weekly, forecast, worst }, [badge]).join(" ")).toContain(
      "late has a homeBadge",
    );
  });
});
