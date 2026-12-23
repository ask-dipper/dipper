// Made-up days and history loads for the Data health page's History dialog: Acme on the morning of
// November 18, 2026, in New York (sample-health.ts). Shopify orders keeps its days from 2023 and
// has loaded only those since its refresh was switched on in July. Shopify sessions has every day.
import {
  historyDaysIn,
  historyPlan,
  type HistoryLoad,
  type HistorySpan,
  type LoadHistory,
  type RunHistory,
} from "@dipper/core/browser";
import { ApiError } from "../src/client/api.ts";
import type { HealthCommands } from "../src/client/stack-api.ts";
import { ACME_RUNS } from "./sample-runs.ts";

const TODAY = "2026-11-18";
const ORDERS = "shopify_orders_dlt_load";
const SESSIONS = "shopify_sessions_dlt_load";
const PERSON = "dev@acme.com";

/** How the orders load's days stand in each story. */
export type HistoryState = "never" | "gaps" | "running" | "failed" | "succeeded";

function daysOf(first: string, missing: readonly HistorySpan[]): NonNullable<LoadHistory["days"]> {
  const missingDays = missing.reduce((total, span) => total + historyDaysIn(span), 0);
  return {
    first,
    last: TODAY,
    perRun: 7,
    loaded: historyDaysIn({ from: first, to: TODAY }) - missingDays,
    missingDays,
    missing: [...missing],
  };
}

const FIRST = "2023-01-01";
/** The days before the hourly refresh was switched on, which no history load has loaded. */
const OLD: HistorySpan = { from: FIRST, to: "2026-07-21" };

/** A history load of the old days, before it got anywhere. */
const RUN = {
  id: "kvjtclec",
  ...OLD,
  days: historyDaysIn(OLD),
  loaded: 0,
  failed: 0,
  canceled: 0,
  startedAt: "2026-11-18T11:02:00.000Z",
  startedBy: PERSON,
} as const;

const ORDERS_IN: Readonly<Record<HistoryState, LoadHistory>> = {
  never: { load: ORDERS, days: daysOf(FIRST, [OLD]), historyLoads: [] },
  gaps: {
    load: ORDERS,
    days: daysOf(FIRST, [
      { from: FIRST, to: "2023-01-29" },
      { from: "2024-03-03", to: "2024-03-09" },
      { from: "2025-08-14", to: "2025-08-15" },
    ]),
    historyLoads: [],
  },
  running: {
    load: ORDERS,
    days: daysOf(FIRST, [{ from: "2024-02-25", to: OLD.to }]),
    historyLoads: [{ ...RUN, status: "running", loaded: 420 }],
  },
  failed: {
    load: ORDERS,
    days: daysOf(FIRST, [
      { from: "2024-03-03", to: "2024-03-09" },
      { from: "2025-08-10", to: "2025-08-16" },
    ]),
    historyLoads: [
      {
        ...RUN,
        status: "failed",
        loaded: RUN.days - 14,
        failed: 14,
        startedAt: "2026-11-17T23:02:00.000Z",
        endedAt: "2026-11-18T07:40:00.000Z",
      },
    ],
  },
  succeeded: {
    load: ORDERS,
    days: daysOf(FIRST, []),
    historyLoads: [
      {
        ...RUN,
        status: "succeeded",
        loaded: RUN.days,
        startedAt: "2026-11-17T23:02:00.000Z",
        endedAt: "2026-11-18T07:52:00.000Z",
      },
    ],
  },
};

/** A run of the orders history load, which makes the page read its history for the chip. */
export const RUNS_WITH_HISTORY: RunHistory = {
  ...ACME_RUNS,
  runs: [
    {
      id: "kvjtclec-61",
      job: ORDERS,
      status: "running",
      backfill: true,
      startedBy: PERSON,
      queuedAt: "2026-11-18T14:12:00.000Z",
      startedAt: "2026-11-18T14:12:04.000Z",
    },
    ...ACME_RUNS.runs,
  ],
};

type HistoryCommands = Pick<HealthCommands, "loadHistory" | "startHistory" | "cancelHistory">;

/** A history load started in a story: running, with none of its days loaded yet. */
function startedRun(span: HistorySpan, days: number): HistoryLoad {
  return {
    id: "nw4qa2xm",
    status: "running",
    ...span,
    days,
    loaded: 0,
    failed: 0,
    canceled: 0,
    startedAt: "2026-11-18T14:20:00.000Z",
    startedBy: PERSON,
  };
}

/**
 * Each test or story gets its own histories, with the orders load in one state, so a start or a
 * cancel shows on the next read. A load that reads its source whole has none.
 */
export function sampleHistory(state: HistoryState = "never"): HistoryCommands {
  const histories = new Map<string, LoadHistory>([
    [ORDERS, ORDERS_IN[state]],
    [SESSIONS, { load: SESSIONS, days: daysOf("2024-06-01", []), historyLoads: [] }],
  ]);
  const find = (load: string): LoadHistory => {
    const found = histories.get(load);
    if (found === undefined) {
      throw new ApiError(`There is no load named ${load}.`, { code: "not_found" });
    }
    return found;
  };
  return {
    loadHistory: async (load) => Promise.resolve(find(load)),
    startHistory: async ({ load, from, to, reload }) => {
      const history = find(load);
      if (history.days === undefined) {
        throw new ApiError(`${load} reads its source whole.`, { code: "invalid_input" });
      }
      const plan = historyPlan(history.days, { from, to }, reload);
      if (plan.days === 0) {
        return Promise.resolve({ alreadyLoaded: plan.skipped ?? 0, runs: 0 });
      }
      const historyLoad = startedRun({ from, to }, plan.days);
      histories.set(load, { ...history, historyLoads: [historyLoad, ...history.historyLoads] });
      return Promise.resolve({ historyLoad, alreadyLoaded: plan.skipped ?? 0, runs: plan.runs });
    },
    cancelHistory: async (id) => {
      const history = find(ORDERS);
      const canceling = history.historyLoads.map((each) =>
        each.id === id ? { ...each, status: "canceling" as const } : each,
      );
      histories.set(ORDERS, { ...history, historyLoads: canceling });
      const found = canceling.find((each) => each.id === id);
      if (found === undefined) {
        throw new ApiError("There is no history load with that id.", { code: "not_found" });
      }
      return Promise.resolve(found);
    },
  };
}
