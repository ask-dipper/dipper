// Governed validation, access enforcement, and draft isolation for custom app preferences
// and shared operational tables (concept/custom-apps.md).
import { randomUUID } from "node:crypto";
import type { App, CustomTableSchema } from "@dipper/contracts";
import { Value } from "typebox/value";
import { hasRole, type Person } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { Day } from "../../dates/calendar.ts";
import { CommandError, required } from "../../errors.ts";
import { readPackage, type AppPackage } from "../package.ts";
import { canEdit, isOwner } from "../permissions.ts";
import type {
  CustomAppStateStore,
  CustomRecord,
  CustomStateScope,
  UpdateRecordResult,
} from "./state-store.ts";

const MAX_PREF_BYTES = 32_000;
const MAX_RECORD_BYTES = 64_000;
const MAX_TEXT_LENGTH = 10_000;
/** Records a page holds unless the caller asks for more or fewer. */
const FOUND = 100;

type Column = CustomTableSchema["columns"][number];

function requireStore(context: Context): CustomAppStateStore {
  return required(context.customState, "Custom app storage isn't configured in this process.");
}

function scopeOf(draft: boolean | undefined): CustomStateScope {
  return draft === true ? "draft" : "live";
}

/** As JSON writes them, a null character and half of a pair, such as an emoji cut in two. */
const UNSAVABLE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/u;

/** Refuses what is too large to save, or holds a character that Postgres can't. */
function mustBeSavable(value: unknown, what: string, most: number): void {
  const text = value === undefined ? "" : JSON.stringify(value);
  if (Buffer.byteLength(text, "utf8") > most) {
    throw new CommandError("invalid_input", `${what} exceeds the ${String(most / 1000)} KB limit.`);
  }
  if (UNSAVABLE.test(text)) {
    throw new CommandError(
      "invalid_input",
      `${what} has a character that can't be saved, such as half of an emoji that was cut in two.`,
    );
  }
}

function requirePreferencesEnabled({ app, capabilities }: AppPackage): void {
  if (capabilities.preferences !== true) {
    throw new CommandError(
      "forbidden",
      `Personal preferences aren't declared in ${app.title}'s capabilities.`,
    );
  }
}

function requireDeclaredTable(pkg: AppPackage, tableName: string): CustomTableSchema {
  const declared = pkg.capabilities.tables ?? [];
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
    if (person.admin || isOwner(app, person)) {
      return;
    }
    throw new CommandError(
      "forbidden",
      `Only ${app.title}'s owner or an admin can write to ${schema.name}.`,
    );
  }
  if (!hasRole(person, "editor") && !canEdit(app, person)) {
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

function savableRecord(data: Record<string, unknown>): Record<string, unknown> {
  mustBeSavable(data, "Record", MAX_RECORD_BYTES);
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
  return savableRecord(out);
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
  return savableRecord(merged);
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
  const pkg = await readPackage(context, input.app, input.draft);
  requirePreferencesEnabled(pkg);
  const { key } = input;
  const where = {
    appId: pkg.app.id,
    scope: scopeOf(input.draft),
    person: context.person.email,
    key,
  };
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
  mustBeSavable(value, "Preference value", MAX_PREF_BYTES);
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

/** Opens a table the app declares. To write, the person must also pass the table's write policy. */
async function openTable(context: Context, input: TableInput, use: "read" | "write") {
  const store = requireStore(context);
  const pkg = await readPackage(context, input.app, input.draft);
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

interface FindInput extends TableInput {
  readonly filter?: Readonly<Record<string, unknown>> | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

/** The records of one page, and how many match on every page. */
interface FoundRecords {
  readonly app: string;
  readonly table: string;
  readonly scope: CustomStateScope;
  readonly records: CustomRecord[];
  readonly total: number;
}

/** Queries records from a declared custom app operational table with the viewer's app access. */
export async function findCustomRecords(context: Context, input: FindInput): Promise<FoundRecords> {
  const { filter, limit = FOUND, offset } = input;
  const { store, schema, where } = await openTable(context, input, "read");
  if (filter !== undefined) {
    assertKnownColumns(columnMap(schema), filter, schema.name);
    mustBeSavable(filter, "Filter", MAX_RECORD_BYTES);
  }
  const query = { ...where, filter };
  const [records, total] = await Promise.all([
    store.findRecords({ ...query, limit, offset }),
    store.countFound(query),
  ]);
  return { app: where.appId, table: where.table, scope: where.scope, records, total };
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
