// A synthetic day of dbt builds: orders load every few minutes, touchpoints once a day, and both feed
// a shared attribution table that a sales-only path never reads (concept/data-stack.md#model-builds).
import type { ModelResults } from "../dagster/model-results.ts";
import type { BuildRun } from "../dagster/reads.ts";

export type Reported = ModelResults["models"][number];

export const SALES = "model.acme.fct_sales";
export const ATTRIBUTION = "model.acme.fct_attribution";
export const STAGED_ORDERS = "model.analytics_toolkit.stg_orders";

/** An instant of the synthetic day, as `10:05` in UTC. */
export const at = (time: string): string => `2026-11-18T${time}:00.000Z`;

/** A model dbt built in five minutes, unless told otherwise. */
export const model = (id: string, more: Partial<Reported> = {}): Reported => ({
  id,
  kind: "table",
  status: "built",
  started_at: at("10:00"),
  ended_at: at("10:05"),
  seconds: 300,
  why: ["new_load"],
  inputs: ["raw_orders"],
  since: at("09:45"),
  ...more,
});

export const reportWith = (more: Partial<ModelResults> = {}): ModelResults => ({
  format: 1,
  read_at: at("09:59"),
  scope: "changed_inputs",
  complete: true,
  models: [],
  unchanged: [],
  not_loaded: [],
  last_built: {},
  tests: { passed: 0, warned: 0, failed: 0, skipped: 0 },
  loads_since: at("09:45"),
  loads: [],
  ...more,
});

/** A build the orders load asked for at 9:58, which waited two minutes and took six. */
export const buildRun = (id: string, more: Partial<BuildRun> = {}): BuildRun => ({
  id,
  status: "succeeded",
  askedAt: at("09:58"),
  startedAt: at("10:00"),
  endedAt: at("10:06"),
  tags: { "analytics/after-loads": "orders_load" },
  ...more,
});
