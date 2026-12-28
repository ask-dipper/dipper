// A developer records days copied from another pipeline: checked, reviewed by the same person, and
// only for the days, tables and report they saw.
import { readFile, writeFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import { dagsterPorts } from "../dagster/client.ts";
import type { AdoptOutput, HistoryAdoptions } from "../loads/history-adopt-runner.ts";
import type { LoadHistories, LoadHistory } from "../loads/history.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import { runsWith } from "../test/active-runs.ts";
import { matching } from "../test/matching.ts";
import { setUp } from "../test/sources.ts";

const AnyContract = Type.Record(Type.String(), Type.Unknown());
const LOAD = "shopify_orders_dlt_load";
const ASK = {
  load: LOAD,
  from: "2026-11-01",
  to: "2026-11-10",
  leaveOut: [{ from: "2026-11-04", to: "2026-11-05" }],
};
const SEEN = { preview: "preview-1", rows: 42, emptyDays: 3, unchecked: ["refunds"] };

/** The other sources' loads in the contract the tests start from. */
const OTHERS = {
  klaviyo: { klaviyo_load: {} },
  loop_returns: { loop_returns_dlt_snapshot: {} },
  impact_radius: { impact_radius_actions_load: {} },
  shopify_orders: { [LOAD]: {} },
};

const SETTING = { required: false };
const ADOPTION = {
  name: "source_history_adopt",
  settings: {
    adopt_history: {
      source: { required: true },
      tables: SETTING,
      first_day: { required: true },
      last_day: { required: true },
      leave_out: SETTING,
      mode: { required: true },
      preview_run_id: SETTING,
    },
  },
  metadata: ["source", "tables", "days", "mode", "rows", "absent_tables"],
  metadata_by_table: ["rows", "empty_day_count", "empty_days", "unchecked", "recorded"],
};

const DETAILS = {
  source: "shopify_orders",
  tables: "orders, refunds",
  days: "8",
  mode: "preview",
  absent_tables: "",
  "rows:orders": "30",
  "rows:orders__lines": "10",
  "rows:refunds": "2",
  "empty_day_count:orders": "3",
  "empty_days:orders": "2026-11-02 to 2026-11-03, 2026-11-07",
  "unchecked:refunds": "days",
};

const RUN: OneRun = {
  id: "preview-1",
  job: "source_history_adopt",
  status: "succeeded",
  startedBy: "omar@acme.com",
  queuedAt: "2026-11-18T13:54:00.000Z",
  endedAt: "2026-11-18T13:55:00.000Z",
};

const HISTORY: LoadHistory = {
  load: LOAD,
  days: {
    first: "2026-11-01",
    last: "2026-11-18",
    perRun: 7,
    loaded: 0,
    missingDays: 18,
    missing: [{ from: "2026-11-01", to: "2026-11-18" }],
  },
  historyLoads: [],
};

let base: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  base = await setUp();
});

interface Parts {
  readonly adoption?: object | undefined;
  readonly history?: LoadHistory;
  readonly run?: OneRun;
  readonly output?: AdoptOutput;
  readonly active?: string;
}

async function harness(parts: Parts = {}) {
  const adoption = "adoption" in parts ? parts.adoption : ADOPTION;
  const contract = base.context.sources?.contract ?? "";
  const { history_adoption: _, ...rest } = Value.Parse(
    AnyContract,
    JSON.parse(await readFile(contract, "utf8")),
  );
  await writeFile(
    contract,
    JSON.stringify(adoption === undefined ? rest : { ...rest, history_adoption: adoption }),
  );
  await writeFile(
    `${base.repoDir}/client.yaml`,
    JSON.stringify({ sources: { shopify_orders: { history_start: "2026-11-01" } } }),
  );
  base.loads.list.mockReset().mockResolvedValue([
    {
      name: parts.history?.load ?? LOAD,
      title: "Orders",
      location: "ingestion",
      settings: [],
      schedules: [],
    },
  ]);
  const startAdopt = vi
    .fn<HistoryAdoptions["startAdopt"]>()
    .mockResolvedValue({ id: "new", status: "queued" });
  const adoptOutput = vi.fn<HistoryAdoptions["adoptOutput"]>();
  const get = vi.fn(async () => Promise.resolve(parts.run ?? RUN));
  const active = parts.active === undefined ? [] : [parts.active];
  const context: Context = {
    ...base.context,
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    histories: {
      plan: vi.fn<LoadHistories["plan"]>(),
      read: async () => Promise.resolve(parts.history ?? HISTORY),
      get: vi.fn<LoadHistories["get"]>(),
      start: vi.fn<LoadHistories["start"]>(),
      cancel: vi.fn<LoadHistories["cancel"]>(),
    },
    runs: {
      ...runsWith(
        active.map((job) => ({ id: "busy", job, status: "running", queuedAt: RUN.queuedAt })),
      ),
      get,
      peek: async () => Promise.resolve(parts.run ?? RUN),
    },
    adoptions: { startAdopt, adoptOutput },
  };
  const preview = async (ask: object = ASK) =>
    runCommand("load.history.adopt.preview", ask, context);
  adoptOutput.mockResolvedValue(parts.output ?? { details: DETAILS });
  return { context, startAdopt, adoptOutput, get, preview };
}

/** A harness whose finished preview carries the tag Dipper gave it. */
async function reviewed(parts: Parts = {}) {
  const made = await harness(parts);
  await made.preview();
  const asked = made.startAdopt.mock.calls[0]?.[1]["dipper/adopt-asked"] ?? "";
  made.adoptOutput.mockResolvedValue({ details: DETAILS, ...parts.output, asked });
  made.startAdopt.mockClear();
  const apply = async (change: object = {}) =>
    runCommand("load.history.adopt.apply", { ...ASK, ...SEEN, ...change }, made.context);
  return { ...made, apply };
}

describe("load.history.adopt.preview", () => {
  it("names the source and each day left out, and records nothing", async () => {
    const { preview, startAdopt } = await harness();
    expect(await preview()).toMatchObject({
      ok: true,
      result: { source: "shopify_orders", days: 8, run: { id: "new" } },
    });
    expect(startAdopt.mock.calls[0]?.[0]).toEqual({
      source: "shopify_orders",
      first_day: "2026-11-01",
      last_day: "2026-11-10",
      leave_out: "2026-11-04,2026-11-05",
      mode: "preview",
    });
    expect(startAdopt.mock.calls[0]?.[1]).toMatchObject({ "dipper/started-by": "omar@acme.com" });
  });

  it("says what naming only some tables leads to", async () => {
    const { preview } = await harness();
    expect(await preview()).not.toHaveProperty("result.next", matching(/some tables/u));
    expect(await preview({ ...ASK, tables: ["orders"] })).toHaveProperty(
      "result.next",
      matching(/some tables.*skips tables that already have every requested day/u),
    );
  });

  it.each<[string, object, Parts, string]>([
    ["a toolkit without the job", {}, { adoption: undefined }, "not_set_up"],
    [
      "a toolkit whose report Dipper can't read",
      {},
      { adoption: { ...ADOPTION, metadata_by_table: ["rows"] } },
      "not_set_up",
    ],
    ["today, which isn't over", { to: "2026-11-18" }, {}, "invalid_input"],
    ["a day before the history starts", { from: "2026-10-31" }, {}, "invalid_input"],
    ["a day the calendar lacks", { to: "2026-11-31" }, {}, "invalid_input"],
    [
      "a day left out beyond the copy",
      { leaveOut: [{ from: "2026-11-10", to: "2026-11-11" }] },
      {},
      "invalid_input",
    ],
    ["every day left out", { leaveOut: [{ from: ASK.from, to: ASK.to }] }, {}, "invalid_input"],
    ["a load with no days", {}, { history: { load: LOAD, historyLoads: [] } }, "invalid_input"],
    ["a load that is running", {}, { active: LOAD }, "conflict"],
  ])("refuses %s, and starts nothing", async (_, change, parts, code) => {
    const { preview, startAdopt } = await harness(parts);
    expect(await preview({ ...ASK, ...change })).toMatchObject({ ok: false, error: { code } });
    expect(startAdopt).not.toHaveBeenCalled();
  });
});

describe("load.history.adopt.status", () => {
  const status = async (parts: Parts) =>
    runCommand("load.history.adopt.status", { run: "preview-1" }, (await harness(parts)).context);

  it("reads the rows, the empty days, and what it couldn't check", async () => {
    expect(await status({})).toMatchObject({
      ok: true,
      result: {
        report: {
          tables: ["orders", "refunds"],
          total: 42,
          emptyTotal: 3,
          emptyDays: {
            orders: {
              count: 3,
              spans: [
                { from: "2026-11-02", to: "2026-11-03" },
                { from: "2026-11-07", to: "2026-11-07" },
              ],
            },
          },
          unchecked: { refunds: ["days"] },
          absentTables: [],
          recorded: {},
        },
      },
    });
  });

  const without = (label: string): AdoptOutput => ({
    details: Object.fromEntries(Object.entries(DETAILS).filter(([key]) => key !== label)),
  });
  it.each<[string, AdoptOutput]>([
    ["no report", {}],
    ["empty days cut short", { details: { ...DETAILS, "empty_days:orders": "2026-11-02 to 20" } }],
    [
      "fewer empty days than counted",
      { details: { ...DETAILS, "empty_days:orders": "2026-11-02" } },
    ],
    ["a table unaccounted for", without("unchecked:refunds")],
    ["no absent tables label", without("absent_tables")],
    ["a table's rows missing, though nested rows are there", without("rows:refunds")],
    [
      "a count too large to hold exactly",
      { details: { ...DETAILS, "rows:orders": "9".repeat(17) } },
    ],
    ["a count that isn't one", { details: { ...DETAILS, "rows:orders": "many" } }],
    ["an apply with no count of days", { details: { ...DETAILS, mode: "apply" } }],
  ])("shows a problem in place of a report with %s", async (_, output) => {
    const reply = await status({ output });
    expect(reply).toMatchObject({ ok: true, result: { problem: matching(/whole report/u) } });
    expect(reply).not.toHaveProperty("result.report");
  });

  it.each([
    ["OrderLines", "order_lines"],
    ["stg__orders", "stg__orders"],
    ["Stg__OrderLines", "stg__order_lines"],
    ["stg___orders__", "stg___orders"],
    ["stg__2026_", "stg___2026x"],
    ["lines!!", "linesx"],
  ])("reads %s as dlt stores it, %s", async (table, stored) => {
    const details = {
      ...DETAILS,
      tables: table,
      mode: "apply",
      [`rows:${stored}`]: "3000000000",
      [`empty_day_count:${stored}`]: "0",
      [`empty_days:${stored}`]: "",
      [`recorded:${table}`]: "8",
    };
    const only = Object.fromEntries(
      Object.entries(details).filter(([key]) => !/:(?:orders|refunds)/u.test(key)),
    );
    expect(await status({ output: { details: only } })).toMatchObject({
      ok: true,
      result: { mode: "apply", report: { total: 3_000_000_000, recorded: { [table]: 8 } } },
    });
  });

  it("says an apply's days are recorded when its report is out of reach", async () => {
    const reply = await status({ output: { mode: "apply" } });
    expect(reply).toMatchObject({
      ok: true,
      result: { mode: "apply", note: matching(/days are recorded: don't record them again/u) },
    });
    expect(reply).not.toHaveProperty("result.problem");
  });

  it("reads no events while the run goes, and its reason once it fails", async () => {
    const going = await harness({ run: { ...RUN, status: "running" } });
    const read = async ({ context }: { context: Context }) =>
      runCommand("load.history.adopt.status", { run: "preview-1" }, context);
    expect(await read(going)).toMatchObject({ ok: true, result: { run: { status: "running" } } });
    expect(going.get).not.toHaveBeenCalled();
    expect(going.adoptOutput).not.toHaveBeenCalled();
    const failed = await harness({ run: { ...RUN, status: "failed", reason: "No table." } });
    expect(await read(failed)).toMatchObject({
      ok: true,
      result: { run: { reason: "No table." } },
    });
  });
});

describe("load.history.adopt.apply", () => {
  it("repeats the reviewed preview's settings and names it", async () => {
    const { apply, startAdopt } = await reviewed();
    expect(await apply()).toMatchObject({ ok: true, result: { days: 8, run: { id: "new" } } });
    expect(startAdopt.mock.calls[0]?.[0]).toEqual({
      source: "shopify_orders",
      first_day: "2026-11-01",
      last_day: "2026-11-10",
      leave_out: "2026-11-04,2026-11-05",
      mode: "apply",
      preview_run_id: "preview-1",
    });
  });

  const LACKING = { details: { ...DETAILS, absent_tables: "orders__codes" } };

  it("records a copy without a nested table once the person names it", async () => {
    const { apply } = await reviewed({ output: LACKING });
    expect(await apply({ absentTables: ["orders__codes"] })).toMatchObject({ ok: true });
  });

  it.each<[string, object, Parts]>([
    ["other days", { to: "2026-11-09" }, {}],
    ["the same number of other days", { leaveOut: [{ from: "2026-11-06", to: "2026-11-07" }] }, {}],
    ["other tables", { tables: ["orders"] }, {}],
    ["rows the preview didn't count", { rows: 41 }, {}],
    ["empty days the preview didn't find", { emptyDays: 0 }, {}],
    ["an unchecked table left unsaid", { unchecked: undefined }, {}],
    ["an absent table left unsaid", {}, { output: LACKING }],
    ["an absent table the copy has", { absentTables: ["orders__codes"] }, {}],
    ["someone else's preview", {}, { run: { ...RUN, startedBy: "sam@acme.com" } }],
    ["an old preview", {}, { run: { ...RUN, endedAt: "2026-11-18T13:44:59.000Z" } }],
    ["a failed preview", {}, { run: { ...RUN, status: "failed" } }],
    ["a report cut short", {}, { output: { details: { ...DETAILS, "empty_days:orders": "" } } }],
  ])("refuses %s, and starts nothing", async (_, change, parts) => {
    const { apply, startAdopt } = await reviewed(parts);
    expect(await apply(change)).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(startAdopt).not.toHaveBeenCalled();
  });

  it("refuses another job's run, and anyone who isn't a developer", async () => {
    const { apply } = await reviewed({ run: { ...RUN, job: "source_history_trim" } });
    expect(await apply()).toMatchObject({ ok: false, error: { code: "not_found" } });
    const { context, startAdopt } = await harness();
    const viewer: Context = { ...context, person: { ...context.person, role: "viewer" } };
    for (const [name, input] of [
      ["load.history.adopt.preview", ASK],
      ["load.history.adopt.apply", { ...ASK, ...SEEN }],
      ["load.history.adopt.status", { run: "preview-1" }],
    ] as const) {
      expect(await runCommand(name, input, viewer)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    expect(startAdopt).not.toHaveBeenCalled();
  });
});

describe("load.history", () => {
  it("does not offer or start adoption for a custom connector with days", async () => {
    const load = "pipe_helpdesk_load";
    const { context, preview, startAdopt } = await harness({ history: { ...HISTORY, load } });
    const history = await runCommand("load.history", { load }, context);
    expect(history).toMatchObject({ ok: true, result: { load, days: HISTORY.days } });
    expect(history).not.toHaveProperty("result.canAdopt");
    expect(await preview({ ...ASK, load })).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message: matching(/isn't one of Dipper Connectors' sources/u),
      },
    });
    expect(startAdopt).not.toHaveBeenCalled();
  });

  it("reads one contract for the history options, and reads it fresh on the next request", async () => {
    const { context } = await harness();
    const { sources } = context;
    if (sources === undefined) {
      throw new Error("Expected a test contract");
    }
    let reads = 0;
    const who = {
      ...context,
      sources: {
        ...sources,
        get contract() {
          reads++;
          return sources.contract;
        },
      },
    };
    const read = async () => runCommand("load.history", { load: LOAD }, who);
    expect(await read()).toMatchObject({
      ok: true,
      result: {
        canAdopt: true,
        canExtend: true,
        trimBlocked: matching(/supports history trimming/u),
      },
    });
    // One for load visibility, one for all history options after Dagster's reply.
    expect(reads).toBe(2);
    const { history_adoption: _, ...rest } = Value.Parse(
      AnyContract,
      JSON.parse(await readFile(sources.contract, "utf8")),
    );
    await writeFile(sources.contract, JSON.stringify({ ...rest, drop_jobs: { jobs: {} } }));
    const next = await read();
    expect(next).toMatchObject({
      ok: true,
      result: { canExtend: true, trimBlocked: matching(/no date-cutoff rule/u) },
    });
    expect(next).not.toHaveProperty("result.canAdopt");
    expect(reads).toBe(4);
  });

  it("keeps the adoption offer and Dagster's days when the local history settings are broken", async () => {
    const { context } = await harness();
    await writeFile(`${base.repoDir}/client.yaml`, "sources: [");
    const result = await runCommand("load.history", { load: LOAD }, context);
    expect(result).toMatchObject({
      ok: true,
      result: { days: HISTORY.days, canAdopt: true, trimBlocked: matching(/client.yaml/u) },
    });
    expect(result).not.toHaveProperty("result.canExtend");
  });

  it("offers it to developers, where the toolkit has the job", async () => {
    const { context } = await harness();
    const read = async (as: Context) => runCommand("load.history", { load: LOAD }, as);
    expect(await read(context)).toMatchObject({ ok: true, result: { canAdopt: true } });
    const viewer: Context = { ...context, person: { ...context.person, role: "viewer" } };
    expect(await read(viewer)).not.toHaveProperty("result.canAdopt");
    const { context: older } = await harness({ adoption: undefined });
    expect(await read(older)).not.toHaveProperty("result.canAdopt");
  });
});

describe("the job's report in Dagster", () => {
  const page = (events: object[], hasMore = false, cursor = "1") => ({ events, hasMore, cursor });
  const run = (eventConnection: object) => ({
    runOrError: {
      __typename: "Run",
      runId: "preview-1",
      status: "SUCCESS",
      jobName: "source_history_adopt",
      creationTime: 1,
      startTime: 1,
      endTime: 2,
      hasTerminatePermission: true,
      tags: [{ key: "dipper/adopt-asked", value: "asked" }],
      eventConnection,
    },
  });
  const read = async (mode: "preview" | "apply", ...replies: object[]) => {
    const dagster = await startFakeDagster();
    const asked = {
      runOrError: {
        __typename: "Run",
        runConfigYaml: `ops:\n  adopt_history:\n    config:\n      mode: ${mode}\n`,
        tags: [{ key: "dipper/adopt-asked", value: "asked" }],
      },
    };
    dagster.replies.push(...[asked, ...replies].map((data) => ({ body: { data } })));
    try {
      return await dagsterPorts(dagster.url).adoptions.adoptOutput("preview-1");
    } finally {
      dagster.close();
    }
  };

  it("is read whole, with its long and its empty values, past the recorded days", async () => {
    const long = Array.from({ length: 200 }, () => "2026-11-02").join(", ");
    const output = {
      __typename: "ExecutionStepOutputEvent",
      stepKey: "adopt_history",
      metadataEntries: [
        { label: "days", intValue: 8 },
        { label: "rows:orders", intValue: null, intRepr: "3000000000" },
        { label: "absent_tables", text: "" },
        { label: "empty_days:orders", text: long },
        { label: "rows", jsonString: "{}" },
      ],
    };
    expect(
      await read("preview", run(page([], true)), {
        logsForRun: { __typename: "EventConnection", ...page([output], false, "2") },
      }),
    ).toEqual({
      asked: "asked",
      mode: "preview",
      details: {
        days: "8",
        "rows:orders": "3000000000",
        absent_tables: "",
        "empty_days:orders": long,
      },
    });
  });

  it("is left out where it lies beyond the events Dipper reads", async () => {
    const more = Array.from({ length: 9 }, (_, index) => ({
      logsForRun: { __typename: "EventConnection", ...page([], true, String(index + 2)) },
    }));
    expect(await read("apply", run(page([], true)), ...more)).toEqual({
      asked: "asked",
      mode: "apply",
    });
  });

  it("is left out where Dagster can't give an apply's events, and a preview's failure is said", async () => {
    const broken = { logsForRun: { __typename: "PythonError" } };
    expect(await read("apply", run(page([], true)), broken)).toEqual({
      asked: "asked",
      mode: "apply",
    });
    const failure = await read("preview", run(page([], true)), broken).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "upstream" });
  });

  it("says to upgrade Dipper Connectors where Dagster has no such job", async () => {
    const dagster = await startFakeDagster();
    dagster.replies.push({
      body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] } } },
    });
    const { context } = await harness();
    const { adoptions } = dagsterPorts(dagster.url);
    const reply = await runCommand("load.history.adopt.preview", ASK, { ...context, adoptions });
    dagster.close();
    expect(reply).toMatchObject({
      ok: false,
      error: { code: "not_set_up", message: matching(/upgrades Dipper Connectors/u) },
    });
  });
});

it("records only the load's own table, for a source with a load for each", async () => {
  const { context, startAdopt } = await harness();
  const contract = context.sources?.contract ?? "";
  const { startable_jobs: _, ...rest } = Value.Parse(
    AnyContract,
    JSON.parse(await readFile(contract, "utf8")),
  );
  const bySource = { bigquery: { "bigquery_<connection>_<table>_load": {} } };
  await writeFile(
    contract,
    JSON.stringify({
      ...rest,
      startable_jobs: { role_tag: "analytics/job-role", by_source: { ...OTHERS, ...bySource } },
    }),
  );
  await writeFile(
    `${base.repoDir}/client.yaml`,
    JSON.stringify({ sources: { bigquery: { vendor: { tables: { items: {}, orders: {} } } } } }),
  );
  const load = "bigquery_vendor_items_load";
  base.loads.list.mockResolvedValue([
    { name: load, title: "Items", location: "ingestion", settings: [], schedules: [] },
  ]);
  const ask = { ...ASK, load };
  expect(await runCommand("load.history.adopt.preview", ask, context)).toMatchObject({ ok: true });
  expect(startAdopt.mock.calls[0]?.[0]).toMatchObject({
    source: "bigquery.vendor",
    tables: "items",
  });
  const other = { ...ask, tables: ["orders"] };
  expect(await runCommand("load.history.adopt.preview", other, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});
