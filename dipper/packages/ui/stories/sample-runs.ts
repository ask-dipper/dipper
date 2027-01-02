// Acme's made-up runs for the Data health page's timeline, as Dagster has them at HEALTH_NOW
// (sample-health.ts): a day of hourly order loads with one failure, two weeks of history, a
// session load running, and a build waiting behind it.
import type { OneRun, RunHistory } from "@dipper/core/browser";

type PastRun = RunHistory["runs"][number];

const HOUR = 3_600_000;
const iso = (at: number): string => new Date(at).toISOString();

/** 9:07 AM in New York on the sample's day: the latest hourly load of orders. */
const LATEST_ORDERS = Date.parse("2026-11-18T14:07:00.000Z");
/** The hourly load that failed, six hours before the latest. */
const FAILED_AGO = 6;

/** A finished load of orders. One that failed stopped after 21 seconds. */
function orderLoad(id: string, queued: number, failed: boolean, tookMs: number): PastRun {
  return {
    id,
    job: "shopify_orders_dlt_load",
    status: failed ? "failed" : "succeeded",
    schedule: "shopify_orders_refresh_schedule",
    queuedAt: iso(queued),
    startedAt: iso(queued + 2000),
    endedAt: iso(queued + (failed ? 21_000 : tookMs)),
  };
}

/** One hourly load of orders, `ago` hours before the latest. */
function ordersRun(ago: number): PastRun {
  const id = ago === 0 ? "r-1" : `orders-${String(ago)}`;
  const tookMs = 41_000 + (ago % 3) * 60_000;
  return orderLoad(id, LATEST_ORDERS - ago * HOUR, ago === FAILED_AGO, tookMs);
}

const SESSIONS: PastRun = {
  id: "r-3",
  job: "shopify_sessions_dlt_load",
  status: "running",
  startedBy: "maya@acme.com",
  queuedAt: "2026-11-18T14:18:55.000Z",
  startedAt: "2026-11-18T14:19:00.000Z",
};

const BUILD: PastRun = {
  id: "build-1",
  job: "dbt_build",
  status: "queued",
  sensor: "dbt_build_after_loads",
  queuedAt: "2026-11-18T14:19:30.000Z",
  waiting: {
    place: 1,
    why: "Only one run goes at a time here, and 1 run is ahead of it.",
    behind: [{ id: "r-3", job: "shopify_sessions_dlt_load", status: "running" }],
  },
};

const history = (id: string, partition: string, from: string, to: string): PastRun => ({
  id,
  job: "shopify_orders_history",
  status: "succeeded",
  backfill: true,
  partition,
  queuedAt: from,
  startedAt: from,
  endedAt: to,
});

export const FAILED_PRODUCTS_RUN = {
  id: "r-2",
  job: "shopify_products_dlt_load",
  status: "failed",
  schedule: "shopify_products_refresh_schedule",
  queuedAt: "2026-11-18T06:30:00.000Z",
  startedAt: "2026-11-18T06:30:00.000Z",
  endedAt: "2026-11-18T06:31:10.000Z",
} as const satisfies PastRun;

/** Newest first, as run.history gives them. */
export const ACME_RUNS: RunHistory = {
  truncated: false,
  runs: [
    BUILD,
    SESSIONS,
    ordersRun(0),
    ordersRun(1),
    history("history-2", "2026-10-12", "2026-11-18T12:02:00.000Z", "2026-11-18T12:53:00.000Z"),
    ordersRun(2),
    history("history-1", "2026-10-05", "2026-11-18T11:10:00.000Z", "2026-11-18T12:01:00.000Z"),
    ...Array.from({ length: 21 }, (_, at) => ordersRun(at + 3)),
    FAILED_PRODUCTS_RUN,
  ],
};

/** One batch running and 200 queued in a single history load. */
export const MANY_HISTORY_BATCHES: RunHistory = {
  truncated: false,
  runs: [
    ...Array.from({ length: 201 }, (_, index): PastRun => {
      const remaining = 200 - index;
      return {
        id: `batch-${String(index)}`,
        job: "shopify_orders_dlt_load",
        backfill: true,
        backfillId: "earlier-orders",
        queuedAt: "2026-11-18T14:18:55.000Z",
        status: remaining === 0 ? "running" : "queued",
        ...(remaining === 0 ? { startedAt: "2026-11-18T14:19:00.000Z" } : {}),
        partitionRange: {
          first: iso(Date.UTC(2022, 9, 1 + remaining * 7)).slice(0, 10),
          last: iso(Date.UTC(2022, 9, 7 + remaining * 7)).slice(0, 10),
        },
      };
    }),
    ...ACME_RUNS.runs,
  ],
};

const FIVE_MINUTES = 300_000;

/** One load of orders on a five-minute schedule, `ago` loads before the latest. */
function quickRun(ago: number): PastRun {
  const queued = Date.parse("2026-11-18T14:15:00.000Z") - ago * FIVE_MINUTES;
  return orderLoad(`quick-${String(ago)}`, queued, ago === 9, 38_000 + (ago % 4) * 25_000);
}

/** Orders loading every five minutes for a day, beside the session load and the waiting build. */
export const FIVE_MINUTE_RUNS: RunHistory = {
  truncated: false,
  runs: [BUILD, SESSIONS, ...Array.from({ length: 288 }, (_, at) => quickRun(at))],
};

const DAY = "2026-11-18T";

/** Three loads on a separate worker: one waits for another's API limit, one's models build. */
export const STAGED_RUNS: RunHistory = {
  truncated: false,
  runs: [
    {
      id: "staged-waiting",
      job: "shopify_products_dlt_load",
      status: "running",
      queuedAt: `${DAY}13:20:00.000Z`,
      startedAt: `${DAY}13:20:00.000Z`,
      stages: [
        {
          stage: "waiting",
          at: `${DAY}13:20:01.000Z`,
          why: "Waiting for shopify_orders, which shares its API limit.",
        },
      ],
    },
    {
      id: "staged-loading",
      job: "shopify_orders_dlt_load",
      status: "running",
      queuedAt: `${DAY}13:20:00.000Z`,
      startedAt: `${DAY}13:20:00.000Z`,
      stages: [{ stage: "loading", at: `${DAY}13:20:00.000Z` }],
    },
    {
      id: "staged-building",
      job: "shopify_sessions_dlt_load",
      status: "running",
      queuedAt: `${DAY}12:40:00.000Z`,
      startedAt: `${DAY}12:40:00.000Z`,
      stages: [
        { stage: "loading", at: `${DAY}12:40:00.000Z` },
        { stage: "waiting", at: `${DAY}13:00:00.000Z`, why: "Another build is going." },
        { stage: "building", at: `${DAY}13:25:00.000Z` },
      ],
    },
  ],
};

/** The same runs on a Dagster that lets Dipper cancel none of them. */
export const START_ONLY_RUNS: RunHistory = {
  ...ACME_RUNS,
  runs: ACME_RUNS.runs.map((run) => ({ ...run, cancelable: false as const })),
};

/** One sample run as run.get gives it, with Dagster's reason where it failed. */
export async function getSampleRun(id: string): Promise<OneRun> {
  const found = ACME_RUNS.runs.find((run) => run.id === id);
  if (found === undefined) {
    return Promise.reject(new Error(`The sample data has no run ${id}.`));
  }
  return Promise.resolve({
    ...found,
    ...(found.status === "failed"
      ? { reason: "Shopify answered 429 Too Many Requests three times in a row." }
      : {}),
  });
}

/** Cancels a sample run, as Dipper would answer: the run, canceled. */
export async function cancelSampleRun(id: string): Promise<OneRun> {
  return { ...(await getSampleRun(id)), status: "canceled" };
}
