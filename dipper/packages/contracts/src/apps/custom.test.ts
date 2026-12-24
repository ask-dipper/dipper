import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import {
  CustomApp,
  CustomFilePath,
  CustomTableSchema,
  checkTableMigrations,
  diffCapabilities,
  mergePreservedTables,
  type CustomCapabilities,
  type CustomTableSchema as TableSchema,
} from "./custom.ts";

describe("CustomApp and CustomFilePath schemas", () => {
  it("accepts a valid custom app manifest with declared capabilities", () => {
    const manifest = {
      version: 1,
      runtime: "v1",
      entry: "src/App.tsx",
      capabilities: {
        datasets: ["customers_directory"],
        queries: ["orders.count", "customers.lifetime_value"],
        preferences: true,
        tables: ["notes", "assignments"],
        functions: ["churn_score"],
        actions: ["app.create", "dbt.draft"],
      },
    };
    expect(Value.Check(CustomApp, manifest)).toBe(true);
  });

  it("rejects traversal, absolute, or unsupported entry paths and non-allowlisted actions", () => {
    expect(
      Value.Check(CustomApp, {
        version: 1,
        runtime: "v1",
        entry: "../evil.tsx",
        capabilities: {},
      }),
    ).toBe(false);
    expect(
      Value.Check(CustomApp, {
        version: 1,
        runtime: "v1",
        entry: "functions/app.py",
        capabilities: {},
      }),
    ).toBe(false);
    expect(
      Value.Check(CustomApp, {
        version: 1,
        runtime: "v1",
        entry: "src/App.tsx",
        capabilities: { actions: ["access.edit"] },
      }),
    ).toBe(false);
  });

  it("accepts safe relative package paths and rejects unsafe or unexpected ones", () => {
    for (const ok of [
      "src/App.tsx",
      "src/components/CustomerCard.tsx",
      "src/styles.css",
      "src/helpers.ts",
      "src/config.json",
      "functions/churn_score.py",
      "tables/customer_notes.yaml",
      "tests/segments.test.ts",
      "tests/dates.interaction.json",
    ]) {
      expect(Value.Check(CustomFilePath, ok)).toBe(true);
    }
    for (const bad of [
      "app.yaml",
      "/src/App.tsx",
      "src/../secrets.ts",
      "src/.env",
      "functions/sub/nested.py",
      "tables/nested/notes.yaml",
      "tables/notes.json",
      "tests/../dates.interaction.json",
      "tests/dates.json",
      "src/App.sh",
      "src\\App.tsx",
    ]) {
      expect(Value.Check(CustomFilePath, bad)).toBe(false);
    }
  });
});

describe("CustomTableSchema", () => {
  it("validates typed operational table definitions", () => {
    const table: TableSchema = {
      name: "customer_notes",
      description: "Retention notes keyed by customer.",
      keyedBy: "customer_id",
      write: "editors",
      columns: [
        { name: "customer_id", type: "text", required: true, references: "customers.id" },
        { name: "body", type: "text", required: true },
        { name: "stage", type: "text", enum: ["outreach", "won", "lost"], default: "outreach" },
      ],
    };
    expect(Value.Check(CustomTableSchema, table)).toBe(true);
    expect(Value.Check(CustomTableSchema, { name: "empty", columns: [] })).toBe(false);
  });
});

describe("diffCapabilities", () => {
  it("treats all declared capabilities as additions on first publish", () => {
    const after: CustomCapabilities = {
      datasets: ["directory"],
      preferences: true,
      tables: ["notes"],
      functions: ["churn_score"],
      actions: ["app.create"],
    };
    const diff = diffCapabilities(undefined, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.hasAdditions).toBe(true);
    expect(diff.datasets.added).toEqual(["directory"]);
    expect(diff.preferences).toBe("added");
    expect(diff.tables.added).toEqual(["notes"]);
    expect(diff.functions.added).toEqual(["churn_score"]);
    expect(diff.actions.added).toEqual(["app.create"]);
  });

  it("distinguishes added, removed, and unchanged capabilities between revisions", () => {
    const before: CustomCapabilities = {
      datasets: ["directory"],
      queries: ["orders.count"],
      preferences: true,
      tables: ["notes"],
      functions: ["churn_score"],
      actions: ["app.create"],
    };
    const after: CustomCapabilities = {
      datasets: ["directory", "wholesale"],
      queries: ["orders.count"],
      preferences: true,
      tables: ["notes", "wholesale_pipeline"],
      functions: [],
      actions: ["app.create"],
    };
    const diff = diffCapabilities(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.hasAdditions).toBe(true);
    expect(diff.datasets).toEqual({
      added: ["wholesale"],
      removed: [],
      unchanged: ["directory"],
    });
    expect(diff.tables).toEqual({
      added: ["wholesale_pipeline"],
      removed: [],
      unchanged: ["notes"],
    });
    expect(diff.functions).toEqual({ added: [], removed: ["churn_score"], unchanged: [] });
    expect(diff.preferences).toBe("unchanged");
  });

  it("reports no additions when capabilities only shrink or stay equal", () => {
    const before: CustomCapabilities = { tables: ["notes", "tags"], preferences: true };
    const after: CustomCapabilities = { tables: ["notes"], preferences: false };
    const diff = diffCapabilities(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.hasAdditions).toBe(false);
    expect(diff.preferences).toBe("removed");
    expect(diff.tables.removed).toEqual(["tags"]);
  });
});

describe("checkTableMigrations", () => {
  const notesV1: TableSchema = {
    name: "notes",
    columns: [
      { name: "customer_id", type: "text", required: true },
      { name: "body", type: "text", required: true },
      { name: "stage", type: "text", enum: ["new", "contacted"] },
    ],
  };

  it("allows safe additive table and column changes", () => {
    const notesV2: TableSchema = {
      name: "notes",
      columns: [
        { name: "customer_id", type: "text", required: true },
        { name: "body", type: "text", required: false },
        { name: "stage", type: "text", enum: ["new", "contacted", "awaiting_samples"] },
        { name: "priority", type: "text", required: true, default: "normal" },
        { name: "follow_up_at", type: "date" },
      ],
    };
    const wholesale: TableSchema = {
      name: "wholesale",
      columns: [{ name: "account_id", type: "text", required: true }],
    };
    const report = checkTableMigrations({ notes: notesV1 }, { notes: notesV2, wholesale });
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([]);
    expect(
      report.changes.map(
        (c) => `${c.kind}:${c.table}${c.column === undefined ? "" : `.${c.column}`}`,
      ),
    ).toEqual([
      "relax_column:notes.body",
      "relax_column:notes.stage",
      "add_column:notes.priority",
      "add_column:notes.follow_up_at",
      "add_table:wholesale",
    ]);
  });

  it("refuses destructive table drops, column drops, type changes, tightening without default, and enum narrowing", () => {
    const dropped = checkTableMigrations({ notes: notesV1 }, {});
    expect(dropped.ok).toBe(false);
    expect(dropped.problems[0]).toContain("notes");

    const broken: TableSchema = {
      name: "notes",
      primaryKey: "customer_id",
      columns: [
        { name: "customer_id", type: "integer", required: true },
        { name: "stage", type: "text", required: true, enum: ["new"] },
      ],
    };
    const report = checkTableMigrations({ notes: notesV1 }, { notes: broken });
    expect(report.ok).toBe(false);
    expect(report.problems.join(" ")).toContain("primaryKey");
    expect(report.problems.join(" ")).toContain("customer_id");
    expect(report.problems.join(" ")).toContain("body");
    expect(report.problems.join(" ")).toContain("stage");
  });
});

describe("mergePreservedTables", () => {
  const v1Notes: TableSchema = {
    name: "notes",
    columns: [
      { name: "customer_id", type: "text", required: true },
      { name: "body", type: "text", required: true },
    ],
  };
  const v2Notes: TableSchema = {
    name: "notes",
    columns: [
      { name: "customer_id", type: "text", required: true },
      { name: "body", type: "text", required: true },
      { name: "stage", type: "text", default: "new" },
    ],
  };
  const v2Wholesale: TableSchema = {
    name: "wholesale",
    columns: [{ name: "account_id", type: "text", required: true }],
  };

  it("preserves tables and columns added after an older version during code rollback", () => {
    const merged = mergePreservedTables(
      { notes: v2Notes, wholesale: v2Wholesale },
      { notes: v1Notes },
    );
    expect(merged.ok).toBe(true);
    expect(Object.keys(merged.tables).toSorted()).toEqual(["notes", "wholesale"]);
    expect(merged.tables["notes"]?.columns.map((c) => c.name)).toEqual([
      "customer_id",
      "body",
      "stage",
    ]);
    expect(merged.preservedTables).toEqual(["wholesale"]);
    expect(merged.preservedColumns).toEqual(["notes.stage"]);
  });

  it("keeps a live column whose rules were relaxed after the older version", () => {
    const older: TableSchema = {
      name: "notes",
      columns: [
        { name: "body", type: "text", required: true },
        { name: "stage", type: "text", enum: ["new", "won"] },
        { name: "owner", type: "text", enum: ["a"] },
      ],
    };
    const live: TableSchema = {
      name: "notes",
      columns: [
        { name: "stage", type: "text", enum: ["new", "won", "lost"] },
        { name: "owner", type: "text" },
        { name: "body", type: "text" },
      ],
    };
    const merged = mergePreservedTables({ notes: live }, { notes: older });
    expect(merged.tables["notes"]?.columns).toEqual([
      { name: "body", type: "text" },
      { name: "stage", type: "text", enum: ["new", "won", "lost"] },
      { name: "owner", type: "text" },
    ]);
    expect(checkTableMigrations({ notes: live }, merged.tables).problems).toEqual([]);
  });

  it("refuses rollback when an older table has an incompatible column type conflict", () => {
    const incompatibleV1: TableSchema = {
      name: "notes",
      columns: [{ name: "customer_id", type: "integer", required: true }],
    };
    const merged = mergePreservedTables({ notes: v2Notes }, { notes: incompatibleV1 });
    expect(merged.ok).toBe(false);
    expect(merged.problems[0]).toContain("customer_id");
  });
});
