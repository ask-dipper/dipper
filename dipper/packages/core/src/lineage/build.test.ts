// End-to-end lineage graph builder tests across Acme (no Dagster), Dagster + Dipper Connectors contract,
// Cube lookups & views, permission boundaries, drafts, staleness propagation, and Dagster fallback.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { withAlertRuns } from "../alerts/history.ts";
import type { StoredAlert } from "../alerts/schema.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { memoryWork } from "../kernel/store.ts";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { coverageCubeText } from "../cubes/coverage-file.ts";
import { dagsterReads } from "../dagster/client.ts";
import { startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import type { DimensionDraftBody } from "../dimensions/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { DraftStores } from "../drafts/stores.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import * as refs from "../model/refs.ts";
import * as live from "../repo/live-files.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { NO_SOURCES } from "../test/sources.ts";
import { ACCESS, fixtureRepo } from "../test/client-repo.ts";
import { buildLineage } from "./build.ts";
import {
  extractNeighborhood,
  markAffected,
  propagateStaleness,
  resolveLineageNodeId,
} from "./graph.ts";

const fake = fakeCube();
let acmeDir: string;
let acmeAccess: string;
let dagster: FakeDagster;

beforeAll(async () => {
  acmeDir = await fixtureRepo();
  acmeAccess = await readAccessFile(acmeDir);
});

beforeEach(async () => {
  dagster = await startFakeDagster();
  fake.members.delete("everyone");
  fake.members.delete("finance");
  fake.members.delete("marketing");
  fake.cubeMeta.clear();
  fake.cubeDetails.clear();
});

afterEach(() => {
  dagster.close();
});

function fakeLoads(loads: readonly Load[]): LoadRunner {
  return {
    list: async () => Promise.resolve([...loads]),
    locations: async () => Promise.resolve(["defs.py"]),
    start: async () => Promise.reject(new Error("unused")),
    switchSchedule: async () => Promise.reject(new Error("unused")),
    reload: async () => Promise.resolve({ ok: true }),
  };
}

function sampleLoad(name: string, title: string, overrides: Partial<Load> = {}): Load {
  return {
    name,
    title,
    location: "defs.py",
    dataset: `raw_${name.replace(/_dlt_load$|_load$/, "")}`,
    settings: [],
    schedules: [
      {
        name: `${name}_refresh`,
        title: "Keep up to date",
        when: "Every hour",
        cron: "0 * * * *",
        on: true,
      },
    ],
    ...overrides,
  };
}

describe("buildLineage", () => {
  it("builds Acme file-based lineage without Dagster, prevents self-loops, and marks drafts & coverage", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
      { name: "sales.net_revenue", kind: "measure" },
      { name: "calendar.day", kind: "dimension", type: "time" },
    ]);
    fake.members.set("finance", [{ name: "margins.gross_margin", kind: "measure" }]);
    fake.cubeMeta.set("orders", { sources: ["shopify_orders"] });
    fake.cubeMeta.set("sales", { sources: ["shopify_orders"] });
    fake.cubeMeta.set("margins", { sources: ["shopify_orders", "sheets_cogs"] });
    fake.cubeDetails.set("orders", { title: "Orders", description: "One row per order." });
    fake.cubeDetails.set("sales", { title: "Sales" });
    fake.cubeDetails.set("margins", { title: "Margins" });
    fake.replies.push(
      coverageReply({
        shopify_orders: "2026-11-18T13:00:00.000Z",
        sheets_cogs: "2026-11-17T06:00:00.000Z",
      }),
    );

    const dbtDrafts = memoryDrafts<DbtDraftBody>();
    await dbtDrafts.update("fct_orders", 0, {
      name: "fct_orders",
      definition: {
        model: "fct_orders",
        description: "Orders draft",
        noKeyReason: "Draft test",
        sql: "select 1 as id",
        columns: [
          {
            name: "id",
            type: "integer",
            description: "ID",
            pii: false,
            unique: true,
            notNull: true,
          },
        ],
      },
      by: "omar@acme.com",
      at: "2026-11-18T13:30:00.000Z",
    });
    const dimensions = memoryDrafts<DimensionDraftBody>();
    await dimensions.update("orders.region", 0, {
      name: "orders.region",
      definition: { cube: "orders", title: "Region", column: "region", type: "string" },
      by: "omar@acme.com",
      at: "2026-11-18T13:30:00.000Z",
    });
    const draftStores: DraftStores = { dbt: dbtDrafts, dimension: dimensions };

    const homeDesks = memoryHomeDesks();
    await homeDesks.save("dev@acme.com", 0, {
      layout: initialLayout([], ["orders.count"]),
      pins: [],
      chosen: true,
    });

    const context: Context = {
      person: findPerson(acmeAccess, "dev@acme.com"),
      surface: { name: "cli", via: "process", scope: "write" },
      cube: fake.cube,
      timezone: "America/New_York",
      weekStart: "monday",
      repoDir: acmeDir,
      now: () => new Date("2026-11-18T14:00:00.000Z"),
      draftStores,
      homeDesks,
    };

    const listings = vi.spyOn(live, "namesUnder");
    const graph = await buildLineage(context);
    expect(graph.dagsterConnected).toBe(false);
    expect(graph.dagsterWarning).toBeUndefined();
    // Edges, consumers and source freshness use one reading of the visible and local models.
    expect(
      listings.mock.calls.map(([, dir]) => dir).filter((dir) => dir.startsWith("model")),
    ).toEqual(["model"]);

    // No self-loops on Acme pass-through staging models.
    expect(graph.edges.some((edge) => edge.from === edge.to)).toBe(false);
    // Internal calendar cube is omitted when no consumer reads it directly.
    expect(graph.nodes.some((node) => node.id === "cube:calendar")).toBe(false);

    const fctOrders = graph.nodes.find((node) => node.id === "model:fct_orders");
    expect(fctOrders).toMatchObject({
      layer: "model",
      href: "/data/models/fct_orders",
      hasDraft: true,
    });

    expect(graph.nodes.find((node) => node.id === "cube:orders")?.hasDraft).toBe(true);
    const margins = graph.nodes.find((node) => node.id === "cube:margins");
    expect(margins?.freshness).toEqual({
      status: "fresh",
      at: "2026-11-17T06:00:00.000Z",
    });

    const edgeIds = new Set(graph.edges.map((edge) => edge.id));
    expect(edgeIds.has("model:stg_shopify_orders__orders->model:fct_orders")).toBe(true);
    expect(edgeIds.has("model:fct_sales->model:fct_orders")).toBe(true);
    expect(edgeIds.has("model:fct_orders->cube:orders")).toBe(true);
    expect(edgeIds.has("model:fct_sales->cube:margins")).toBe(true);
    expect(edgeIds.has("cube:orders->consumer:home")).toBe(true);
    expect(edgeIds.has("cube:orders->consumer:app:weekly-sales")).toBe(true);
  });

  it("uses live source coverage when present, and the named report otherwise", async () => {
    const dir = await tempFolder();
    await writeFile(join(dir, "access.yaml"), ACCESS);
    await mkdir(join(dir, "model/cubes"), { recursive: true });
    const file = join(dir, "model/cubes/coverage.yml");
    const context = fake.as("sam@acme.com", dir);
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    fake.cubeMeta.set("orders", { sources: ["shop"], coverage: "landing_page_coverage" });
    const check = async (expected: string) => {
      const at = "2026-11-17T06:00:00.000Z";
      fake.replies.push(coverageReply({ shop: at }, expected));
      const graph = await buildLineage(context);
      expect(graph.nodes.find(({ id }) => id === "cube:orders")?.freshness).toEqual({
        status: "fresh",
        at,
      });
      expect(fake.queries.at(-1)).toMatchObject({
        dimensions: [`${expected}.source`, `${expected}.complete_until`],
      });
    };
    await writeFile(file, coverageCubeText());
    await check("coverage");
    await writeFile(file, "cubes: [");
    await check("landing_page_coverage");
  });

  it("prefers the exact model, then the first raw table ignoring case, then a staging placeholder", async () => {
    const repoDir = await tempFolder();
    const models = join(repoDir, "transform/models/marts");
    await mkdir(models, { recursive: true });
    await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
    await writeFile(join(models, "orders.sql"), "select 1");
    await writeFile(
      join(models, "sales.sql"),
      `select * from {{ source("a", "orders") }}
      join {{ source("b", "LINES") }} using (id)
      join {{ source("c", "later") }} using (id)`,
    );
    const assets = ["raw/a/orders", "raw/b/Lines", "raw/second/lines"].map((key) => ({
      key,
      dependsOn: [],
      jobs: [],
      kinds: [],
    }));
    const graph = await buildLineage({
      ...fake.as("omar@acme.com", repoDir),
      dagster: { ...dagsterReads(dagster.url), assets: async () => Promise.resolve(assets) },
    });
    expect(
      graph.edges
        .filter(({ to }) => to === "model:sales")
        .map(({ from }) => from)
        .toSorted(),
    ).toEqual(["model:later", "model:orders", "raw:raw/b/Lines"]);
    expect(graph.nodes.find(({ id }) => id === "model:later")).toMatchObject({
      group: "C",
      layer: "staging",
    });
  });

  it("uses the first listed load for raw links and health, and keeps the asset's first job", async () => {
    const repoDir = await tempFolder();
    const raw = {
      key: "files/events",
      jobs: ["audit", "store_load", "other_load"],
      kinds: [],
      dependsOn: [],
      description: "From the store",
      last: { at: "2026-11-15T12:00:00Z", run: "run-1" },
    };
    const models = [
      { ...raw, key: "models/int_events", jobs: [], dependsOn: [raw.key] },
      { ...raw, key: "models/unused", jobs: [] },
    ];
    const graph = await buildLineage({
      ...fake.as("omar@acme.com", repoDir),
      dagster: {
        ...dagsterReads(dagster.url),
        assets: async () => Promise.resolve([...models, raw]),
      },
      loads: fakeLoads([
        sampleLoad("other_load", "Other"),
        sampleLoad("store_load", "Store", {
          lastRun: { id: "run-2", status: "failed" },
        }),
      ]),
    });
    expect(graph.nodes.find(({ id }) => id === "raw:files/events")).toMatchObject({
      title: "raw_store.events",
      group: "Store",
      description: "From the store",
      href: "/data/raw/store_load/events",
      dagster: { job: "audit" },
      freshness: { status: "failed" },
    });
    expect(graph.nodes.find(({ id }) => id === "model:int_events")).toMatchObject({
      layer: "intermediate",
      description: "From the store",
      freshness: { status: "fresh" },
    });
    expect(graph.nodes.some(({ id }) => id === "model:unused")).toBe(false);
  });

  it("stitches Dagster raw assets, Dipper Connectors staging, dbt intermediate, Cube views, alerts, and staleness", async () => {
    const repoDir = await tempFolder();
    const contractDir = await tempFolder();
    const contractFile = join(contractDir, "contract.json");

    await writeFile(join(repoDir, "access.yaml"), ACCESS);
    await writeFile(
      join(repoDir, "client.yaml"),
      "sources:\n  shopify_orders: {}\n  sheets_cogs: {}\n",
    );
    await writeFile(
      contractFile,
      JSON.stringify({
        ...NO_SOURCES,
        staging: {
          schema: "acme_staging",
          by_source: {
            shopify_orders: {
              stg_shopify_orders__orders: [{ name: "order_id", type: "varchar" }],
            },
            sheets_cogs: {
              stg_sheets__cogs: [{ name: "sku", type: "varchar" }],
            },
          },
        },
      }),
    );

    await mkdir(join(repoDir, "transform/models/intermediate"), { recursive: true });
    await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
    await mkdir(join(repoDir, "model/cubes"), { recursive: true });
    await mkdir(join(repoDir, "model/views"), { recursive: true });
    await mkdir(join(repoDir, "apps/exec"), { recursive: true });
    await mkdir(join(repoDir, "apps/secret-fin"), { recursive: true });
    await mkdir(join(repoDir, "apps/archived-app"), { recursive: true });

    await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
    await writeFile(
      join(repoDir, "transform/models/intermediate/int_order_items.sql"),
      "select * from {{ source('acme_staging', 'stg_shopify_orders__orders') }}",
    );
    await writeFile(
      join(repoDir, "transform/models/marts/fct_orders.sql"),
      "select * from {{ ref('int_order_items') }} left join {{ source('acme_staging', 'stg_sheets__cogs') }} using (sku)",
    );
    await writeFile(join(repoDir, "transform/models/marts/fct_secret.sql"), "select 1 as id");
    await writeFile(
      join(repoDir, "transform/models/marts/dim_customers.sql"),
      "select 1 as customer_id",
    );
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      `cubes:
  - name: orders
    sql: "select * from lake.marts.fct_orders left join lake.marts.dim_customers using (customer_id)"
    meta:
      lookups:
        mart: fct_orders
        table: lake.marts.fct_orders
        lookups:
          - mart: dim_customers
            table: lake.marts.dim_customers
            on: customer_id
            columns: [{ column: email }]
    measures:
      - name: count
        type: count
`,
    );
    await writeFile(
      join(repoDir, "model/cubes/secret_fin.yml"),
      "cubes:\n  - name: secret_fin\n    sql_table: lake.marts.fct_secret\n    measures:\n      - name: margin\n        type: sum\n",
    );
    await writeFile(
      join(repoDir, "model/views/overview.yml"),
      `views:
  - name: overview
    title: Overview
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [count]
`,
    );
    await writeFile(
      join(repoDir, "apps/exec/app.yaml"),
      `id: exec
title: Exec
access: { visibility: workspace }
datasets:
  d: { measures: [overview.count] }
layout: []
`,
    );
    await writeFile(
      join(repoDir, "apps/secret-fin/app.yaml"),
      `id: secret-fin
title: Secret Finance
access: { visibility: restricted, groups: [finance] }
datasets:
  d: { measures: [orders.count, secret_fin.margin] }
layout: []
`,
    );
    await writeFile(
      join(repoDir, "apps/archived-app/app.yaml"),
      `id: archived-app
title: Archived
archived: { by: maya@acme.com, at: "2026-11-01T00:00:00.000Z" }
access: { visibility: workspace }
datasets:
  d: { measures: [orders.count] }
layout: []
`,
    );

    // Developer only in marketing group (cannot see finance cube/app or other people's alerts).
    const restrictedAccess = `people:
  - { email: dev@acme.com, role: developer, groups: [marketing] }
  - { email: admin-dev@acme.com, role: developer, admin: true, groups: [marketing] }
  - { email: other@acme.com, role: editor, groups: [finance] }
groups: { finance: Finance, marketing: Marketing }
`;
    await writeFile(join(repoDir, "access.yaml"), restrictedAccess);

    fake.members.set("marketing", [
      { name: "orders.count", kind: "measure" },
      { name: "overview.count", kind: "measure" },
      { name: "unused.count", kind: "measure" },
    ]);
    fake.members.set("finance", [{ name: "secret_fin.margin", kind: "measure" }]);
    fake.cubeDetails.set("orders", { title: "Orders" });
    fake.cubeDetails.set("overview", { title: "Overview" });
    fake.cubeDetails.set("secret_fin", { title: "Secret Finance" });

    dagster.replies.push({
      body: {
        data: {
          assetNodes: [
            {
              assetKey: { path: ["raw", "shopify_orders", "orders"] },
              groupName: "shopify_orders",
              description: "Raw Shopify orders.",
              kinds: ["dlt"],
              jobNames: ["shopify_orders_dlt_load"],
              dependencyKeys: [],
              assetMaterializations: [
                {
                  runId: "run-1",
                  timestamp: String(new Date("2026-11-18T13:45:00.000Z").getTime()),
                  metadataEntries: [
                    { __typename: "IntMetadataEntry", label: "dagster/row_count", intValue: 1200 },
                  ],
                },
              ],
            },
            {
              assetKey: { path: ["raw", "sheets", "cogs"] },
              groupName: "sheets_cogs",
              description: "Raw COGS sheet.",
              kinds: ["dlt"],
              jobNames: ["sheets_cogs_load"],
              dependencyKeys: [],
              assetMaterializations: [
                {
                  runId: "run-2",
                  timestamp: String(new Date("2026-11-14T10:00:00.000Z").getTime()),
                  metadataEntries: [],
                },
              ],
            },
            {
              assetKey: { path: ["raw", "helpdesk", "tickets"] },
              groupName: "helpdesk",
              description: "Pipe helpdesk.",
              kinds: ["dlt"],
              jobNames: ["pipe_helpdesk_load"],
              dependencyKeys: [],
              assetMaterializations: [
                {
                  runId: "run-3",
                  timestamp: String(new Date("2026-11-18T13:00:00.000Z").getTime()),
                  metadataEntries: [
                    { __typename: "TextMetadataEntry", label: "dataset", text: "raw_helpdesk" },
                    { __typename: "IntMetadataEntry", label: "dagster/row_count", intValue: 250 },
                  ],
                },
              ],
            },
            {
              assetKey: { path: ["staging", "stg_shopify_orders__orders"] },
              groupName: "staging",
              description: null,
              kinds: ["dbt"],
              jobNames: ["dbt_build"],
              dependencyKeys: [{ path: ["raw", "shopify_orders", "orders"] }],
              assetMaterializations: [],
            },
            {
              assetKey: { path: ["staging", "stg_sheets__cogs"] },
              groupName: "staging",
              description: null,
              kinds: ["dbt"],
              jobNames: ["dbt_build"],
              dependencyKeys: [{ path: ["raw", "sheets", "cogs"] }],
              assetMaterializations: [],
            },
          ],
        },
      },
    });

    const alerts = withAlertRuns(memoryAlerts(), memoryWork());
    const alert: StoredAlert = {
      id: "own-alert",
      owner: "dev@acme.com",
      name: "Order Drop",
      note: null,
      query: { measures: ["orders.count"] },
      sql: "select 1 where orders_count < 5 and overview_count > 0",
      schedule: "0 9 * * *",
      channel: "email",
      options: {},
      app: null,
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    await alerts.create(alert);
    await alerts.create({
      ...alert,
      id: "sql-alert",
      name: "SQL alert",
      sql: 'select "overview.count" from data',
    });
    await alerts.create({
      ...alert,
      id: "private-alert",
      owner: "other@acme.com",
      name: "Private Finance Alert",
      sql: "select 1",
    });

    const loads = fakeLoads([
      sampleLoad("shopify_orders_dlt_load", "Shopify orders", {
        dataset: "raw_shopify_orders",
        lastRun: { id: "run-1", status: "succeeded" },
      }),
      sampleLoad("sheets_cogs_load", "Google Sheets COGS", {
        dataset: "raw_sheets",
        schedules: [
          {
            name: "sheets_cogs_refresh",
            title: "Keep up to date",
            when: "Daily",
            cron: "0 6 * * *",
            on: false,
          },
        ],
      }),
      sampleLoad("pipe_helpdesk_load", "Pipe Helpdesk", {
        dataset: "raw_helpdesk",
        origin: "pipe",
        lastRun: { id: "run-3", status: "failed" },
      }),
    ]);

    const context: Context = {
      person: findPerson(restrictedAccess, "dev@acme.com"),
      surface: { name: "cli", via: "process", scope: "write" },
      cube: fake.cube,
      timezone: "America/New_York",
      weekStart: "monday",
      repoDir,
      now: () => new Date("2026-11-18T14:00:00.000Z"),
      sources: { contract: contractFile, settingsDir: contractDir, repoDir },
      dagster: dagsterReads(dagster.url),
      loads,
      alerts,
    };

    const matchers = vi.spyOn(refs, "cubeRefs");
    const graph = await buildLineage(context);
    expect(graph.dagsterConnected).toBe(true);
    // Only mentioned cubes need their members checked. Apps and alerts share that work.
    expect(matchers.mock.calls.map(([target]) => target.cube).toSorted()).toEqual([
      "orders",
      "overview",
    ]);

    // Check raw node deep links and health statuses.
    const rawOrders = graph.nodes.find((n) => n.id === "raw:raw/shopify_orders/orders");
    expect(rawOrders).toMatchObject({
      href: "/data/raw/shopify_orders_dlt_load/orders",
      freshness: { status: "fresh" },
      dagster: { rowCount: 1200 },
    });

    const rawCogs = graph.nodes.find((n) => n.id === "raw:raw/sheets/cogs");
    expect(rawCogs?.freshness).toMatchObject({
      status: "stale",
      note: "Schedule is off",
    });

    const rawPipe = graph.nodes.find((n) => n.id === "raw:raw/helpdesk/tickets");
    expect(rawPipe).toMatchObject({
      href: "/data/raw/pipe_helpdesk_load/tickets",
      freshness: { status: "failed", note: "Last load failed" },
      dagster: { rowCount: 250 },
    });

    // Resolves pipe raw table lookup from /data/raw/:load/:table.
    expect(
      resolveLineageNodeId(graph, {
        kind: "raw",
        load: "pipe_helpdesk_load",
        table: "TICKETS",
      }),
    ).toBe("raw:raw/helpdesk/tickets");

    // Permission boundaries: secret cube, restricted app, archived app, and other person's alert are absent.
    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    expect(nodeIds.has("cube:secret_fin")).toBe(false);
    expect(nodeIds.has("consumer:app:secret-fin")).toBe(false);
    expect(nodeIds.has("consumer:app:archived-app")).toBe(false);
    expect(nodeIds.has("consumer:alert:private-alert")).toBe(false);
    expect(nodeIds.has("consumer:alert:own-alert")).toBe(true);
    expect(nodeIds.has("consumer:app:exec")).toBe(true);

    // End-to-end path: raw -> staging -> intermediate -> model -> view -> app & alert.
    const edgeIds = new Set(graph.edges.map((e) => e.id));
    expect(edgeIds.has("raw:raw/shopify_orders/orders->model:stg_shopify_orders__orders")).toBe(
      true,
    );
    expect(edgeIds.has("model:stg_shopify_orders__orders->model:int_order_items")).toBe(true);
    expect(edgeIds.has("model:int_order_items->model:fct_orders")).toBe(true);
    expect(edgeIds.has("model:fct_orders->cube:orders")).toBe(true);
    expect(edgeIds.has("model:dim_customers->cube:orders")).toBe(true);
    expect(edgeIds.has("model:fct_orders->cube:overview")).toBe(true);
    expect(edgeIds.has("cube:overview->consumer:app:exec")).toBe(true);
    expect(edgeIds.has("cube:orders->consumer:alert:own-alert")).toBe(true);
    // Only a full name in SQL can add a cube beyond those named in the query.
    expect(edgeIds.has("cube:overview->consumer:alert:own-alert")).toBe(false);
    expect(edgeIds.has("cube:overview->consumer:alert:sql-alert")).toBe(true);

    // Staleness from raw COGS propagates through fct_orders -> orders/overview -> exec app & alert.
    const neighborhood = extractNeighborhood(graph, "model:fct_orders");
    const stale = propagateStaleness(neighborhood);
    expect(stale.nodeIds.has("raw:raw/sheets/cogs")).toBe(true);
    expect(stale.nodeIds.has("model:fct_orders")).toBe(true);
    expect(stale.nodeIds.has("cube:overview")).toBe(true);
    expect(stale.nodeIds.has("consumer:app:exec")).toBe(true);
    expect(stale.edgeIds.has("cube:overview->consumer:app:exec")).toBe(true);

    // A node keeps its mark when the graph is narrowed to it.
    const { nodes } = markAffected(graph);
    const affected = new Map(nodes.map((node) => [node.id, node.affected]));
    expect(affected.get("consumer:app:exec")).toBe(true);
    expect(affected.get("model:dim_customers")).toBeUndefined();

    // An admin developer sees everyone's alerts (including private-alert).
    const adminGraph = await buildLineage({
      ...context,
      person: findPerson(restrictedAccess, "admin-dev@acme.com"),
    });
    expect(adminGraph.nodes.some((n) => n.id === "consumer:alert:private-alert")).toBe(true);
  });

  it("degrades gracefully when Dagster is unreachable", async () => {
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    dagster.replies.push({ status: 500, body: { error: "boom" } });

    const context: Context = {
      person: findPerson(acmeAccess, "dev@acme.com"),
      surface: { name: "cli", via: "process", scope: "write" },
      cube: fake.cube,
      timezone: "America/New_York",
      weekStart: "monday",
      repoDir: acmeDir,
      now: () => new Date("2026-11-18T14:00:00.000Z"),
      dagster: dagsterReads(dagster.url),
    };

    const graph = await buildLineage(context);
    expect(graph.dagsterConnected).toBe(false);
    expect(graph.dagsterWarning).toBeDefined();
    expect(graph.nodes.some((node) => node.id === "model:fct_orders")).toBe(true);
    expect(graph.nodes.some((node) => node.id === "cube:orders")).toBe(true);
  });
});
