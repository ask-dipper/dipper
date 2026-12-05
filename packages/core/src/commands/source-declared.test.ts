// source.declared: reading the dbt sources declared in the client repo's dbt project.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commands, runCommand } from "../registry.ts";
import { offers } from "../surface.ts";
import { messageOf, setUp } from "../test/sources.ts";

const PLANNING_FILE = "transform/models/staging/planning/_planning__sources.yml";
const HELPDESK_FILE = "transform/models/staging/helpdesk/_helpdesk__sources.yml";
const ORDERS_FILE = "transform/models/marts/fct_orders.yml";

const PLANNING_YAML = `version: 2
sources:
  - name: planning
    description: Raw tables in raw_planning.
    schema: raw_planning
    tables:
      - name: daily_targets
        description: Daily forecast targets.
        columns:
          - name: day
            data_type: date
            description: Target date.
            config:
              meta:
                pii: false
          - name: target_revenue
            data_type: double
      - name: catalog_items
        description: Catalog items tab.
        columns:
          - name: sku
            data_type: varchar
            config:
              meta:
                pii: false
          - name: contact_email
            data_type: varchar
            config:
              meta:
                pii: true
          - name: backup_email
            data_type: varchar
            meta:
              pii: true
          - name: region
            data_type: varchar
            meta:
              pii: false
`;

const HELPDESK_YAML = `version: 2
sources:
  - name: helpdesk
    description: Support tickets.
    schema: raw_helpdesk
    tables:
      - name: tickets
        columns:
          - name: id
            data_type: bigint
            config:
              meta:
                pii: false
          - name: requester_email
            data_type: varchar
            config:
              meta:
                pii: true
`;

const ORDERS_MODEL_YAML = `version: 2
models:
  - name: fct_orders
    description: One row per order.
    columns:
      - name: order_id
        data_type: varchar
`;

async function declaredRepo(email = "omar@acme.com") {
  const { context, repoDir } = await setUp(email);
  await mkdir(join(repoDir, "transform/models/staging/planning"), { recursive: true });
  await mkdir(join(repoDir, "transform/models/staging/helpdesk"), { recursive: true });
  await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
  await writeFile(join(repoDir, PLANNING_FILE), PLANNING_YAML);
  await writeFile(join(repoDir, HELPDESK_FILE), HELPDESK_YAML);
  await writeFile(join(repoDir, ORDERS_FILE), ORDERS_MODEL_YAML);
  return { context, repoDir };
}

describe("source.declared", () => {
  it("lists every declared source and table summary without columns when unfiltered", async () => {
    const { context } = await declaredRepo();
    await expect(runCommand("source.declared", {}, context)).resolves.toEqual({
      ok: true,
      result: {
        sources: [
          {
            name: "helpdesk",
            schema: "raw_helpdesk",
            description: "Support tickets.",
            file: HELPDESK_FILE,
            tables: [
              {
                name: "tickets",
                read: "{{ source('helpdesk', 'tickets') }}",
                columnCount: 2,
                piiColumns: ["requester_email"],
              },
            ],
          },
          {
            name: "planning",
            schema: "raw_planning",
            description: "Raw tables in raw_planning.",
            file: PLANNING_FILE,
            tables: [
              {
                name: "catalog_items",
                read: "{{ source('planning', 'catalog_items') }}",
                description: "Catalog items tab.",
                columnCount: 4,
                piiColumns: ["contact_email", "backup_email"],
              },
              {
                name: "daily_targets",
                read: "{{ source('planning', 'daily_targets') }}",
                description: "Daily forecast targets.",
                columnCount: 2,
                piiColumns: [],
              },
            ],
          },
        ],
      },
    });
  });

  it("reads config.meta.pii, legacy meta.pii, and omitted pii accurately when filtering by source", async () => {
    const { context } = await declaredRepo();
    const byName = await runCommand("source.declared", { source: "planning" }, context);
    expect(byName).toEqual({
      ok: true,
      result: {
        sources: [
          {
            name: "planning",
            schema: "raw_planning",
            description: "Raw tables in raw_planning.",
            file: PLANNING_FILE,
            tables: [
              {
                name: "catalog_items",
                read: "{{ source('planning', 'catalog_items') }}",
                description: "Catalog items tab.",
                columnCount: 4,
                piiColumns: ["contact_email", "backup_email"],
                columns: [
                  { name: "sku", type: "varchar", pii: false },
                  { name: "contact_email", type: "varchar", pii: true },
                  { name: "backup_email", type: "varchar", pii: true },
                  { name: "region", type: "varchar", pii: false },
                ],
              },
              {
                name: "daily_targets",
                read: "{{ source('planning', 'daily_targets') }}",
                description: "Daily forecast targets.",
                columnCount: 2,
                piiColumns: [],
                columns: [
                  { name: "day", type: "date", description: "Target date.", pii: false },
                  { name: "target_revenue", type: "double" },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("matches source by raw schema case-insensitively and refuses an unknown source", async () => {
    const { context } = await declaredRepo();
    await expect(
      runCommand("source.declared", { source: "RAW_PLANNING" }, context),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        sources: [
          {
            name: "planning",
            tables: [
              {
                name: "catalog_items",
                columns: [
                  { name: "sku", type: "varchar", pii: false },
                  { name: "contact_email", type: "varchar", pii: true },
                  { name: "backup_email", type: "varchar", pii: true },
                  { name: "region", type: "varchar", pii: false },
                ],
              },
              { name: "daily_targets" },
            ],
          },
        ],
      },
    });
    const missing = await runCommand("source.declared", { source: "unknown" }, context);
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(missing)).toContain("helpdesk, planning");
  });

  it("filters by table case-insensitively and refuses unknown tables with helpful names", async () => {
    const { context } = await declaredRepo();
    await expect(
      runCommand("source.declared", { table: "CATALOG_ITEMS" }, context),
    ).resolves.toEqual({
      ok: true,
      result: {
        sources: [
          {
            name: "planning",
            schema: "raw_planning",
            description: "Raw tables in raw_planning.",
            file: PLANNING_FILE,
            tables: [
              {
                name: "catalog_items",
                read: "{{ source('planning', 'catalog_items') }}",
                description: "Catalog items tab.",
                columnCount: 4,
                piiColumns: ["contact_email", "backup_email"],
                columns: [
                  { name: "sku", type: "varchar", pii: false },
                  { name: "contact_email", type: "varchar", pii: true },
                  { name: "backup_email", type: "varchar", pii: true },
                  { name: "region", type: "varchar", pii: false },
                ],
              },
            ],
          },
        ],
      },
    });

    const missingInSource = await runCommand(
      "source.declared",
      { source: "planning", table: "missing" },
      context,
    );
    expect(missingInSource).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(missingInSource)).toContain("catalog_items, daily_targets");

    const missingAcross = await runCommand("source.declared", { table: "missing" }, context);
    expect(missingAcross).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(missingAcross)).toContain("helpdesk.tickets");
    expect(messageOf(missingAcross)).toContain("planning.catalog_items");
  });

  it("filters by search across column names and table names", async () => {
    const { context } = await declaredRepo();
    await expect(runCommand("source.declared", { search: "EMAIL" }, context)).resolves.toEqual({
      ok: true,
      result: {
        sources: [
          {
            name: "helpdesk",
            schema: "raw_helpdesk",
            description: "Support tickets.",
            file: HELPDESK_FILE,
            tables: [
              {
                name: "tickets",
                read: "{{ source('helpdesk', 'tickets') }}",
                columnCount: 2,
                piiColumns: ["requester_email"],
                columns: [{ name: "requester_email", type: "varchar", pii: true }],
              },
            ],
          },
          {
            name: "planning",
            schema: "raw_planning",
            description: "Raw tables in raw_planning.",
            file: PLANNING_FILE,
            tables: [
              {
                name: "catalog_items",
                read: "{{ source('planning', 'catalog_items') }}",
                description: "Catalog items tab.",
                columnCount: 4,
                piiColumns: ["contact_email", "backup_email"],
                columns: [
                  { name: "contact_email", type: "varchar", pii: true },
                  { name: "backup_email", type: "varchar", pii: true },
                ],
              },
            ],
          },
        ],
      },
    });

    await expect(
      runCommand("source.declared", { search: "daily_targets" }, context),
    ).resolves.toEqual({
      ok: true,
      result: {
        sources: [
          {
            name: "planning",
            schema: "raw_planning",
            description: "Raw tables in raw_planning.",
            file: PLANNING_FILE,
            tables: [
              {
                name: "daily_targets",
                read: "{{ source('planning', 'daily_targets') }}",
                description: "Daily forecast targets.",
                columnCount: 2,
                piiColumns: [],
                columns: [
                  { name: "day", type: "date", description: "Target date.", pii: false },
                  { name: "target_revenue", type: "double" },
                ],
              },
            ],
          },
        ],
      },
    });

    await expect(
      runCommand("source.declared", { search: "nonexistent" }, context),
    ).resolves.toEqual({
      ok: true,
      result: { sources: [] },
    });
  });

  it("returns empty when no dbt project or no sources exist, and fails not_found when filtering", async () => {
    const { context } = await setUp();
    await expect(runCommand("source.declared", {}, context)).resolves.toEqual({
      ok: true,
      result: { sources: [] },
    });
    await expect(runCommand("source.declared", { search: "x" }, context)).resolves.toEqual({
      ok: true,
      result: { sources: [] },
    });
    await expect(
      runCommand("source.declared", { source: "planning" }, context),
    ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
    await expect(
      runCommand("source.declared", { table: "catalog_items" }, context),
    ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });

    const emptyProject = await declaredRepo();
    await rm(join(emptyProject.repoDir, PLANNING_FILE));
    await rm(join(emptyProject.repoDir, HELPDESK_FILE));
    await expect(runCommand("source.declared", {}, emptyProject.context)).resolves.toEqual({
      ok: true,
      result: { sources: [] },
    });
  });

  it("refuses malformed YAML in dbt model files", async () => {
    const { context, repoDir } = await declaredRepo();
    await writeFile(join(repoDir, PLANNING_FILE), "version: 2\nsources: [\n");
    await expect(runCommand("source.declared", {}, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_file" },
    });
  });

  it("allows developers, refuses non-developers, and is withheld from external MCP", async () => {
    const viewer = await declaredRepo("sam@acme.com");
    await expect(runCommand("source.declared", {}, viewer.context)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    const command = commands.find((each) => each.name === "source.declared");
    expect(command).toBeDefined();
    expect(command === undefined ? true : offers({ name: "mcp", scope: "read" }, command)).toBe(
      false,
    );
  });
});
