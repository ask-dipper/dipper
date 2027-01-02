// What dbt.check.list makes of dbt_check_sweep's reports.
import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import type { Ask } from "./ask.ts";
import { latestTables } from "./check-tables.ts";

const BUILD = {
  namespace: "production_check_fct_orders",
  name: "fct_orders",
  schemas: ["production_check_fct_orders_marts"],
  state: "recent",
  run: "run-1",
  status: "SUCCESS",
  ended: "2026-11-18T10:40:00+00:00",
  expires: "2026-11-19T10:40:00+00:00",
  bytes: 10,
  problem: null,
};

interface Sweep {
  readonly status: string;
  /** Unset for a run that broke before it reported. */
  readonly builds?: readonly unknown[];
  readonly drops?: boolean;
}

/** A Dagster whose sweeps, newest first, are these. */
function dagster(sweeps: readonly Sweep[]): Ask {
  return async ({ variables }, schema) => {
    const asked = JSON.stringify(variables);
    const sweep = sweeps.find(({ status }) => asked.includes(status));
    const metadataEntries = [
      { label: "drops", boolValue: sweep?.drops ?? false },
      { label: "builds", jsonString: JSON.stringify(sweep?.builds) },
    ];
    const events =
      sweep?.builds === undefined
        ? []
        : [
            sweep.status === "FAILURE"
              ? { __typename: "ExecutionStepFailureEvent", failureMetadata: { metadataEntries } }
              : { __typename: "ExecutionStepOutputEvent", metadataEntries },
          ];
    const run = { runId: "sweep", status: sweep?.status, startTime: 1, endTime: 2, tags: [] };
    const eventConnection = { events, cursor: "", hasMore: false };
    return Promise.resolve(
      Value.Parse(schema, {
        runsOrError: {
          __typename: "Runs",
          results: sweep === undefined ? [] : [{ ...run, eventConnection }],
        },
      }),
    );
  };
}

it("lists the builds largest first, without the ones it deleted or what it can't say", async () => {
  const unmatched = {
    ...BUILD,
    namespace: "production_check_old",
    state: "unmatched",
    ...{ name: null, run: null, status: null, ended: null, expires: null, bytes: 99 },
  };
  const gone = { ...BUILD, namespace: "production_check_gone", state: "dropped" };
  const ask = dagster([{ status: "SUCCESS", builds: [BUILD, gone, unmatched], drops: true }]);

  expect(await latestTables(ask, undefined)).toEqual({
    asOf: "1970-01-01T00:00:02.000Z",
    deletes: true,
    checks: [
      { namespace: "production_check_old", state: "unmatched", bytes: 99 },
      {
        namespace: "production_check_fct_orders",
        name: "fct_orders",
        state: "recent",
        run: "run-1",
        status: "succeeded",
        endedAt: "2026-11-18T10:40:00+00:00",
        expiresAt: "2026-11-19T10:40:00+00:00",
        bytes: 10,
      },
    ],
  });
});

it("gives an expired build no end, and a failed one its reason", async () => {
  const failed = { ...BUILD, state: "failed", problem: "Insufficient privileges" };
  const ask = dagster([{ status: "FAILURE", builds: [failed, { ...BUILD, state: "expired" }] }]);
  const { checks } = await latestTables(ask, undefined);
  expect(checks.map(({ state, expiresAt, problem }) => [state, expiresAt, problem])).toEqual([
    ["failed", undefined, "Insufficient privileges"],
    ["expired", undefined, undefined],
  ]);
});

it("reads the last good report where the newest run broke before it made one", async () => {
  const ask = dagster([{ status: "FAILURE" }, { status: "SUCCESS", builds: [BUILD] }]);
  expect((await latestTables(ask, undefined)).checks).toHaveLength(1);
});

it("lists nothing, and no time, before the first report", async () => {
  expect(await latestTables(dagster([]), undefined)).toEqual({ checks: [] });
});
