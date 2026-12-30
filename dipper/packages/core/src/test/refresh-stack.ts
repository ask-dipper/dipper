// A synthetic stack for refresh rules (concept/data-stack.md#refresh-rules). Orders load every 15
// minutes and touchpoints once a day. Both feed attribution. Sales reads only orders. A combined
// table and cube read both paths. A purchasing plan reads live stock and a daily supplier file.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Context } from "../command.ts";
import type { BuildRuns, DagsterAsset, DagsterReads } from "../dagster/reads.ts";
import type { Load, LoadRunner, LoadSchedule } from "../loads/runner.ts";
import { ACCESS } from "./client-repo.ts";
import type { StartedCube } from "./fake-cube.ts";

const ZONE = "America/New_York";

const refresh = (job: string, when: string, cron: string): LoadSchedule => ({
  name: `${job.replace(/_load$/u, "")}_refresh_schedule`,
  title: "Refresh",
  role: "refresh",
  when,
  cron,
  timeZone: ZONE,
  on: true,
});

export const loadOf = (
  name: string,
  title: string,
  schedules: readonly LoadSchedule[],
  more: Partial<Load> = {},
): Load => ({
  name,
  title,
  location: "acme",
  jobRole: "load",
  settings: [],
  schedules: [...schedules],
  ...more,
});

const daily = (job: string, hour: number, when: string) =>
  refresh(job, when, `0 ${String(hour)} * * *`);

export const ORDERS = loadOf("orders_load", "Orders", [
  refresh("orders_load", "Every 15 minutes", "3-59/15 * * * *"),
]);
export const TOUCHPOINTS = loadOf("touchpoints_load", "Touchpoints", [
  daily("touchpoints_load", 4, "Daily at 4:00 AM"),
  {
    ...daily("touchpoints_load", 5, "Weekly"),
    name: "touchpoints_weekly_audit_schedule",
    role: "weekly_audit",
  },
]);
export const STOCK = loadOf("stock_load", "Live stock", [
  refresh("stock_load", "Every 15 minutes", "*/15 * * * *"),
]);
export const SUPPLIERS = loadOf("suppliers_load", "Supplier file", [
  daily("suppliers_load", 6, "Daily at 6:00 AM"),
]);
export const BUDGET = loadOf("budget_load", "Budget sheet", []);
export const BUILD = loadOf("dbt_build", "Build models", [], {
  jobRole: "build",
  sensors: [{ name: "dbt_after_loads", title: "After loads", on: true }],
});

export const LOADS: readonly Load[] = [ORDERS, TOUCHPOINTS, STOCK, SUPPLIERS, BUDGET, BUILD];

const raw = (table: string, job: string): DagsterAsset => ({
  key: `raw/${table}`,
  jobs: [job],
  kinds: ["dlt"],
  dependsOn: [],
});
const ASSETS = [
  raw("orders", "orders_load"),
  raw("touchpoints", "touchpoints_load"),
  raw("stock", "stock_load"),
  raw("suppliers", "suppliers_load"),
  raw("budget", "budget_load"),
];

const model = (name: string, reads: readonly string[], config = "materialized='table'") =>
  [
    `transform/models/marts/${name}.sql`,
    `{{ config(${config}) }}\nselect * from ${reads.map((each) => `{{ ${each} }}`).join(" cross join ")}`,
  ] as const;
const source = (table: string): string => `source('raw', '${table}')`;
const from = (name: string): string => `ref('${name}')`;

const cube = (name: string, table: string) =>
  [
    `model/cubes/${name}.yml`,
    `cubes:\n  - name: ${name}\n    sql_table: lake.marts.${table}\n    measures:\n      - name: count\n        type: count\n`,
  ] as const;
const app = (id: string, title: string, member: string, access = "visibility: workspace") =>
  [
    `apps/${id}/app.yaml`,
    `id: ${id}\ntitle: ${title}\naccess: { ${access} }\ndatasets:\n  d: { measures: [${member}] }\nlayout: []\n`,
  ] as const;

export const CLIENT = `# Acme's stack.
dbt:
  build_after_loads: true # each load's data shows once built
sources:
  orders: {}
`;

const FILES: ReadonlyMap<string, string> = new Map([
  ["access.yaml", ACCESS],
  ["client.yaml", CLIENT],
  [
    "transform/dbt_project.yml",
    "name: acme\nmodels:\n  acme:\n    marts:\n      views:\n        +materialized: view\n",
  ],
  model("fct_sales", [source("orders")]),
  model("fct_attribution", [source("orders"), source("touchpoints")]),
  model("fct_channel_summary", [from("fct_attribution")]),
  model("fct_combined", [from("fct_sales"), from("fct_attribution")]),
  model("fct_events", [source("touchpoints")], "materialized='incremental', unique_key='id'"),
  model(
    "fct_batches",
    [source("orders")],
    "materialized='incremental', incremental_strategy='microbatch'",
  ),
  model("fct_plan", [source("stock"), source("suppliers")]),
  model("fct_budget", [source("orders"), source("budget")]),
  model("fct_unsaid", [source("orders")], "tags=['x']"),
  ["transform/models/marts/views/fct_recent.sql", "select * from {{ ref('fct_sales') }}"],
  cube("sales", "fct_sales"),
  cube("attribution", "fct_channel_summary"),
  cube("combined", "fct_combined"),
  cube("hidden", "fct_attribution"),
  app("sales-only", "Sales only", "sales.count"),
  app("growth", "Growth", "attribution.count"),
  app("board", "Board", "combined.count"),
  app("private", "Private margins", "hidden.count", "visibility: restricted, groups: [finance]"),
]);

/** Writes the stack's client repo, with these files in place of its own. */
export async function writeRefreshRepo(
  repoDir: string,
  more: Readonly<Record<string, string>> = {},
): Promise<string> {
  for (const [file, text] of [...FILES, ...Object.entries(more)]) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  return repoDir;
}

const unexpected = (): never => {
  throw new Error("A preview must not start or change anything.");
};

export interface RefreshStack {
  readonly loads?: readonly Load[];
  readonly builds?: BuildRuns;
  readonly email?: string;
  /** The cubes the person may query. */
  readonly cubes?: readonly string[];
}

/** A developer's context on the stack. Any attempt to change Dagster fails the test. */
export function refreshContext(
  fake: StartedCube,
  repoDir: string,
  { loads = LOADS, builds, email = "omar@acme.com", cubes }: RefreshStack = {},
): Context {
  const seen = cubes ?? ["sales", "attribution", "combined"];
  fake.members.set(
    "everyone",
    seen.map((name) => ({ name: `${name}.count`, kind: "measure" as const })),
  );
  const runner: LoadRunner = {
    list: async () => Promise.resolve([...loads]),
    locations: unexpected,
    start: unexpected,
    switchSchedule: unexpected,
    reload: unexpected,
  };
  const dagster: DagsterReads = {
    jobs: unexpected,
    assets: async () => Promise.resolve([...ASSETS]),
    builds: async () => Promise.resolve(builds ?? { runs: [], truncated: false }),
  };
  return { ...fake.as(email, repoDir), loads: runner, dagster, timezone: ZONE };
}
