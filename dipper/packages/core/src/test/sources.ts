// The connector library as a made-up client sees it, for the source.* commands' tests: a slice of
// contract.json, a client repo whose client.yaml turns on Shopify orders, a settings folder, and a
// Dagster that lists the new source's load once it reloads.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { vi } from "bun:test";
import { ENCRYPTION, prepareSettings } from "./source-encryption.ts";
import type { Context } from "../command.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const INSTANT = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})$";
const scheduleOf = (...refresh: string[]) => ({
  type: "object",
  additionalProperties: false,
  required: ["refresh"],
  properties: { refresh: { enum: refresh } },
});
const SCHEDULE = scheduleOf("daily", "weekly");

// A slice of the block shapes Dipper Connectors publishes, as JSON Schema.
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
          type: ["object", "null"],
          additionalProperties: false,
          properties: {
            window_column: { type: "string", description: "The column a load's window filters." },
            primary_key: {
              type: "array",
              minItems: 1,
              items: { type: "string" },
              description: "The columns that name a row.",
            },
            prune_deletes: { type: "boolean", description: "Remove rows deleted at the source." },
            keep_history: { type: "boolean", description: "Keep every read of a snapshot." },
            schedule: SCHEDULE,
          },
        },
      },
    },
  },
  "sources.shopify_orders": {
    type: "object",
    additionalProperties: false,
    required: ["history_start"],
    properties: {
      history_start: { type: "string", pattern: INSTANT },
      schedule: scheduleOf("every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"),
    },
  },
};

const TEST_ORDER_WARNINGS = [
  "An earlier order and its details go even if the order was refunded in the retained period.",
  "Some returning customers will count as new. Order counts restart with retained history, and comparisons against removed years are no longer supported.",
];

/** The parts of contract.json Dipper reads, in its shape, for a toolkit with no source. */
export const NO_SOURCES = {
  format: 1,
  staging: { schema: "acme_staging", by_source: {} },
  client_yaml: {
    connectors: {},
    settings: { sources: [] },
    blocks: {},
  },
  startable_jobs: { role_tag: "analytics/job-role", by_source: {} },
  drop_jobs: { jobs: {} },
  secrets_folder: { encryption: ENCRYPTION, files: {}, forms: {} },
  client_pipes: { python: { imports: ["dlt"] } },
};

// A made-up slice of Dipper Connectors' contract.json.
const CONTRACT = {
  ...NO_SOURCES,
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
      "sources.bigquery.<connection>.schedule": ["refresh"],
      "sources.klaviyo": ["schedule"],
      "sources.klaviyo.schedule": ["refresh"],
      "sources.loop_returns": ["shop_id", "history_start", "max_removed_rows"],
      "sources.impact_radius": [],
      "sources.shopify_orders": ["schedule", "history_start"],
      "sources.shopify_orders.schedule": ["refresh"],
    },
    blocks: BLOCKS,
  },
  drop_jobs: {
    jobs: {
      source_history_trim: {
        sources: ["shopify_orders"],
        warnings: { shopify_orders: TEST_ORDER_WARNINGS },
      },
    },
  },
  startable_jobs: {
    ...NO_SOURCES.startable_jobs,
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
    history_start: "2026-01-01T00:00:00Z"
    schedule:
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

function runner() {
  return {
    list: vi
      .fn<LoadRunner["list"]>()
      .mockResolvedValueOnce([ORDERS])
      .mockResolvedValue([ORDERS, KLAVIYO]),
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload: vi.fn<LoadRunner["reload"]>().mockResolvedValue({ ok: true }),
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
  const folder = await tempFolder();
  const file = join(folder, "contract.json");
  await writeFile(file, JSON.stringify(contract));
  return { folder, file };
}

/** Google Sheets' block as Dipper Connectors publishes it: each tab under tables, by the table it loads into. */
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
const SHEETS_BLOCK = {
  type: "object",
  additionalProperties: false,
  required: ["tables"],
  properties: {
    tables: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: "^[a-z][a-z0-9_]*$" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["spreadsheet_id", "tab_id"],
        properties: {
          spreadsheet_id: {
            type: "string",
            pattern: "^[A-Za-z0-9_-]+$",
            description: "The ID in the spreadsheet's URL.",
          },
          tab_id: { type: "integer", minimum: 0, description: "The number after gid= in its URL." },
          // Toolkits up to 8.2.0 don't describe it.
          header_row: { type: "integer", minimum: 1 },
          required_column: {
            type: "string",
            pattern: "\\S",
            description: "A tab header that needs at least one value.",
          },
          daily_snapshots: { type: "boolean", description: "Keep one copy of the tab per day." },
          schedule: SHEET_SCHEDULE,
        },
      },
    },
    schedule: SHEET_SCHEDULE,
  },
};

/**
 * The contract's file with Google Sheets in the library: a source with named connections, each a
 * group of tabs with a load of its own, whose staging Dipper Connectors doesn't build.
 */
export async function contractWithSheets(): Promise<string> {
  const { client_yaml: clientYaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const { file } = await contractFile({
    ...CONTRACT,
    client_yaml: {
      ...clientYaml,
      connectors: { ...clientYaml.connectors, google_sheets: "google_sheets" },
      settings: {
        ...clientYaml.settings,
        sources: [...clientYaml.settings.sources, "google_sheets"],
        "sources.google_sheets.<connection>.schedule": ["refresh", "at"],
        "sources.google_sheets.<connection>": ["schedule", "tables"],
      },
      blocks: { ...BLOCKS, "sources.google_sheets.<connection>": SHEETS_BLOCK },
    },
    startable_jobs: {
      ...jobs,
      by_source: {
        ...jobs.by_source,
        google_sheets: { "google_sheets_<connection>_<table>_load": {} },
      },
    },
    secrets_folder: {
      ...secrets,
      files: { ...secrets.files, google_sheets: "google_sheets_<connection>.json" },
    },
  });
  return file;
}

export async function contractWithQueryLimit(): Promise<string> {
  const key = "sources.bigquery.<connection>";
  const yaml = CONTRACT.client_yaml;
  const block = BLOCKS[key];
  const properties = {
    ...block.properties,
    maximum_bytes_billed: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  };
  const settings = { ...yaml.settings, [key]: [...yaml.settings[key], "maximum_bytes_billed"] };
  const blocks = { ...BLOCKS, [key]: { ...block, properties } };
  return (await contractFile({ ...CONTRACT, client_yaml: { ...yaml, settings, blocks } })).file;
}

/** A library that also offers journey files independently of the Northbeam API. */
export async function contractWithTouchpoints(): Promise<string> {
  const source = "northbeam_touchpoints";
  const file = `${source}.json`;
  const { client_yaml: client, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const fields = [
    ...["bucket", "prefix"].map((name) => ({
      name,
      label: name,
      description: name,
      secret: false,
      kind: "text",
      required: true,
    })),
    ...secrets.forms["bigquery_<connection>.json"].fields,
  ];
  const form = { hosts: ["oauth2.googleapis.com", "storage.googleapis.com"], fields };
  const block = {
    type: "object",
    required: ["history_start"],
    additionalProperties: false,
    properties: {
      history_start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      schedule: SCHEDULE,
    },
  };
  return (
    await contractFile({
      ...CONTRACT,
      client_yaml: {
        ...client,
        connectors: { ...client.connectors, [source]: source },
        settings: {
          ...client.settings,
          sources: [...client.settings.sources, source],
          [`sources.${source}`]: ["history_start", "schedule"],
          [`sources.${source}.schedule`]: ["refresh"],
        },
        blocks: { ...BLOCKS, [`sources.${source}`]: block },
      },
      startable_jobs: {
        ...jobs,
        by_source: { ...jobs.by_source, [source]: { northbeam_touchpoints_load: {} } },
      },
      secrets_folder: {
        ...secrets,
        files: { ...secrets.files, [source]: file },
        forms: { ...secrets.forms, [file]: form },
      },
    })
  ).file;
}

/** The AP preset is absent from older contracts. */
export async function contractWithBill(): Promise<string> {
  const { client_yaml: yaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const block = {
    type: "object",
    additionalProperties: false,
    required: ["vendor_scope", "history_start"],
    properties: {
      history_start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      vendor_scope: {
        type: "string",
        pattern: "^(ALL|009[A-Za-z0-9]+)$",
        description: "Choose vendors.",
      },
      xlsx_worksheet: { type: "string", minLength: 1, description: "Opt in to personal data." },
      xlsx_by_vendor: {
        type: "object",
        description: "Choose worksheets by vendor.",
        additionalProperties: {
          oneOf: [
            { const: "only" },
            { type: "array", items: { type: "string" } },
            {
              type: "object",
              required: ["prefixes", "sheets"],
              properties: {
                prefixes: { type: "array", items: { type: "string" }, minItems: 1 },
                sheets: { const: "active" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
      schedule: SCHEDULE,
    },
  };
  const { file } = await contractFile({
    ...CONTRACT,
    client_yaml: {
      ...yaml,
      connectors: { ...yaml.connectors, bill: "bill" },
      settings: {
        ...yaml.settings,
        sources: [...yaml.settings.sources, "bill"],
        "sources.bill": Object.keys(block.properties),
        "sources.bill.schedule": ["refresh"],
      },
      blocks: { ...BLOCKS, "sources.bill": block },
    },
    startable_jobs: { ...jobs, by_source: { ...jobs.by_source, bill: { bill_load: {} } } },
    secrets_folder: { ...secrets, files: { ...secrets.files, bill: "bill.json" } },
  });
  return file;
}

/** A named connection before and after its optional sensitive fields shipped. */
export async function extensivContract(current: boolean): Promise<string> {
  const { client_yaml: clientYaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const key = "sources.extensiv.<connection>";
  const properties = {
    customer_id: { type: "string" },
    ...(current
      ? {
          collect_recipient_names: { type: "boolean" },
          collect_charge_labels: { type: "boolean" },
        }
      : {}),
  };
  return (
    await contractFile({
      ...CONTRACT,
      client_yaml: {
        ...clientYaml,
        connectors: { ...clientYaml.connectors, extensiv: "extensiv" },
        settings: {
          ...clientYaml.settings,
          sources: [...clientYaml.settings.sources, "extensiv"],
          [key]: Object.keys(properties),
        },
        blocks: { ...BLOCKS, [key]: { type: "object", additionalProperties: false, properties } },
      },
      startable_jobs: {
        ...jobs,
        by_source: { ...jobs.by_source, extensiv: { "extensiv_<connection>_load": {} } },
      },
      secrets_folder: {
        ...secrets,
        files: { ...secrets.files, extensiv: "extensiv_<connection>.json" },
      },
    })
  ).file;
}

/** A connection can opt in to refreshing its stock reports with its orders. */
export async function contractWithStock(): Promise<string> {
  const { client_yaml: yaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const block = "sources.veracore.<connection>";
  const properties = {
    history_start: { type: "string" },
    refresh_stock_reports: { type: "boolean", description: "Refresh stock and backorders." },
    schedule: SCHEDULE,
  };
  const { file } = await contractFile({
    ...CONTRACT,
    client_yaml: {
      connectors: { ...yaml.connectors, veracore: "veracore" },
      settings: {
        ...yaml.settings,
        sources: [...yaml.settings.sources, "veracore"],
        [block]: Object.keys(properties),
        [`${block}.schedule`]: ["refresh"],
      },
      blocks: {
        ...BLOCKS,
        [block]: {
          type: "object",
          additionalProperties: false,
          required: ["history_start"],
          properties,
        },
      },
    },
    startable_jobs: {
      ...jobs,
      by_source: { ...jobs.by_source, veracore: { "veracore_<connection>_load": {} } },
    },
    secrets_folder: {
      ...secrets,
      files: { ...secrets.files, veracore: "veracore_<connection>.json" },
    },
  });
  return file;
}

/** The contract with the first day of Shopify orders as a date, as Dipper Connectors takes it now. */
export async function contractWithDays(): Promise<string> {
  const orders = BLOCKS["sources.shopify_orders"];
  const day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
  const properties = { ...orders.properties, history_start: day };
  const blocks = { ...BLOCKS, "sources.shopify_orders": { ...orders, properties } };
  const clientYaml = { ...CONTRACT.client_yaml, blocks };
  return (await contractFile({ ...CONTRACT, client_yaml: clientYaml })).file;
}

/** A library that can read shipping labels with Loop returns. */
export async function contractWithReturnLabels(): Promise<string> {
  const yaml = CONTRACT.client_yaml;
  const key = "sources.loop_returns";
  const block = BLOCKS[key];
  const properties = {
    ...block.properties,
    collect_return_labels: { type: "boolean", description: "Read return labels." },
  };
  const blocks = { ...BLOCKS, [key]: { ...block, properties } };
  const settings = { ...yaml.settings, [key]: Object.keys(properties) };
  return (await contractFile({ ...CONTRACT, client_yaml: { ...yaml, blocks, settings } })).file;
}

/** Klaviyo with the optional profile population setting. */
export async function contractWithProfileUpdates(): Promise<string> {
  const yaml = CONTRACT.client_yaml;
  const key = "sources.klaviyo";
  const block = BLOCKS[key];
  const properties = {
    ...block.properties,
    load_updated_profiles: { type: "boolean", description: "Load by last update." },
  };
  const blocks = { ...BLOCKS, [key]: { ...block, properties } };
  const settings = { ...yaml.settings, [key]: Object.keys(properties) };
  return (await contractFile({ ...CONTRACT, client_yaml: { ...yaml, blocks, settings } })).file;
}

/** The SQL snapshot settings added after the base fixture's contract. */
export async function contractWithSelection(): Promise<string> {
  const name = "sources.bigquery.<connection>";
  const block = BLOCKS[name];
  const { tables } = block.properties;
  const table = tables.additionalProperties;
  const properties = {
    ...table.properties,
    columns: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string" },
      description: "Columns to load.",
    },
    row_filter: {
      type: "object",
      additionalProperties: false,
      required: ["column", "equals"],
      properties: { column: { type: "string" }, equals: { type: "string" } },
      description: "Rows to load.",
    },
  };
  const selected = { ...tables, additionalProperties: { ...table, properties } };
  const updated = { ...block, properties: { ...block.properties, tables: selected } };
  const clientYaml = { ...CONTRACT.client_yaml, blocks: { ...BLOCKS, [name]: updated } };
  return (await contractFile({ ...CONTRACT, client_yaml: clientYaml })).file;
}

/** The contract of a toolkit that reads keys in another format. */
export async function withEncryption(encryption: unknown): Promise<string> {
  const secrets = { ...CONTRACT.secrets_folder, encryption };
  return (await contractFile({ ...CONTRACT, secrets_folder: secrets })).file;
}

/** A newer contract adds an independent daily source on the saved Klaviyo key. */
export async function contractWithAudience(): Promise<string> {
  const { client_yaml: yaml, startable_jobs: jobs, secrets_folder: secrets } = CONTRACT;
  const { file } = await contractFile({
    ...CONTRACT,
    client_yaml: {
      ...yaml,
      connectors: { ...yaml.connectors, klaviyo_audience: "klaviyo" },
      settings: {
        ...yaml.settings,
        sources: [...yaml.settings.sources, "klaviyo_audience"],
        "sources.klaviyo_audience": ["schedule", "history_start"],
        "sources.klaviyo_audience.schedule": ["refresh"],
      },
      blocks: {
        ...BLOCKS,
        "sources.klaviyo_audience": {
          type: "object",
          required: ["history_start"],
          properties: {
            schedule: SCHEDULE,
            history_start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          },
        },
      },
    },
    startable_jobs: {
      ...jobs,
      by_source: { ...jobs.by_source, klaviyo_audience: { klaviyo_audience_load: {} } },
    },
    secrets_folder: {
      ...secrets,
      files: { ...secrets.files, klaviyo_audience: "klaviyo.json" },
    },
  });
  return file;
}

export async function setUp(): Promise<SourcesSetUp> {
  const repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
  const { folder, file: contract } = await contractFile(CONTRACT);
  const settingsDir = join(folder, "settings");
  await prepareSettings(settingsDir);
  const loads = runner();
  const context: Context = {
    ...contextIn(repoDir, "omar@acme.com", CUBE),
    surface: { name: "web", via: "session" },
    loads,
    sources: { contract, settingsDir, repoDir },
  };
  const clientYaml = async () => readFile(join(repoDir, "client.yaml"), "utf8");
  return { repoDir, settingsDir, loads, context, clientYaml };
}

export const KEY = {
  source: "klaviyo",
  confirmed: { file: "klaviyo.json", hosts: ["a.klaviyo.com"] },
  values: { api_key: "pk_live_secret" },
};

/** A library whose Shopify form has the steps to its key, and a test of it. */
export async function contractWithSetup(): Promise<string> {
  const { secrets_folder: secrets } = CONTRACT;
  const setup = {
    link: { label: "Open Shopify", url: "https://dev.shopify.com/dashboard" },
    choices: ["orders", "products"].map((id) => ({
      ...{ id, label: id, about: id, sources: [`shopify_${id}`] },
      copies: { app: [`read_${id}`] },
    })),
    steps: [
      { id: "app", title: "Create the app", about: "", lines: ["Paste {copy}"], choices: [] },
    ],
    ways: [{ label: "a token", fields: ["shop_domain", "access_token"] }],
    readings: [
      {
        field: "shop_domain",
        pattern: "admin\\.shopify\\.com/store/([a-z0-9-]+)",
        value: "{}.myshopify.com",
      },
    ],
    check: "shopify_connection_check",
  };
  const shopify = { ...secrets.forms["shopify.json"], setup };
  const forms = { ...secrets.forms, "shopify.json": shopify };
  const { file } = await contractFile({ ...CONTRACT, secrets_folder: { ...secrets, forms } });
  return file;
}
