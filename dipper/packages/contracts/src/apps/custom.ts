// Browser-safe contract for custom apps (concept/custom-apps.md): manifest, capabilities,
// typed operational table schemas, capability diffs, and additive-only migration checks.
import Type, { type Static } from "typebox";
import { Member } from "../cube/schema.ts";
import { strict } from "../strict.ts";
import { Name } from "./kinds/parts.ts";

export const CUSTOM_APP_RUNTIME = "v1" as const;
export const MAX_CUSTOM_FILES = 64;
export const MAX_CUSTOM_FILE_BYTES = 250_000;
export const MAX_CUSTOM_TOTAL_BYTES = 1_500_000;

/** Platform allowlist of consequential Dipper commands a custom app may request via confirmation. */
export const CUSTOM_APP_ALLOWED_ACTIONS = [
  "app.create",
  "routine.create",
  "dbt.draft",
  "metric.draft",
] as const;

const CustomAction = Type.Enum([...CUSTOM_APP_ALLOWED_ACTIONS], {
  description: "An allowlisted Dipper command a custom app may request through host confirmation.",
});

/** Entry file inside src/, such as src/App.tsx. */
export const CustomEntryPath = Type.String({
  maxLength: 180,
  pattern: "^src/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\\.(?:tsx|ts|jsx|js)$",
  description: "Relative entry point inside src/, such as src/App.tsx.",
});

const interactionPath = "tests/[A-Za-z0-9_-]+\\.interaction\\.json";
export const CustomInteractionPath = Type.String({
  maxLength: 180,
  pattern: `^${interactionPath}$`,
  description: "A saved check in this app, such as tests/period.interaction.json.",
});

const testPath = "tests/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\\.test\\.(?:tsx|ts|jsx|js)";
/** Small tests of an app's own calculations, run without the client's data. */
export const CustomTestPath = Type.String({
  maxLength: 180,
  pattern: `^${testPath}$`,
  description: "A file of small tests in this app, such as tests/margin.test.ts.",
});

/** Any check saved with an app: small tests or an interaction to replay. */
export const CustomSavedPath = Type.String({
  maxLength: 180,
  pattern: `^(?:${testPath}|${interactionPath})$`,
  description:
    "A saved check in this app, such as tests/margin.test.ts or tests/period.interaction.json.",
});

/** What names a function or a table in the app's folder. */
export const APP_CODE = "functions/[a-z][a-z0-9_]{0,63}\\.py|tables/[a-z][a-z0-9_]{0,63}\\.yaml";
/** A function or a table in the app's folder, which a custom app and a custom card share. */
export const AppCodePath = Type.String({
  maxLength: 80,
  pattern: `^(?:${APP_CODE})$`,
  description:
    "A Python function or a table's columns in the app's folder, such as functions/score.py or tables/notes.yaml.",
});

/** Any package file stored alongside app.yaml in apps/<id>/. */
export const CustomFilePath = Type.String({
  maxLength: 180,
  pattern: `^(?:src/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\\.(?:tsx|ts|jsx|js|css|json)|${APP_CODE}|${testPath}|${interactionPath})$`,
  description: "Relative file path under src/, functions/, tables/, or tests/.",
});
export type CustomFilePath = Static<typeof CustomFilePath>;

const CustomColumnType = Type.Enum([
  "text",
  "number",
  "integer",
  "boolean",
  "date",
  "timestamp",
  "json",
]);

const CustomColumn = Type.Object(
  {
    name: Name,
    type: CustomColumnType,
    required: Type.Optional(Type.Boolean()),
    default: Type.Optional(Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()])),
    enum: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
        minItems: 1,
        maxItems: 64,
        uniqueItems: true,
      }),
    ),
    references: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 120,
        description: "Optional business entity reference, such as customers.id.",
      }),
    ),
    description: Type.Optional(Type.String({ maxLength: 280 })),
  },
  strict,
);
type CustomColumn = Static<typeof CustomColumn>;

const CustomTableWriteAccess = Type.Enum(["viewers", "editors", "owner"], {
  description:
    "Who may insert, update, or delete records in this shared table. Defaults to editors.",
});

/** Definition stored in apps/<id>/tables/<name>.yaml. */
export const CustomTableSchema = Type.Object(
  {
    name: Name,
    description: Type.Optional(Type.String({ maxLength: 280 })),
    primaryKey: Type.Optional(Name),
    keyedBy: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 120,
        description: "Stable business entity identifier column, such as customer_id.",
      }),
    ),
    write: Type.Optional(CustomTableWriteAccess),
    columns: Type.Array(CustomColumn, { minItems: 1, maxItems: 64 }),
  },
  strict,
);
export type CustomTableSchema = Static<typeof CustomTableSchema>;

/** Capabilities declared in apps/<id>/app.yaml and reviewed on every publish. */
export const CustomCapabilities = Type.Object(
  {
    datasets: Type.Optional(
      Type.Array(Name, {
        uniqueItems: true,
        description: "Named datasets declared in app.yaml that this custom app may read.",
      }),
    ),
    queries: Type.Optional(
      Type.Array(Member, {
        uniqueItems: true,
        description: "Cube members the app may query ad hoc through dipper.query.",
      }),
    ),
    preferences: Type.Optional(
      Type.Boolean({
        description: "Whether the app stores per-user personal preferences.",
      }),
    ),
    tables: Type.Optional(
      Type.Array(Name, {
        uniqueItems: true,
        description: "Shared operational tables declared under tables/<name>.yaml.",
      }),
    ),
    functions: Type.Optional(
      Type.Array(Name, {
        uniqueItems: true,
        description: "On-demand Python functions declared under functions/<name>.py.",
      }),
    ),
    actions: Type.Optional(
      Type.Array(CustomAction, {
        uniqueItems: true,
        description: "Allowlisted Dipper commands the app may request through host confirmation.",
      }),
    ),
  },
  strict,
);
export type CustomCapabilities = Static<typeof CustomCapabilities>;

/**
 * What the code of a card on a grid app may do besides drawing its datasets, reviewed on every
 * publish as a custom app's capabilities are. The card names its datasets itself.
 */
export const CardCapabilities = Type.Pick(
  CustomCapabilities,
  ["preferences", "tables", "functions", "actions"],
  {
    ...strict,
    minProperties: 1,
    description:
      "What the code may do besides drawing, through dipper from @dipper/component-sdk: keep each person's preferences, save records in the app's tables, run the app's own Python functions, and ask the person to allow a Dipper action. Only for the app's own code, not a shared component. Write its functions/<name>.py and tables/<name>.yaml with app.code first in the same edit.",
  },
);
export type CardCapabilities = Static<typeof CardCapabilities>;

/** Manifest block stored under `custom` in apps/<id>/app.yaml. */
export const CustomApp = Type.Object(
  {
    version: Type.Literal(1),
    runtime: Type.Literal(CUSTOM_APP_RUNTIME, {
      description: "Pinned custom app runtime version.",
    }),
    entry: CustomEntryPath,
    capabilities: CustomCapabilities,
  },
  strict,
);
export type CustomApp = Static<typeof CustomApp>;

/** Added, removed, and unchanged entries for one capability list. */
export const CapabilityListDiff = Type.Object(
  {
    added: Type.Array(Type.String()),
    removed: Type.Array(Type.String()),
    unchanged: Type.Array(Type.String()),
  },
  strict,
);
export type CapabilityListDiff = Static<typeof CapabilityListDiff>;

const PreferenceDiff = Type.Enum(["added", "removed", "unchanged"]);
type PreferenceDiff = Static<typeof PreferenceDiff>;

/** Summary of capability changes shown before publishing a custom app draft. */
export const CapabilityDiff = Type.Object(
  {
    datasets: CapabilityListDiff,
    queries: CapabilityListDiff,
    preferences: PreferenceDiff,
    tables: CapabilityListDiff,
    functions: CapabilityListDiff,
    actions: CapabilityListDiff,
    hasAdditions: Type.Boolean(),
    hasChanges: Type.Boolean(),
  },
  strict,
);
export type CapabilityDiff = Static<typeof CapabilityDiff>;

const TableMigrationChange = Type.Object(
  {
    kind: Type.Enum(["add_table", "add_column", "relax_column"]),
    table: Name,
    column: Type.Optional(Name),
    detail: Type.String(),
  },
  strict,
);
type TableMigrationChange = Static<typeof TableMigrationChange>;

export const TableMigrationReport = Type.Object(
  {
    ok: Type.Boolean(),
    changes: Type.Array(TableMigrationChange),
    problems: Type.Array(Type.String()),
  },
  strict,
);
export type TableMigrationReport = Static<typeof TableMigrationReport>;

export const CustomCheckItem = Type.Object(
  {
    name: Type.String(),
    status: Type.Enum(["pass", "warn", "fail"]),
    detail: Type.String(),
  },
  strict,
);
export type CustomCheckItem = Static<typeof CustomCheckItem>;

export const CustomFileStatus = Type.Object(
  {
    path: CustomFilePath,
    status: Type.Enum(["added", "modified", "removed", "unchanged"]),
    bytes: Type.Integer({ minimum: 0 }),
  },
  strict,
);
export type CustomFileStatus = Static<typeof CustomFileStatus>;

export const CustomSavedCheck = Type.Object(
  {
    path: CustomSavedPath,
    status: Type.Enum(["passed", "failed", "unavailable", "not_run"], {
      description: "Unavailable means the check couldn't run, so it says nothing about the app.",
    }),
    live: Type.Boolean({
      description:
        "True when the app read live data during the check, so the data may be the cause.",
    }),
    problems: Type.Array(Type.String()),
  },
  strict,
);
export type CustomSavedCheck = Static<typeof CustomSavedCheck>;

/** The app's saved checks and how they went on exactly this version of its files. */
export const CustomSavedChecks = Type.Object(
  {
    ranAt: Type.Optional(Type.String({ description: "When they ran. Unset when they haven't." })),
    by: Type.Optional(Type.String({ description: "The email of who they ran as." })),
    checks: Type.Array(CustomSavedCheck),
  },
  strict,
);
export type CustomSavedChecks = Static<typeof CustomSavedChecks>;

/** The checks a person must accept before publishing: live ones that failed, and any that couldn't run. */
export function checksToAcknowledge(saved: CustomSavedChecks | undefined): string[] {
  return (saved?.checks ?? [])
    .filter(({ status, live }) => status === "unavailable" || (status === "failed" && live))
    .map(({ path }) => path);
}

/** How many records a custom app's table holds. */
export const TableCount = Type.Object({ table: Name, count: Type.Integer({ minimum: 0 }) }, strict);
export type TableCount = Static<typeof TableCount>;

/** The records entered while trying a draft, and what publishing does with them. */
export const CustomDraftRecords = Type.Object(
  {
    firstPublish: Type.Boolean({
      description:
        "True when the app was never published. Only then can publishing copy the draft's records to the live app.",
    }),
    tables: Type.Array(TableCount),
    says: Type.String({
      description: "The counts and what publishing does with the records, to tell the person.",
    }),
  },
  strict,
);
export type CustomDraftRecords = Static<typeof CustomDraftRecords>;

/** Review payload attached to DraftView for custom apps. */
export const CustomReview = Type.Object(
  {
    files: Type.Array(CustomFileStatus),
    capabilities: CapabilityDiff,
    migrations: TableMigrationReport,
    checks: Type.Array(CustomCheckItem),
    saved: Type.Optional(CustomSavedChecks),
    /** Missing when the draft holds no records. */
    records: Type.Optional(CustomDraftRecords),
    tables: Type.Array(CustomTableSchema),
  },
  strict,
);
export type CustomReview = Static<typeof CustomReview>;

function diffList(
  before: readonly string[] | undefined,
  after: readonly string[] | undefined,
): CapabilityListDiff {
  const prev = new Set(before ?? []);
  const next = new Set(after ?? []);
  const added = [...next].filter((item) => !prev.has(item));
  const removed = [...prev].filter((item) => !next.has(item));
  const unchanged = [...next].filter((item) => prev.has(item));
  return { added, removed, unchanged };
}

function diffFlag(before: boolean | undefined, after: boolean | undefined): PreferenceDiff {
  const was = before === true;
  const now = after === true;
  if (!was && now) {
    return "added";
  }
  return was && !now ? "removed" : "unchanged";
}

/** Computes what capabilities a draft adds, removes, or keeps relative to the published app. */
export function diffCapabilities(
  before: CustomCapabilities | undefined,
  after: CustomCapabilities,
): CapabilityDiff {
  const datasets = diffList(before?.datasets, after.datasets);
  const queries = diffList(before?.queries, after.queries);
  const tables = diffList(before?.tables, after.tables);
  const functions = diffList(before?.functions, after.functions);
  const actions = diffList(before?.actions, after.actions);
  const preferences = diffFlag(before?.preferences, after.preferences);
  const lists = [datasets, queries, tables, functions, actions];
  const hasAdditions = preferences === "added" || lists.some((list) => list.added.length > 0);
  const hasChanges =
    preferences !== "unchanged" ||
    lists.some((list) => list.added.length > 0 || list.removed.length > 0);
  return {
    datasets,
    queries,
    preferences,
    tables,
    functions,
    actions,
    hasAdditions,
    hasChanges,
  };
}

function enumProblem(table: string, prev: CustomColumn, next: CustomColumn): string | undefined {
  if (prev.enum === undefined) {
    return next.enum === undefined
      ? undefined
      : `Table ${table} column ${prev.name} cannot add an enum restriction to existing data.`;
  }
  if (next.enum === undefined) {
    return undefined;
  }
  const removed = prev.enum.filter((value) => next.enum?.includes(value) !== true);
  return removed.length === 0
    ? undefined
    : `Table ${table} column ${prev.name} cannot remove allowed values (${removed.join(", ")}).`;
}

function columnRelaxed(prev: CustomColumn, next: CustomColumn): string | undefined {
  const parts: string[] = [];
  if (prev.required === true && next.required !== true) {
    parts.push("made optional");
  }
  if (prev.enum !== undefined && next.enum === undefined) {
    parts.push("removed enum restriction");
  } else if (prev.enum !== undefined && next.enum !== undefined) {
    const added = next.enum.filter((value) => prev.enum?.includes(value) !== true);
    if (added.length > 0) {
      parts.push(`added enum values ${added.join(", ")}`);
    }
  }
  return parts.length === 0 ? undefined : parts.join("; ");
}

function checkExistingColumn(
  table: string,
  prev: CustomColumn,
  next: CustomColumn | undefined,
  changes: TableMigrationChange[],
  problems: string[],
): void {
  if (next === undefined) {
    problems.push(`Table ${table} cannot drop existing column ${prev.name} in v1.`);
    return;
  }
  if (prev.type !== next.type) {
    problems.push(
      `Table ${table} cannot change column ${prev.name} type from ${prev.type} to ${next.type}.`,
    );
  }
  if (prev.required !== true && next.required === true && next.default === undefined) {
    problems.push(
      `Table ${table} column ${prev.name} cannot become required without a default value.`,
    );
  }
  const enumIssue = enumProblem(table, prev, next);
  if (enumIssue !== undefined) {
    problems.push(enumIssue);
  }
  const relaxed = columnRelaxed(prev, next);
  if (relaxed !== undefined) {
    changes.push({ kind: "relax_column", table, column: prev.name, detail: relaxed });
  }
}

function checkAddedColumn(
  table: string,
  column: CustomColumn,
  changes: TableMigrationChange[],
  problems: string[],
): void {
  if (column.required === true && column.default === undefined) {
    problems.push(
      `Table ${table} cannot add required column ${column.name} without a default value.`,
    );
    return;
  }
  changes.push({
    kind: "add_column",
    table,
    column: column.name,
    detail: `add ${column.type} column`,
  });
}

function checkTableUpgrade(
  prev: CustomTableSchema,
  next: CustomTableSchema,
  changes: TableMigrationChange[],
  problems: string[],
): void {
  const prevKey = prev.primaryKey ?? "id";
  const nextKey = next.primaryKey ?? "id";
  if (prevKey !== nextKey) {
    problems.push(`Table ${prev.name} cannot change primaryKey from ${prevKey} to ${nextKey}.`);
  }
  const nextByName = new Map(next.columns.map((column) => [column.name, column]));
  const prevNames = new Set(prev.columns.map((column) => column.name));
  for (const column of prev.columns) {
    checkExistingColumn(prev.name, column, nextByName.get(column.name), changes, problems);
  }
  for (const column of next.columns) {
    if (!prevNames.has(column.name)) {
      checkAddedColumn(prev.name, column, changes, problems);
    }
  }
}

/** Checks that table schema changes are strictly additive and safe for existing operational data. */
export function checkTableMigrations(
  before: Readonly<Record<string, CustomTableSchema>>,
  after: Readonly<Record<string, CustomTableSchema>>,
): TableMigrationReport {
  const changes: TableMigrationChange[] = [];
  const problems: string[] = [];
  for (const [name, prev] of Object.entries(before)) {
    const next = after[name];
    if (next === undefined) {
      problems.push(`Table ${name} cannot be removed because stored records would be lost.`);
      continue;
    }
    checkTableUpgrade(prev, next, changes, problems);
  }
  for (const [name, next] of Object.entries(after)) {
    if (!Object.hasOwn(before, name)) {
      changes.push({
        kind: "add_table",
        table: name,
        detail: `create table (${String(next.columns.length)} columns)`,
      });
    }
  }
  return { ok: problems.length === 0, changes, problems };
}

interface MergedTables {
  readonly ok: boolean;
  readonly tables: Record<string, CustomTableSchema>;
  readonly preservedTables: readonly string[];
  readonly preservedColumns: readonly string[];
  readonly problems: readonly string[];
}

function mergeColumns(
  table: string,
  live: CustomTableSchema,
  target: CustomTableSchema,
  preservedColumns: string[],
  problems: string[],
): CustomTableSchema {
  if ((live.primaryKey ?? "id") !== (target.primaryKey ?? "id")) {
    problems.push(
      `Cannot restore table ${table}: primaryKey ${target.primaryKey ?? "id"} conflicts with live ${live.primaryKey ?? "id"}.`,
    );
  }
  const targetByName = new Map(target.columns.map((col) => [col.name, col]));
  const merged = [...target.columns];
  for (const liveCol of live.columns) {
    const older = targetByName.get(liveCol.name);
    if (older === undefined) {
      merged.push(liveCol);
      preservedColumns.push(`${table}.${liveCol.name}`);
    } else if (older.type !== liveCol.type) {
      problems.push(
        `Cannot restore table ${table}: column ${liveCol.name} was ${older.type} but live data uses ${liveCol.type}.`,
      );
    }
  }
  return { ...target, columns: merged };
}

/**
 * Preserves live tables and additive columns when restoring an older code version so code rollback
 * never drops stored operational records, while refusing incompatible schema conflicts.
 */
export function mergePreservedTables(
  live: Readonly<Record<string, CustomTableSchema>>,
  target: Readonly<Record<string, CustomTableSchema>>,
): MergedTables {
  const tables: Record<string, CustomTableSchema> = {};
  const preservedTables: string[] = [];
  const preservedColumns: string[] = [];
  const problems: string[] = [];
  for (const [name, schema] of Object.entries(target)) {
    const existing = live[name];
    tables[name] =
      existing === undefined
        ? schema
        : mergeColumns(name, existing, schema, preservedColumns, problems);
  }
  for (const [name, schema] of Object.entries(live)) {
    if (!Object.hasOwn(tables, name)) {
      tables[name] = schema;
      preservedTables.push(name);
    }
  }
  return { ok: problems.length === 0, tables, preservedTables, preservedColumns, problems };
}
