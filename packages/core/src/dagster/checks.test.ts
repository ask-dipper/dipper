// latestCheck reads the nodes of a dbt_check run as Pipelines reports them (dagster/checks.ts).
import { describe, expect, it } from "bun:test";
import { latestCheck } from "./checks.ts";

/** A failed dbt_check run whose report names these nodes, as Pipelines writes them. */
function failedWith(nodes: unknown[]) {
  return {
    run: {
      runId: "r1",
      status: "FAILURE",
      startTime: 1,
      endTime: 2,
      tags: [{ key: "dipper/dbt-draft-version", value: "2" }],
    },
    event: {
      __typename: "ExecutionStepFailureEvent",
      failureMetadata: {
        description: "dbt build failed with exit code 1",
        metadataEntries: [{ label: "nodes", jsonString: JSON.stringify(nodes) }],
      },
    },
  };
}

describe("latestCheck", () => {
  it("names why a model failed, as Pipelines reports it", () => {
    const message = 'Binder Error: Values list "v" does not have a column named "updated"';
    const check = latestCheck(
      failedWith([
        { node: "model.c.dim_skus", status: "error", rows: null, failures: null, message },
        { node: "test.c.t", status: "pass", rows: null, failures: 0, message: null },
      ]),
    );
    expect(check?.nodes).toEqual([
      { node: "model.c.dim_skus", status: "error", message },
      { node: "test.c.t", status: "pass", failures: 0 },
    ]);
  });

  it("reads a report from before Pipelines gave messages", () => {
    const check = latestCheck(
      failedWith([{ node: "model.c.m", status: "error", rows: null, failures: null }]),
    );
    expect(check?.nodes).toEqual([{ node: "model.c.m", status: "error" }]);
  });
});
