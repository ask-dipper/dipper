// Governed validation, access enforcement, and draft isolation for custom app preferences
// and shared operational tables (concept/custom-apps.md).
import { randomUUID } from "node:crypto";
import type { App, CustomTableSchema } from "@dipper/contracts";
import { hasRole, type Person } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomAppStateStore, CustomRecord, CustomStateScope } from "./state-store.ts";

const MAX_PREF_BYTES = 32_000;
const MAX_RECORD_BYTES = 64_000;
const MAX_TEXT_LENGTH = 10_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type Column = CustomTableSchema["columns"][number];

function requireStore(context: Context): CustomAppStateStore {
  if (context.customState === undefined) {
    throw new CommandError("not_set_up", "Custom app storage isn't configured in this process.");
  }
  return context.customState;
}

function scopeOf(draft: boolean | undefined): CustomStateScope {
  return draft === true ? "draft" : "live";
}

function byteLength(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

async function loadPackage(context: Context, appId: string, draft: boolean | undefined) {
  const pkg = await readCustomPackage(context, appId, draft === true, []);
  if (pkg.app.custom === undefined) {
    throw new CommandError("invalid_input", `${pkg.app.title} is not a custom app.`);
  }
  return pkg;
}

function requirePreferencesEnabled(app: App): void {
  if (app.custom?.capabilities.preferences !== true) {
    throw new CommandError(
      "forbidden",
      `Personal preferences aren't declared in ${app.title}'s capabilities.`,
    );
  }
}

function requireDeclaredTable(
  pkg: Awaited<ReturnType<typeof loadPackage>>,
  tableName: string,
): CustomTableSchema {
  const declared = pkg.app.custom?.capabilities.tables ?? [];
  if (!declared.includes(tableName)) {
    throw new CommandError(
      "forbidden",
      `Table ${tableName} isn't declared in ${pkg.app.title}'s capabilities.`,
    );
  }
  const schema = pkg.tables.find((table) => table.name === tableName);
  if (schema === undefined) {
    throw new CommandError(
      "not_found",
      `Table schema tables/${tableName}.yaml wasn't found in ${pkg.app.title}.`,
    );
  }
  return schema;
}

function assertWriteAccess(app: App, schema: CustomTableSchema, person: Person): void {
  const policy = schema.write ?? "editors";
  if (policy === "viewers") {
    return;
  }
  if (policy === "owner") {
    if (person.admin || app.owner === person.email) {
      return;
    }
    throw new CommandError(
      "forbidden",
      `Only ${app.title}'s owner or an admin can write to ${schema.name}.`,
    );
  }
  if (!hasRole(person, "editor")) {
    throw new CommandError("forbidden", `Only editors can write to ${schema.name}.`);
  }
}

const TYPE_CHECKS: Readonly<Record<Column["type"], (value: unknown) => boolean>> = {
  text: (value) => typeof value === "string" && value.length <= MAX_TEXT_LENGTH,
  number: (value) => typeof value === "number" && Number.isFinite(value),
  integer: (value) => typeof value === "number" && Number.isSafeInteger(value),
  boolean: (value) => typeof value === "boolean",
  date: (value) =>
    typeof value === "string" && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value)),
  timestamp: (value) => typeof value === "string" && !Number.isNaN(Date.parse(value)),
  json: (value) => value !== undefined,
};

function isValidColumnType(type: Column["type"], value: unknown): boolean {
  return TYPE_CHECKS[type](value);
}

function validateColumnValue(column: Column, value: unknown): void {
  if (value === null) {
    if (column.required === true) {
      throw new CommandError("invalid_input", `Column ${column.name} is required.`);
    }
    return;
  }
  if (!isValidColumnType(column.type, value)) {
    throw new CommandError(
      "invalid_input",
      `Column ${column.name} must be a valid ${column.type}.`,
    );
  }
  if (column.enum !== undefined && (typeof value !== "string" || !column.enum.includes(value))) {
    throw new CommandError(
      "invalid_input",
      `Column ${column.name} must be one of: ${column.enum.join(", ")}.`,
    );
  }
}

function columnMap(schema: CustomTableSchema): Map<string, Column> {
  return new Map(schema.columns.map((column) => [column.name, column]));
}

function assertKnownColumns(
  columns: ReadonlyMap<string, Column>,
  record: Readonly<Record<string, unknown>>,
  tableName: string,
): void {
  for (const key of Object.keys(record)) {
    if (!columns.has(key)) {
      throw new CommandError("invalid_input", `Unknown column ${key} on table ${tableName}.`);
    }
  }
}

function normalizeInsert(
  schema: CustomTableSchema,
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const columns = columnMap(schema);
  assertKnownColumns(columns, record, schema.name);
  const out: Record<string, unknown> = {};
  for (const column of schema.columns) {
    const provided = Object.hasOwn(record, column.name) ? record[column.name] : undefined;
    const value = provided === undefined ? column.default : provided;
    if (value === undefined) {
      if (column.required === true) {
        throw new CommandError("invalid_input", `Column ${column.name} is required.`);
      }
      continue;
    }
    validateColumnValue(column, value);
    out[column.name] = value;
  }
  if (byteLength(out) > MAX_RECORD_BYTES) {
    throw new CommandError("invalid_input", "Record exceeds the 64 KB limit.");
  }
  return out;
}

function normalizePatch(
  schema: CustomTableSchema,
  existing: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const columns = columnMap(schema);
  assertKnownColumns(columns, patch, schema.name);
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    const column = columns.get(key);
    if (column === undefined) {
      continue;
    }
    validateColumnValue(column, value);
    merged[key] = value;
  }
  if (byteLength(merged) > MAX_RECORD_BYTES) {
    throw new CommandError("invalid_input", "Record exceeds the 64 KB limit.");
  }
  return merged;
}

function entityKeyOf(
  schema: CustomTableSchema,
  data: Readonly<Record<string, unknown>>,
): string | null {
  if (schema.keyedBy === undefined) {
    return null;
  }
  const value = data[schema.keyedBy];
  if (typeof value === "string" && value !== "") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/** Reads one per-user preference for the signed-in person (or null when unset). */
export async function getCustomPreference(
  context: Context,
  input: { readonly app: string; readonly key: string; readonly draft?: boolean | undefined },
): Promise<{ readonly key: string; readonly value: unknown }> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  requirePreferencesEnabled(pkg.app);
  const value = await store.getPreference({
    appId: pkg.app.id,
    scope: scopeOf(input.draft),
    person: context.person.email,
    key: input.key,
  });
  return { key: input.key, value };
}

/** Saves (or clears when value is null) one per-user preference for the signed-in person. */
export async function setCustomPreference(
  context: Context,
  input: {
    readonly app: string;
    readonly key: string;
    readonly value: unknown;
    readonly draft?: boolean | undefined;
  },
): Promise<{ readonly key: string; readonly value: unknown }> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  requirePreferencesEnabled(pkg.app);
  if (byteLength(input.value) > MAX_PREF_BYTES) {
    throw new CommandError("invalid_input", "Preference value exceeds the 32 KB limit.");
  }
  const key = {
    appId: pkg.app.id,
    scope: scopeOf(input.draft),
    person: context.person.email,
    key: input.key,
  };
  if (input.value === null) {
    await store.deletePreference(key);
    return { key: input.key, value: null };
  }
  await store.setPreference(key, input.value, context.now().toISOString());
  return { key: input.key, value: input.value };
}

/** Queries records from a declared custom app operational table with the viewer's app access. */
export async function findCustomRecords(
  context: Context,
  input: {
    readonly app: string;
    readonly table: string;
    readonly filter?: Readonly<Record<string, unknown>> | undefined;
    readonly limit?: number | undefined;
    readonly draft?: boolean | undefined;
  },
): Promise<{
  readonly app: string;
  readonly table: string;
  readonly scope: CustomStateScope;
  readonly records: CustomRecord[];
}> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  const schema = requireDeclaredTable(pkg, input.table);
  if (input.filter !== undefined) {
    assertKnownColumns(columnMap(schema), input.filter, schema.name);
  }
  const scope = scopeOf(input.draft);
  const records = await store.findRecords({
    appId: pkg.app.id,
    scope,
    table: schema.name,
    filter: input.filter,
    limit: input.limit ?? 100,
  });
  return { app: pkg.app.id, table: schema.name, scope, records };
}

/** Inserts one schema-checked record into a declared custom app operational table. */
export async function insertCustomRecord(
  context: Context,
  input: {
    readonly app: string;
    readonly table: string;
    readonly record: Readonly<Record<string, unknown>>;
    readonly draft?: boolean | undefined;
  },
): Promise<CustomRecord> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  const schema = requireDeclaredTable(pkg, input.table);
  assertWriteAccess(pkg.app, schema, context.person);
  const data = normalizeInsert(schema, input.record);
  return store.insertRecord({
    appId: pkg.app.id,
    scope: scopeOf(input.draft),
    table: schema.name,
    id: randomUUID(),
    entityKey: entityKeyOf(schema, data),
    data,
    person: context.person.email,
    at: context.now().toISOString(),
  });
}

/** Updates one schema-checked record, honoring optional optimistic concurrency version. */
export async function updateCustomRecord(
  context: Context,
  input: {
    readonly app: string;
    readonly table: string;
    readonly id: string;
    readonly patch: Readonly<Record<string, unknown>>;
    readonly version?: number | undefined;
    readonly draft?: boolean | undefined;
  },
): Promise<CustomRecord> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  const schema = requireDeclaredTable(pkg, input.table);
  assertWriteAccess(pkg.app, schema, context.person);
  const scope = scopeOf(input.draft);
  const existing = await store.getRecord({
    appId: pkg.app.id,
    scope,
    table: schema.name,
    id: input.id,
  });
  if (existing === undefined) {
    throw new CommandError("not_found", `Record ${input.id} wasn't found in ${schema.name}.`);
  }
  const data = normalizePatch(schema, existing.data, input.patch);
  const updated = await store.updateRecord({
    appId: pkg.app.id,
    scope,
    table: schema.name,
    id: input.id,
    entityKey: entityKeyOf(schema, data),
    data,
    person: context.person.email,
    at: context.now().toISOString(),
    expectedVersion: input.version,
  });
  if (updated.status === "conflict") {
    throw new CommandError(
      "conflict",
      `Record ${input.id} in ${schema.name} changed since version ${String(input.version)}. Reload and try again.`,
    );
  }
  if (updated.status === "not_found") {
    throw new CommandError("not_found", `Record ${input.id} wasn't found in ${schema.name}.`);
  }
  return updated.record;
}

/** Deletes one record from a declared custom app operational table. */
export async function deleteCustomRecord(
  context: Context,
  input: {
    readonly app: string;
    readonly table: string;
    readonly id: string;
    readonly draft?: boolean | undefined;
  },
): Promise<{ readonly deleted: true; readonly id: string }> {
  const store = requireStore(context);
  const pkg = await loadPackage(context, input.app, input.draft);
  const schema = requireDeclaredTable(pkg, input.table);
  assertWriteAccess(pkg.app, schema, context.person);
  const removed = await store.deleteRecord({
    appId: pkg.app.id,
    scope: scopeOf(input.draft),
    table: schema.name,
    id: input.id,
  });
  if (!removed) {
    throw new CommandError("not_found", `Record ${input.id} wasn't found in ${schema.name}.`);
  }
  return { deleted: true, id: input.id };
}
