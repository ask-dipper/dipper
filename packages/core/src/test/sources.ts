// Pipelines' library as a made-up client sees it, for the source.* commands' tests: a slice of
// contract.json, a client repo whose client.yaml turns on Shopify orders, a settings folder, and a
// Dagster that lists the new source's load once it reloads.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "bun:test";
import { ENCRYPTION, prepareSettings } from "./source-encryption.ts";
import type { Context } from "../command.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import type { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn } from "../commands/client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const INSTANT = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})$";
const SCHEDULE = {
  type: "object",
  additionalProperties: false,
  required: ["start", "refresh"],
  properties: {
    start: { type: "string", pattern: INSTANT },
    refresh: { enum: ["daily", "weekly"] },
  },
};

// A slice of the block shapes Pipelines publishes, as JSON Schema.
const BLOCKS = {
  "sources.klaviyo": {
    type: ["object", "null"],
    additionalProperties: false,
    properties: { schedule: SCHEDULE },
  },
  "sources.loop_returns": {
    type: "object",
    additionalProperties: false,
    required: ["shop_id", "history_start"],
    properties: {
      shop_id: {
        type: "string",
        pattern: "^gid://shopify/Shop/[0-9]+$",
        description: "The Shopify store the returns belong to.",
      },
      history_start: { type: "string", pattern: INSTANT },
      max_removed_rows: { type: "integer", minimum: 0, description: "Defaults to 0." },
    },
  },
  "sources.bigquery.<connection>": {
    type: "object",
    additionalProperties: false,
    required: ["project", "dataset", "billing_project", "location", "tables"],
    properties: {
      project: { type: "string", description: "The project that holds the dataset." },
      dataset: { type: "string", description: "The dataset to read tables from." },
      billing_project: { type: "string", description: "The project queries are billed to." },
      location: { type: "string", description: "The dataset's location." },
      schedule: SCHEDULE,
      tables: {
        type: "object",
        minProperties: 1,
        description: "Each table to load.",
        additionalProperties: {
          type: "object",
          additionalProperties: false,
          required: ["mode"],
          properties: { mode: { enum: ["snapshot", "scd2"] } },
        },
      },
    },
  },
};

// A made-up slice of Pipelines' contract.json, in its shape.
export const TEST_ORDER_WARNINGS = [
  "An earlier order and its details go even if the order was refunded in the retained period.",
  "Some returning customers will count as new. Order counts restart with retained history, and comparisons against removed years are no longer supported.",
];

const CONTRACT = {
  format: 1,
  staging: {
    schema: "<DBT_NAMESPACE>_staging",
    by_source: {
      klaviyo: {
        stg_klaviyo__metrics: [
          { name: "metric_id", type: "varchar" },
          { name: "metric_name", type: "varchar" },
        ],
      },
      shopify_orders: {
        stg_shopify_orders__order_tags: [
          { name: "shop_id", type: "varchar" },
          { name: "order_id", type: "varchar" },
          { name: "tag", type: "varchar" },
        ],
        stg_shopify_orders__orders: [
          { name: "shop_id", type: "varchar" },
          { name: "order_id", type: "varchar" },
          { name: "created_at", type: "timestamp with time zone" },
        ],
      },
    },
  },
  client_yaml: {
    cadences: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
    lanes: {
      klaviyo: "daily",
      shopify_orders: "sub_hourly",
      bigquery: "daily",
      loop_returns: "quarter_hourly",
    },
    connectors: {
      bigquery: "bigquery",
      impact_radius: "impact_radius",
      klaviyo: "klaviyo",
      loop_returns: "loop_returns",
      shopify_orders: "shopify",
    },
    settings: {
      sources: ["bigquery", "impact_radius", "klaviyo", "loop_returns", "shopify_orders"],
      "sources.bigquery.<connection>": [
        "project",
        "dataset",
        "billing_project",
        "location",
        "schedule",
        "tables",
      ],
      "sources.bigquery.<connection>.schedule": ["start", "refresh"],
      "sources.klaviyo": ["schedule"],
      "sources.klaviyo.schedule": ["start", "refresh"],
      "sources.loop_returns": ["shop_id", "history_start", "max_removed_rows"],
      "sources.impact_radius": [],
      "sources.shopify_orders": ["schedule", "refresh_workers", "history_start", "lookback"],
      "sources.shopify_orders.schedule": ["start", "refresh"],
    },
    blocks: BLOCKS,
  },
  drop_jobs: {
    jobs: {
      source_history_trim: {
        sources: { shopify_orders: "shopify-orders" },
        warnings: { shopify_orders: TEST_ORDER_WARNINGS },
      },
    },
  },
  startable_jobs: {
    by_source: {
      bigquery: { "bigquery_<connection>_load": {} },
      klaviyo: { klaviyo_load: {} },
      loop_returns: { loop_returns_dlt_snapshot: {} },
      impact_radius: { impact_radius_actions_load: {} },
      shopify_orders: { shopify_orders_dlt_load: {} },
    },
  },
  secrets_folder: {
    encryption: ENCRYPTION,
    files: {
      bigquery: "bigquery_<connection>.json",
      impact_radius: "impact_radius.json",
      klaviyo: "klaviyo.json",
      loop_returns: "loop_returns.json",
      shopify_orders: "shopify.json",
    },
    forms: {
      "bigquery_<connection>.json": {
        hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
        fields: [
          {
            name: "service_account",
            label: "Service account key",
            description: "The JSON key.",
            secret: true,
            kind: "json",
            required: true,
          },
        ],
      },
      "loop_returns.json": {
        hosts: ["api.loopreturns.com"],
        fields: [
          {
            name: "api_key",
            label: "API key",
            description: "A Loop API key.",
            secret: true,
            kind: "text",
            required: true,
          },
        ],
      },
      "klaviyo.json": {
        hosts: ["a.klaviyo.com"],
        fields: [
          {
            name: "api_key",
            label: "Private API key",
            description: "A private API key.",
            secret: true,
            kind: "text",
            required: true,
            pattern: "pk_.+",
            rule: "a private API key (pk_...)",
          },
        ],
      },
      "shopify.json": {
        hosts: ["{shop_domain}"],
        fields: [
          {
            name: "shop_domain",
            label: "Store domain",
            description: "The store's domain.",
            secret: false,
            kind: "text",
            required: true,
          },
          {
            name: "access_token",
            label: "Access token",
            description: "The token.",
            secret: true,
            kind: "text",
            required: true,
          },
        ],
      },
    },
  },
};

const CLIENT_YAML = `version: 1
client: acme
# Sources the brand loads.
sources:
  shopify_orders:
    schedule:
      start: "2026-01-01T00:00:00Z"
      refresh: hourly
`;

const ORDERS: Load = {
  name: "shopify_orders_dlt_load",
  title: "Shopify orders",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const KLAVIYO: Load = {
  name: "klaviyo_load",
  title: "Klaviyo",
  location: "ingestion",
  settings: [],
  schedules: [
    { name: "klaviyo_schedule", title: "Schedule", when: "Daily", cron: "0 6 * * *", on: false },
  ],
};

function runner(
  reloaded: Awaited<ReturnType<LoadRunner["reload"]>> = { ok: true },
  added: Load = KLAVIYO,
) {
  const list = vi.fn<LoadRunner["list"]>().mockResolvedValueOnce([ORDERS]);
  list.mockResolvedValue(reloaded.ok ? [ORDERS, added] : [ORDERS]);
  return {
    list,
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload: vi.fn<LoadRunner["reload"]>().mockResolvedValue(reloaded),
  };
}

/** The client repo, settings folder, and Dagster a test of source.* runs against. */
export interface SourcesSetUp {
  readonly repoDir: string;
  readonly settingsDir: string;
  readonly loads: ReturnType<typeof runner>;
  readonly context: Context;
  readonly clientYaml: () => Promise<string>;
}

/** Writes a contract.json in a folder of its own, and returns the folder and the file. */
async function contractFile(contract: object): Promise<{ folder: string; file: string }> {
  const folder = await mkdtemp(join(tmpdir(), "dipper-sources-"));
  const file = join(folder, "contract.json");
  await writeFile(file, JSON.stringify(contract));
  return { folder, file };
}

export async function setTrimSources(
  file: string,
  sources: readonly string[] | Record<string, string>,
  warnings: Record<string, readonly string[]> | undefined,
): Promise<void> {
  await writeFile(
    file,
    JSON.stringify({
      ...CONTRACT,
      drop_jobs: { jobs: { source_history_trim: { sources, warnings } } },
    }),
  );
}

/** A contract from a Pipelines that publishes no staging tables. */
export async function contractWithoutStaging(): Promise<string> {
  const { staging: _staging, ...rest } = CONTRACT;
  return (await contractFile(rest)).file;
}

/**
 * Google Sheets' block as Pipelines publishes it: each tab under tables, by the table it loads
 * into, or, in an older Pipelines, in a list of sheets.
 */
const SHEET_SCHEDULE = {
  type: "object",
  additionalProperties: false,
  required: ["refresh"],
  properties: {
    refresh: { enum: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"] },
    at: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
  },
  if: { properties: { refresh: { enum: ["every_5_minutes", "every_15_minutes", "hourly"] } } },
  then: { not: { required: ["at"] } },
};

function sheetsBlock(listed: boolean, perTab: boolean): object {
  const tab = {
    type: "object",
    additionalProperties: false,
    required: ["spreadsheet_id", "tab_id"],
    properties: {
      spreadsheet_id: { type: "string", pattern: "^[A-Za-z0-9_-]+$" },
      tab_id: { type: "integer", minimum: 0 },
      daily_snapshots: { type: "boolean" },
      ...(perTab ? { schedule: SHEET_SCHEDULE } : {}),
    },
  };
  const tables = listed
    ? {
        tables: {
          type: "object",
          minProperties: 1,
          propertyNames: { pattern: "^[a-z][a-z0-9_]*$" },
          additionalProperties: tab,
        },
      }
    : {
        sheets: {
          type: "array",
          minItems: 1,
          items: {
            ...tab,
            required: ["table", ...tab.required],
            properties: {
              ...tab.properties,
              table: { type: "string", pattern: "^[a-z][a-z0-9_]*$" },
            },
          },
        },
      };
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(tables),
    properties: {
      ...tables,
      schedule: SHEET_SCHEDULE,
    },
  };
}

/**
 * The contract's file with Google Sheets in the library: a source with named connections, each a
 * group of tabs, whose staging Pipelines doesn't build.
 */
export async function contractWithSheets(listed = true, perTab = false): Promise<string> {
  const { client_yaml: clientYaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const { file } = await contractFile({
    ...CONTRACT,
    client_yaml: {
      ...clientYaml,
      connectors: { ...clientYaml.connectors, google_sheets: "google_sheets" },
      lanes: { ...clientYaml.lanes, google_sheets: "sub_hourly" },
      settings: {
        ...clientYaml.settings,
        sources: [...clientYaml.settings.sources, "google_sheets"],
        "sources.google_sheets.<connection>.schedule": ["refresh", "at"],
        "sources.google_sheets.<connection>": listed
          ? ["schedule", "tables"]
          : ["sheets", "schedule"],
      },
      blocks: { ...BLOCKS, "sources.google_sheets.<connection>": sheetsBlock(listed, perTab) },
    },
    startable_jobs: {
      by_source: {
        ...jobs.by_source,
        google_sheets: {
          [perTab ? "google_sheets_<connection>_<table>_load" : "google_sheets_<connection>_load"]:
            {},
        },
      },
    },
    secrets_folder: {
      ...secrets,
      files: { ...secrets.files, google_sheets: "google_sheets_<connection>.json" },
    },
  });
  return file;
}

/**
 * The contract with VeraCore added: a source with named connections whose staging tables Pipelines
 * builds once for every connection, so they are listed under the source's name.
 */
export async function contractWithVeraCore(): Promise<string> {
  const {
    staging,
    client_yaml: clientYaml,
    startable_jobs: jobs,
    secrets_folder: secrets,
  } = CONTRACT;
  const veracore: object = {
    ...CONTRACT,
    staging: {
      ...staging,
      by_source: {
        ...staging.by_source,
        veracore: {
          stg_veracore__offers: [
            { name: "connection", type: "varchar" },
            { name: "offer_id", type: "varchar" },
          ],
        },
      },
    },
    client_yaml: {
      ...clientYaml,
      lanes: { ...clientYaml.lanes, veracore: "daily" },
      connectors: { ...clientYaml.connectors, veracore: "veracore" },
      settings: {
        ...clientYaml.settings,
        sources: [...clientYaml.settings.sources, "veracore"],
        "sources.veracore.<connection>": ["history_start", "schedule"],
      },
      blocks: {
        ...BLOCKS,
        "sources.veracore.<connection>": {
          type: "object",
          additionalProperties: false,
          required: ["history_start"],
          properties: { history_start: { type: "string" }, schedule: SCHEDULE },
        },
      },
    },
    startable_jobs: {
      by_source: { ...jobs.by_source, veracore: { "veracore_<connection>_load": {} } },
    },
    secrets_folder: {
      ...secrets,
      files: { ...secrets.files, veracore: "veracore_<connection>.json" },
    },
  };
  return (await contractFile(veracore)).file;
}

/** The contract as a Pipelines that names no connectors publishes it. */
export function contractWithoutConnectors(): object {
  const { connectors: _connectors, ...clientYaml } = CONTRACT.client_yaml;
  return { ...CONTRACT, client_yaml: clientYaml };
}

/** A client can still have an older toolkit pinned while preparing the upgrade. */
export async function withEncryption(encryption: unknown): Promise<string> {
  const secrets = { ...CONTRACT.secrets_folder, encryption };
  return (await contractFile({ ...CONTRACT, secrets_folder: secrets })).file;
}

export async function setUp(
  email = "omar@acme.com",
  reloaded?: Parameters<typeof runner>[0],
  added?: Load,
): Promise<SourcesSetUp> {
  const repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
  const { folder, file: contract } = await contractFile(CONTRACT);
  const settingsDir = join(folder, "settings");
  await prepareSettings(settingsDir);
  const loads = runner(reloaded, added);
  const context: Context = {
    ...contextIn(repoDir, email, CUBE),
    surface: { name: "web", via: "session" },
    loads,
    sources: { contract, settingsDir },
  };
  const clientYaml = async () => readFile(join(repoDir, "client.yaml"), "utf8");
  return { repoDir, settingsDir, loads, context, clientYaml };
}

export const KEY = {
  source: "klaviyo",
  confirmed: { file: "klaviyo.json", hosts: ["a.klaviyo.com"] },
  values: { api_key: "pk_live_secret" },
};

/** A failed command's message, or "" for one that succeeded. */
export function messageOf(result: Awaited<ReturnType<typeof runCommand>>): string {
  return result.ok ? "" : result.error.message;
}
