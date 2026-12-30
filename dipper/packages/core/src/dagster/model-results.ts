// The report dbt_build's step leaves on each run, as contract.json lists it under dbt_jobs:
// what the run did to every model, when, and why.
import Type, { type Static } from "typebox";
import { Nullable } from "./reply.ts";

/** The label, and the version of what it holds, that contract.json lists under dbt_jobs. */
export const MODEL_RESULTS = { label: "model_results", format: 1 } as const;

export const MODEL_STATUSES = ["built", "failed", "skipped"] as const;
/** The kinds of model that hold rows of their own. A view's rows are read when it is. */
export const STORED_KINDS = ["table", "incremental", "seed", "snapshot"] as const;

const Counts = Type.Object({
  passed: Type.Integer(),
  warned: Type.Integer(),
  failed: Type.Integer(),
  skipped: Type.Integer(),
});

/** What one run said of each model. Reasons and scopes are read as text, so a newer one still shows. */
export const ModelResults = Type.Object({
  format: Type.Literal(MODEL_RESULTS.format),
  read_at: Nullable(Type.String()),
  scope: Type.String(),
  complete: Type.Boolean(),
  models: Type.Array(
    Type.Object({
      id: Type.String(),
      kind: Type.String(),
      status: Type.Enum([...MODEL_STATUSES]),
      started_at: Nullable(Type.String()),
      ended_at: Nullable(Type.String()),
      seconds: Nullable(Type.Number({ minimum: 0 })),
      why: Type.Array(Type.String()),
      loads: Type.Array(Type.Integer({ minimum: 0 }), {
        description:
          "The loads whose data it was the first to read, as places in the report's loads.",
      }),
      loads_known: Type.Boolean(),
    }),
  ),
  unchanged: Type.Array(Type.String()),
  not_loaded: Type.Array(Type.String()),
  last_built: Type.Record(Type.String(), Type.String()),
  tests: Counts,
  loads: Type.Array(
    Type.Object({
      run: Type.String(),
      job: Type.String(),
      ended_at: Type.String(),
    }),
  ),
});
export type ModelResults = Static<typeof ModelResults>;
