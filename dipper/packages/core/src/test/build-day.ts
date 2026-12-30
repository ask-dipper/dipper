// The synthetic day the Lineage views and docs show: orders load every fifteen minutes and rebuild
// sales; touchpoints load once, at 4 a.m. New York time; attribution reads both. One build fails and
// is retried, one is stopped, and one model's time went unrecorded.
import type { BuildRun, BuildRuns } from "../dagster/reads.ts";
import {
  at,
  ATTRIBUTION,
  buildRun,
  model,
  reportWith,
  SALES,
  STAGED_ORDERS,
} from "./build-runs.ts";

const TOUCHPOINTS = "model.acme.fct_touchpoints";
const EXPORT = "model.acme.fct_supplier_costs";

const load = (run: string, time: string) => ({
  run,
  job: "orders_load",
  dataset: "raw_orders",
  ended_at: at(time),
});
const daily = {
  run: "touchpoints-1",
  job: "touchpoints_load",
  dataset: "raw_touchpoints",
  ended_at: at("09:08"),
};
const both = ["raw_orders", "raw_touchpoints"];

/** Before touchpoints arrive, attribution holds the morning's orders and yesterday's touchpoints. */
const early = buildRun("build-1", {
  askedAt: at("08:46"),
  startedAt: at("08:47"),
  endedAt: at("08:56"),
  report: reportWith({
    read_at: at("08:47"),
    loads_since: at("08:30"),
    loads: [load("orders-1", "08:45")],
    models: [
      model(STAGED_ORDERS, {
        kind: "view",
        why: ["project_changed"],
        inputs: [],
        since: at("08:30"),
        started_at: at("08:47"),
        ended_at: at("08:47"),
        seconds: 1.2,
      }),
      model(SALES, { since: at("08:30"), started_at: at("08:48"), ended_at: at("08:50") }),
      model(ATTRIBUTION, {
        since: at("08:30"),
        started_at: at("08:48"),
        ended_at: at("08:55"),
        seconds: 420,
      }),
    ],
    unchanged: [TOUCHPOINTS, EXPORT],
    last_built: {
      [TOUCHPOINTS]: "2026-11-17T09:15:00.000Z",
      [EXPORT]: "2026-11-17T06:00:00.000Z",
    },
    tests: { passed: 14, warned: 0, failed: 0, skipped: 0 },
  }),
});

const failed = buildRun("build-2", {
  status: "failed",
  askedAt: at("09:09"),
  startedAt: at("09:12"),
  endedAt: at("09:19"),
  tags: { "analytics/after-loads": "orders_load, touchpoints_load" },
  report: reportWith({
    read_at: at("09:12"),
    loads_since: at("08:47"),
    loads: [load("orders-2", "09:00"), daily],
    models: [
      model(SALES, {
        since: at("08:47"),
        started_at: at("09:12"),
        ended_at: at("09:14"),
        seconds: 120,
      }),
      model(TOUCHPOINTS, {
        kind: "incremental",
        status: "failed",
        inputs: ["raw_touchpoints"],
        since: "2026-11-17T09:12:00.000Z",
        started_at: at("09:12"),
        ended_at: at("09:18"),
        seconds: 360,
      }),
      model(ATTRIBUTION, {
        status: "skipped",
        why: ["upstream_failed"],
        inputs: both,
        since: at("08:47"),
        started_at: null,
        ended_at: null,
        seconds: null,
      }),
    ],
    unchanged: [EXPORT],
    last_built: {
      [TOUCHPOINTS]: "2026-11-17T09:15:00.000Z",
      [ATTRIBUTION]: at("08:55"),
      [EXPORT]: "2026-11-17T06:00:00.000Z",
    },
  }),
});

const retried = buildRun("build-3", {
  askedAt: at("09:20"),
  startedAt: at("09:21"),
  endedAt: at("09:31"),
  tags: {
    "analytics/after-loads": "orders_load, touchpoints_load",
    "dagster/parent_run_id": "build-2",
    "dagster/retry_number": "1",
  },
  report: reportWith({
    read_at: at("09:21"),
    loads_since: "2026-11-17T09:12:00.000Z",
    loads: [load("orders-2", "09:00"), daily, load("orders-3", "09:15")],
    models: [
      model(SALES, {
        since: at("09:12"),
        started_at: at("09:21"),
        ended_at: at("09:23"),
        seconds: 130,
      }),
      model(TOUCHPOINTS, {
        kind: "incremental",
        inputs: ["raw_touchpoints"],
        since: "2026-11-17T09:12:00.000Z",
        started_at: at("09:21"),
        ended_at: at("09:24"),
        seconds: 200,
      }),
      model(ATTRIBUTION, {
        inputs: both,
        since: at("08:47"),
        started_at: at("09:24"),
        ended_at: at("09:30"),
        seconds: 380,
      }),
    ],
    unchanged: [EXPORT],
    last_built: { [EXPORT]: "2026-11-17T06:00:00.000Z" },
    tests: { passed: 22, warned: 1, failed: 0, skipped: 0 },
  }),
});

/** Nobody recorded how long sales took here. */
const untimed = buildRun("build-4", {
  askedAt: at("09:46"),
  startedAt: at("09:47"),
  endedAt: at("09:50"),
  report: reportWith({
    read_at: at("09:47"),
    loads_since: at("09:21"),
    loads: [load("orders-4", "09:30"), load("orders-5", "09:45")],
    models: [
      model(SALES, {
        since: at("09:21"),
        started_at: null,
        ended_at: null,
        seconds: null,
      }),
    ],
    unchanged: [ATTRIBUTION, TOUCHPOINTS, EXPORT],
    last_built: {
      [ATTRIBUTION]: at("09:30"),
      [TOUCHPOINTS]: at("09:24"),
      [EXPORT]: "2026-11-17T06:00:00.000Z",
    },
  }),
});

const stopped: BuildRun = buildRun("build-5", {
  status: "canceled",
  askedAt: at("10:01"),
  startedAt: at("10:02"),
  endedAt: at("10:03"),
  tags: { "dipper/started-by": "omar@acme.com" },
});

/** An orders load later in the day, which only sales reads anew. */
const salesOnly = (id: string, minute: (offset: number) => string, before: string): BuildRun =>
  buildRun(id, {
    askedAt: minute(0),
    startedAt: minute(1),
    endedAt: minute(4),
    report: reportWith({
      read_at: minute(1),
      loads_since: before,
      loads: [{ ...load(`orders-${id}`, "00:00"), ended_at: minute(0) }],
      models: [
        model(SALES, { since: before, started_at: minute(1), ended_at: minute(3), seconds: 140 }),
      ],
      unchanged: [ATTRIBUTION, TOUCHPOINTS, EXPORT],
      last_built: {
        [ATTRIBUTION]: at("09:30"),
        [TOUCHPOINTS]: at("09:24"),
        [EXPORT]: "2026-11-17T06:00:00.000Z",
      },
    }),
  });

const within = (hour: string) => (offset: number) => at(`${hour}:${String(10 + offset)}`);

/** The day's runs, newest first, as Dagster lists them. */
export const BUILD_DAY: BuildRuns = {
  runs: [
    salesOnly("build-8", within("14"), at("13:11")),
    salesOnly("build-7", within("13"), at("11:11")),
    salesOnly("build-6", within("11"), at("09:47")),
    stopped,
    untimed,
    retried,
    failed,
    early,
  ],
  truncated: false,
};
