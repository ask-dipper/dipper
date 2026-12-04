import type { LoadList, OneRun } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { sampleHistory } from "../../../../stories/sample-history.ts";
import { ACME_RUNS, FAILED_PRODUCTS_RUN, getSampleRun } from "../../../../stories/sample-runs.ts";
import { DataHealthPage } from "./data-health.tsx";

const RETRY: OneRun = {
  ...FAILED_PRODUCTS_RUN,
  id: "sample-products-retry",
  status: "succeeded",
  queuedAt: "2026-11-18T14:17:30.000Z",
  startedAt: "2026-11-18T14:17:30.000Z",
  endedAt: "2026-11-18T14:18:35.000Z",
};

const LOADS_AFTER_RETRY: LoadList = {
  loads: ACME_LOADS.loads.map((load) =>
    load.name === FAILED_PRODUCTS_RUN.job
      ? {
          ...load,
          lastRun: RETRY,
          schedules: load.schedules.map((schedule) =>
            schedule.name === FAILED_PRODUCTS_RUN.schedule
              ? { ...schedule, lastRun: RETRY }
              : schedule,
          ),
        }
      : load,
  ),
};

const RUNS_AFTER_RETRY = [...ACME_RUNS.runs, RETRY];

/** Each visit starts from the same snapshot. The retry changes only that visit's sample reads. */
function acmeSample() {
  let retried = false;
  const { loadHistory } = sampleHistory("gaps");
  return {
    reads: {
      listLoads: async () => Promise.resolve(retried ? LOADS_AFTER_RETRY : ACME_LOADS),
      calendar: async () =>
        Promise.resolve({ weekStart: "monday" as const, timezone: "America/New_York" }),
      runHistory: async (since: string) =>
        Promise.resolve({
          truncated: false,
          runs: (retried ? RUNS_AFTER_RETRY : ACME_RUNS.runs).filter(
            (run) => (run.endedAt ?? run.startedAt ?? run.queuedAt) >= since,
          ),
        }),
      getRun: async (id: string) => (retried && id === RETRY.id ? RETRY : getSampleRun(id)),
      loadHistory,
    },
    retry: {
      failedRun: FAILED_PRODUCTS_RUN.id,
      successfulRun: RETRY.id,
      simulate: () => {
        retried = true;
      },
    },
  };
}

export function AcmeDataHealthPage(): ReactNode {
  const [sample] = useState(acmeSample);
  return <DataHealthPage sample={sample} now={HEALTH_NOW} />;
}
