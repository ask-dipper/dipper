// Governed validation, access enforcement, and draft isolation for custom app preferences
// and shared operational tables (concept/custom-apps.md).
import { randomUUID } from "node:crypto";
import type { App, CustomTableSchema } from "@dipper/contracts";
import { Value } from "typebox/value";
import { hasRole, type Person } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { Day } from "../../dates/calendar.ts";
import { CommandError, required } from "../../errors.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomPackageView } from "./schema.ts";
import type {
  CustomAppStateStore,
  CustomRecord,
  CustomStateScope,
  UpdateRecordResult,
} from "./state-store.ts";

const MAX_PREF_BYTES = 32_000;
const MAX_RECORD_BYTES = 64_000;
const MAX_TEXT_LENGTH = 10_000;

type Column = CustomTableSchema["columns"][number];

function requireStore(context: Context): CustomAppStateStore {
  return required(context.customState, "Custom app storage isn't configured in this process.");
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

function requirePreferencesEnabled(app: App): void {
  if (app.custom?.capabilities.preferences !== true) {
    throw new CommandError(
      "forbidden",
      `Personal preferences aren't declared in ${app.title}'s capabilities.`,
    );
  }
}

function requireDeclaredTable(
  pkg: Pick<CustomPackageView, "app" | "tables">,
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
  date: (value) => Value.Check(Day, value),
  timestamp: (value) => typeof value === "string" && !Number.isNaN(Date.parse(value)),
  json: (value) => value !== undefined,
};

function validateColumnValue(column: Column, value: unknown): void {
  if (value === null) {
    if (column.required === true) {
      throw new CommandError("invalid_input", `Column ${column.name} is required.`);
    }
    return;
  }
  if (!TYPE_CHECKS[column.type](value)) {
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

function withinRecordLimit(data: Record<string, unknown>): Record<string, unknown> {
  if (byteLength(data) > MAX_RECORD_BYTES) {
    throw new CommandError("invalid_input", "Record exceeds the 64 KB limit.");
  }
  return data;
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
  return withinRecordLimit(out);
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
  return withinRecordLimit(merged);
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

interface PreferenceInput {
  readonly app: string;
  readonly key: string;
  readonly draft?: boolean | undefined;
}

/** The store and the signed-in person's key for one preference, once the app declares them. */
async function openPreference(context: Context, input: PreferenceInput) {
  const store = requireStore(context);
  const { app } = await readCustomPackage(context, input.app, input.draft, []);
  requirePreferencesEnabled(app);
  const { key } = input;
  const where = { appId: app.id, scope: scopeOf(input.draft), person: context.person.email, key };
  return { store, where };
}

/** Reads one per-user preference for the signed-in person (or null when unset). */
export async function getCustomPreference(
  context: Context,
  input: PreferenceInput,
): Promise<{ readonly key: string; readonly value: unknown }> {
  const { store, where } = await openPreference(context, input);
  return { key: input.key, value: await store.getPreference(where) };
}

/** Saves (or clears when value is null) one per-user preference for the signed-in person. */
export async function setCustomPreference(
  context: Context,
  input: PreferenceInput & { readonly value: unknown },
): Promise<{ readonly key: string; readonly value: unknown }> {
  const { store, where } = await openPreference(context, input);
  const { key, value } = input;
  if (byteLength(value) > MAX_PREF_BYTES) {
    throw new CommandError("invalid_input", "Preference value exceeds the 32 KB limit.");
  }
  if (value === null) {
    await store.deletePreference(where);
  } else {
    await store.setPreference(where, value, context.now().toISOString());
  }
  return { key, value };
}

interface TableInput {
  readonly app: string;
  readonly table: string;
  readonly draft?: boolean | undefined;
}

/** Kept records came from a draft, so only the people who could read the draft read them. */
function assertKeptAccess(person: Person): void {
  if (!hasRole(person, "editor")) {
    throw new CommandError("forbidden", "Only editors can use the records kept from a draft.");
  }
}

/** Opens a table the app declares. To write, the person must also pass the table's write policy. */
async function openTable(context: Context, input: TableInput, use: "read" | "write") {
  const store = requireStore(context);
  const pkg = await readCustomPackage(context, input.app, input.draft, []);
  const schema = requireDeclaredTable(pkg, input.table);
  if (use === "write") {
    assertWriteAccess(pkg.app, schema, context.person);
  }
  const where = { appId: pkg.app.id, scope: scopeOf(input.draft), table: schema.name };
  return { store, schema, where };
}

function recordNotFound(id: string, table: string): CommandError {
  return new CommandError("not_found", `Record ${id} wasn't found in ${table}.`);
}

/** Queries records from a declared custom app operational table with the viewer's app access. */
export async function findCustomRecords(
  context: Context,
  input: TableInput & {
    readonly filter?: Readonly<Record<string, unknown>> | undefined;
    readonly limit?: number | undefined;
    readonly kept?: boolean | undefined;
  },
): Promise<{
  readonly app: string;
  readonly table: string;
  readonly scope: CustomStateScope;
  readonly records: CustomRecord[];
}> {
  const { filter, limit = 100, kept = false } = input;
  if (kept) {
    if (input.draft === true) {
      throw new CommandError("invalid_input", "Pass draft or kept, not both.");
    }
    assertKeptAccess(context.person);
  }
  const { store, schema, where: opened } = await openTable(context, input, "read");
  const where = kept ? { ...opened, scope: "kept" as const } : opened;
  if (filter !== undefined) {
    assertKnownColumns(columnMap(schema), filter, schema.name);
  }
  const records = await store.findRecords({ ...where, filter, limit });
  return { app: where.appId, table: where.table, scope: where.scope, records };
}

/** Inserts one schema-checked record into a declared custom app operational table. */
export async function insertCustomRecord(
  context: Context,
  input: TableInput & { readonly record: Readonly<Record<string, unknown>> },
): Promise<CustomRecord> {
  const { store, schema, where } = await openTable(context, input, "write");
  const data = normalizeInsert(schema, input.record);
  return store.insertRecord({
    ...where,
    id: randomUUID(),
    entityKey: entityKeyOf(schema, data),
    data,
    person: context.person.email,
    at: context.now().toISOString(),
  });
}

/** Inserts several schema-checked records, or none when one doesn't check. */
export async function insertCustomRecords(
  context: Context,
  input: TableInput & { readonly records: readonly Readonly<Record<string, unknown>>[] },
): Promise<CustomRecord[]> {
  const { store, schema, where } = await openTable(context, input, "write");
  const at = context.now().toISOString();
  const rows = input.records.map((record, index) => {
    try {
      const data = normalizeInsert(schema, record);
      const entityKey = entityKeyOf(schema, data);
      return { ...where, id: randomUUID(), entityKey, data, person: context.person.email, at };
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      throw new CommandError(error.code, `Record ${String(index + 1)}: ${error.message}`);
    }
  });
  return store.insertRecords(rows);
}

/** Moves the records a publish left out of a table into the live app. */
export async function restoreKeptRecords(
  context: Context,
  input: Pick<TableInput, "app" | "table">,
): Promise<number> {
  assertKeptAccess(context.person);
  const { store, schema, where } = await openTable(context, input, "write");
  const restored = await store.restoreKept(where.appId, where.table);
  if (restored === 0) {
    throw new CommandError("not_found", `No draft records are kept for ${schema.name}.`);
  }
  return restored;
}

interface RecordUpdate extends TableInput {
  readonly id: string;
  readonly patch: Readonly<Record<string, unknown>>;
  readonly version?: number | undefined;
}

/**
 * How many times an update that names no version is tried. Each conflict means someone else's change
 * was saved, so only a record many people change at once comes near it.
 */
const MOST_UPDATE_TRIES = 20;

/** Merges the patch into the record as it is now, and saves it if nobody saved it meanwhile. */
async function mergeOnce(
  context: Context,
  { store, schema, where }: Awaited<ReturnType<typeof openTable>>,
  { id, patch, version }: RecordUpdate,
): Promise<UpdateRecordResult> {
  const existing = await store.getRecord({ ...where, id });
  if (existing === undefined) {
    return { status: "not_found" };
  }
  const data = normalizePatch(schema, existing.data, patch);
  return store.updateRecord({
    ...where,
    id,
    entityKey: entityKeyOf(schema, data),
    data,
    person: context.person.email,
    at: context.now().toISOString(),
    expectedVersion: version ?? existing.version,
  });
}

/**
 * Updates one schema-checked record. With a version, a record that changed since is a conflict.
 * Without one, the patch is merged again into what someone else just saved, so neither change is
 * lost.
 */
export async function updateCustomRecord(
  context: Context,
  input: RecordUpdate,
): Promise<CustomRecord> {
  const opened = await openTable(context, input, "write");
  const { id, version } = input;
  const table = opened.schema.name;
  for (let left = version === undefined ? MOST_UPDATE_TRIES : 1; left > 0; left -= 1) {
    const updated = await mergeOnce(context, opened, input);
    if (updated.status === "ok") {
      return updated.record;
    }
    if (updated.status === "not_found") {
      throw recordNotFound(id, table);
    }
  }
  throw new CommandError(
    "conflict",
    version === undefined
      ? `Other people kept changing record ${id} in ${table}, so this change wasn't saved. Try again.`
      : `Record ${id} in ${table} changed since version ${String(version)}. Reload and try again.`,
  );
}

/** Deletes one record from a declared custom app operational table. */
export async function deleteCustomRecord(
  context: Context,
  input: TableInput & { readonly id: string },
): Promise<{ readonly deleted: true; readonly id: string }> {
  const { store, schema, where } = await openTable(context, input, "write");
  if (!(await store.deleteRecord({ ...where, id: input.id }))) {
    throw recordNotFound(input.id, schema.name);
  }
  return { deleted: true, id: input.id };
}
