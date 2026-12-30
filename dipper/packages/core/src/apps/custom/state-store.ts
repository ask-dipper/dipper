// Per-user preferences and shared operational records for custom apps (concept/custom-apps.md).
// Stored in a dedicated Postgres schema (state-sql.ts) or in memory when no database is configured.
import type { TableCount } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/**
 * Live storage for published apps, isolated scratch storage for unpublished drafts, and the draft
 * records a publish left out or a discard dropped, which stay for a while so a person can restore
 * them.
 */
export type CustomStateScope = "live" | "draft" | "kept";

/** One stored operational record with audit metadata and optimistic concurrency version. */
export const CustomRecord = Type.Object({
  id: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  data: Type.Record(Type.String(), Type.Unknown()),
  createdBy: Type.String(),
  createdAt: Type.String(),
  updatedBy: Type.String(),
  updatedAt: Type.String(),
});
export type CustomRecord = Static<typeof CustomRecord>;

interface PrefKey {
  readonly appId: string;
  readonly scope: CustomStateScope;
  readonly person: string;
  readonly key: string;
}

interface TableScope {
  readonly appId: string;
  readonly scope: CustomStateScope;
  readonly table: string;
}

interface RecordRef extends TableScope {
  readonly id: string;
}

/**
 * Which kept records a person may use. Those of a published app are for everyone who may use its
 * drafts. Those of an app that was never published are for the owner it had, and admins.
 */
export interface KeptAccess {
  readonly person: string;
  readonly admin: boolean;
  /** Whether the app is published and the person can open it. */
  readonly published: boolean;
}

interface RecordQuery extends TableScope {
  /** Needed for kept records, and only read for them. */
  readonly access?: KeptAccess | undefined;
  readonly filter?: Readonly<Record<string, unknown>> | undefined;
  readonly limit: number;
  /** How many of the newest records to pass over, for the page after them. */
  readonly offset?: number | undefined;
}

export interface InsertRecordInput extends TableScope {
  readonly id: string;
  readonly entityKey: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly person: string;
  readonly at: string;
}

export interface UpdateRecordInput extends RecordRef {
  readonly entityKey: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly person: string;
  readonly at: string;
  readonly expectedVersion?: number | undefined;
}

export type UpdateRecordResult =
  | { readonly status: "ok"; readonly record: CustomRecord }
  | { readonly status: "not_found" }
  | { readonly status: "conflict" };

interface SettleDraftInput {
  readonly appId: string;
  /** The tables whose draft records go live. Every other draft record is kept aside. */
  readonly copy: readonly string[];
  readonly at: string;
  /** The owner of an app that was never published, whose records only they and admins may use. */
  readonly keptFor?: string | undefined;
}

/** Where a publish put the draft's records, counting only tables that had some. */
interface SettledRecords {
  readonly copied: readonly TableCount[];
  readonly kept: readonly TableCount[];
}

interface RestoreKeptInput {
  readonly appId: string;
  readonly table: string;
  readonly to: "live" | "draft";
  readonly access: KeptAccess;
}

/** Persistence contract for custom app per-user preferences and shared typed tables. */
export interface CustomAppStateStore {
  readonly getPreference: (key: PrefKey) => Promise<unknown>;
  readonly setPreference: (key: PrefKey, value: unknown, at: string) => Promise<void>;
  readonly deletePreference: (key: PrefKey) => Promise<void>;
  /**
   * Deletes the preferences of someone who left, whatever case their email was in, and keeps those
   * of drafts, which hold a notebook's results, under another name. The records kept from drafts of
   * theirs that were never published go under it too, for admins alone.
   */
  readonly retirePerson: (person: string, former: string) => Promise<void>;
  readonly findRecords: (query: RecordQuery) => Promise<CustomRecord[]>;
  /** How many records the query matches in all, whatever its limit. */
  readonly countFound: (query: Omit<RecordQuery, "limit" | "offset">) => Promise<number>;
  readonly getRecord: (ref: RecordRef) => Promise<CustomRecord | undefined>;
  readonly insertRecord: (input: InsertRecordInput) => Promise<CustomRecord>;
  readonly updateRecord: (input: UpdateRecordInput) => Promise<UpdateRecordResult>;
  readonly deleteRecord: (ref: RecordRef) => Promise<boolean>;
  /** Inserts all of the records or none. */
  readonly insertRecords: (inputs: readonly InsertRecordInput[]) => Promise<CustomRecord[]>;
  /** The tables that hold records in the scope, by name. */
  readonly countRecords: (appId: string, scope: CustomStateScope) => Promise<TableCount[]>;
  /** The tables with kept records the person may use, by name. */
  readonly countKept: (appId: string, access: KeptAccess) => Promise<TableCount[]>;
  /**
   * Ends a published or discarded draft's storage in one step: moves its records and clears its preferences.
   * Running it again after it worked moves nothing.
   */
  readonly settleDraft: (input: SettleDraftInput) => Promise<SettledRecords>;
  /** Moves the table's kept records the person may use to the live app or its draft, and says how many. */
  readonly restoreKept: (input: RestoreKeptInput) => Promise<number>;
  /** Deletes the records kept before this instant, and says how many. */
  readonly forgetKept: (before: string) => Promise<number>;
  readonly clearDraftScope: (appId: string) => Promise<void>;
  /**
   * Deletes what the app stored. Records kept for someone other than its owner are from their own
   * app of the same ID, so those stay.
   */
  readonly clearApp: (appId: string, owner?: string) => Promise<void>;
}

function prefId({ appId, scope, person, key }: PrefKey): string {
  return `${appId}\0${scope}\0${person}\0${key}`;
}

function tableId({ appId, scope, table }: TableScope): string {
  return `${appId}\0${scope}\0${table}`;
}

function cloneRecord(record: CustomRecord): CustomRecord {
  return { ...record, data: structuredClone(record.data) };
}

function matchesFilter(
  data: Readonly<Record<string, unknown>>,
  filter?: Readonly<Record<string, unknown>>,
): boolean {
  if (filter === undefined) {
    return true;
  }
  return Object.entries(filter).every(
    ([key, expected]) => Object.hasOwn(data, key) && Value.Equal(data[key], expected),
  );
}

function compareNewest(a: CustomRecord, b: CustomRecord): number {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt > b.updatedAt ? -1 : 1;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id > b.id ? -1 : 1;
}

type TableBucket = Map<string, CustomRecord>;

function rowsFor(tables: Map<string, TableBucket>, scope: TableScope): TableBucket {
  const id = tableId(scope);
  const existing = tables.get(id);
  if (existing !== undefined) {
    return existing;
  }
  const created: TableBucket = new Map();
  tables.set(id, created);
  return created;
}

function updateInMemory(
  tables: Map<string, TableBucket>,
  input: UpdateRecordInput,
): UpdateRecordResult {
  const existing = tables.get(tableId(input))?.get(input.id);
  if (existing === undefined) {
    return { status: "not_found" };
  }
  if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
    return { status: "conflict" };
  }
  const next: CustomRecord = {
    ...existing,
    version: existing.version + 1,
    data: structuredClone(input.data),
    updatedBy: input.person,
    updatedAt: new Date(input.at).toISOString(),
  };
  rowsFor(tables, input).set(input.id, next);
  return { status: "ok", record: cloneRecord(next) };
}

/** Drops the person's live preferences, and moves those of drafts to the other name. */
function retirePrefs(prefs: Map<string, unknown>, person: string, former: string): void {
  for (const [id, value] of [...prefs]) {
    const [appId = "", scope, owner = "", ...key] = id.split("\0");
    if (owner.toLowerCase() !== person) {
      continue;
    }
    prefs.delete(id);
    if (scope === "draft") {
      const kept = `${owner}${former.slice(person.length)}`;
      prefs.set(prefId({ appId, scope, person: kept, key: key.join("\0") }), value);
    }
  }
}

function deleteByPrefix(map: Map<string, unknown>, prefix: string): void {
  for (const key of [...map.keys()]) {
    if (key.startsWith(prefix)) {
      map.delete(key);
    }
  }
}

/** Moves records of the table to another scope, and says how many. */
function moveRows(
  tables: Map<string, TableBucket>,
  from: TableScope,
  scope: CustomStateScope,
  moves: (id: string) => boolean = () => true,
): number {
  const source = rowsFor(tables, from);
  const rows = [...source].filter(([id]) => moves(id));
  const target = rowsFor(tables, { ...from, scope });
  for (const [id, record] of rows) {
    target.set(id, record);
    source.delete(id);
  }
  return rows.length;
}

function countsIn(
  tables: ReadonlyMap<string, TableBucket>,
  appId: string,
  scope: CustomStateScope,
): TableCount[] {
  const prefix = tableId({ appId, scope, table: "" });
  return [...tables]
    .filter(([key, rows]) => key.startsWith(prefix) && rows.size > 0)
    .map(([key, rows]) => ({ table: key.slice(prefix.length), count: rows.size }))
    .toSorted((a, b) => a.table.localeCompare(b.table));
}

function insertInMemory(tables: Map<string, TableBucket>, input: InsertRecordInput): CustomRecord {
  const stamp = new Date(input.at).toISOString();
  const record: CustomRecord = {
    id: input.id,
    version: 1,
    data: structuredClone(input.data),
    createdBy: input.person,
    createdAt: stamp,
    updatedBy: input.person,
    updatedAt: stamp,
  };
  rowsFor(tables, input).set(input.id, record);
  return cloneRecord(record);
}

/** When a kept record was set aside, where it is, and whom it is for when no app says. */
interface KeptRow {
  readonly bucket: string;
  readonly id: string;
  readonly at: string;
  readonly keptFor: string | undefined;
}

const samePerson = (a: string, b: string | undefined): boolean =>
  a.toLowerCase() === b?.toLowerCase();

/** Whether the person may use the kept record. Without access, as for other scopes, none is. */
const mayUse = (row: KeptRow | undefined, access: KeptAccess | undefined): boolean =>
  row !== undefined &&
  access !== undefined &&
  (access.admin ||
    (row.keptFor === undefined ? access.published : samePerson(row.keptFor, access.person)));

const keptKey = (scope: TableScope, id: string): string => `${tableId(scope)}\0${id}`;

/** What becomes of a draft's records once it is published. `keptAt` is keyed by table and id. */
function draftRecordsInMemory(
  prefs: Map<string, unknown>,
  tables: Map<string, TableBucket>,
  keptAt: Map<string, KeptRow>,
): Pick<
  CustomAppStateStore,
  "countRecords" | "countKept" | "settleDraft" | "restoreKept" | "forgetKept"
> {
  return {
    countRecords: async (appId, scope) => Promise.resolve(countsIn(tables, appId, scope)),
    countKept: async (appId, access) =>
      Promise.resolve(
        countsIn(tables, appId, "kept").flatMap(({ table }) => {
          const scope = { appId, scope: "kept", table } as const;
          const ids = [...rowsFor(tables, scope).keys()];
          const count = ids.filter((id) => mayUse(keptAt.get(keptKey(scope, id)), access)).length;
          return count === 0 ? [] : [{ table, count }];
        }),
      ),
    settleDraft: async ({ appId, copy, at, keptFor }) => {
      const counts = countsIn(tables, appId, "draft");
      const copied = counts.filter(({ table }) => copy.includes(table));
      const kept = counts.filter(({ table }) => !copy.includes(table));
      for (const { table } of copied) {
        moveRows(tables, { appId, scope: "draft", table }, "live");
      }
      for (const { table } of kept) {
        const from = { appId, scope: "draft", table } as const;
        const bucket = tableId({ ...from, scope: "kept" });
        for (const id of rowsFor(tables, from).keys()) {
          const row = { bucket, id, at: new Date(at).toISOString(), keptFor };
          keptAt.set(`${bucket}\0${id}`, row);
        }
        moveRows(tables, from, "kept");
      }
      deleteByPrefix(prefs, `${appId}\0draft\0`);
      return Promise.resolve({ copied, kept });
    },
    restoreKept: async ({ appId, table, to, access }) => {
      const from = { appId, scope: "kept", table } as const;
      const moves = (id: string): boolean => {
        const key = keptKey(from, id);
        return mayUse(keptAt.get(key), access) && keptAt.delete(key);
      };
      return Promise.resolve(moveRows(tables, from, to, moves));
    },
    forgetKept: async (before) => {
      const old = [...keptAt].filter(([, { at }]) => at < before);
      for (const [key, { bucket, id }] of old) {
        tables.get(bucket)?.delete(id);
        keptAt.delete(key);
      }
      return Promise.resolve(old.length);
    },
  };
}

const retireInMemory =
  (
    prefs: Map<string, unknown>,
    keptAt: Map<string, KeptRow>,
  ): CustomAppStateStore["retirePerson"] =>
  async (person, former) => {
    retirePrefs(prefs, person, former);
    for (const [key, row] of [...keptAt]) {
      if (samePerson(person, row.keptFor)) {
        keptAt.set(key, { ...row, keptFor: former });
      }
    }
    return Promise.resolve();
  };

/** In-memory custom app state store for local runs without Postgres and for unit tests. */
export function memoryCustomState(): CustomAppStateStore {
  const prefs = new Map<string, unknown>();
  const tables = new Map<string, TableBucket>();
  const keptAt = new Map<string, KeptRow>();
  const matching = ({ filter, access, ...where }: Omit<RecordQuery, "limit" | "offset">) =>
    [...(tables.get(tableId(where))?.values() ?? [])]
      .filter(({ id }) => where.scope !== "kept" || mayUse(keptAt.get(keptKey(where, id)), access))
      .filter((record) => matchesFilter(record.data, filter));
  return {
    getPreference: async (key) => {
      const value = prefs.get(prefId(key));
      return Promise.resolve(value === undefined ? null : structuredClone(value));
    },
    setPreference: async (key, value) => {
      prefs.set(prefId(key), structuredClone(value));
      return Promise.resolve();
    },
    deletePreference: async (key) => {
      prefs.delete(prefId(key));
      return Promise.resolve();
    },
    retirePerson: retireInMemory(prefs, keptAt),
    findRecords: async ({ limit, offset = 0, ...query }) =>
      Promise.resolve(
        matching(query)
          .toSorted(compareNewest)
          .slice(offset, offset + limit)
          .map(cloneRecord),
      ),
    countFound: async (query) => Promise.resolve(matching(query).length),
    getRecord: async (ref) => {
      const found = tables.get(tableId(ref))?.get(ref.id);
      return Promise.resolve(found === undefined ? undefined : cloneRecord(found));
    },
    insertRecord: async (input) => Promise.resolve(insertInMemory(tables, input)),
    insertRecords: async (inputs) =>
      Promise.resolve(inputs.map((input) => insertInMemory(tables, input))),
    ...draftRecordsInMemory(prefs, tables, keptAt),
    updateRecord: async (input) => Promise.resolve(updateInMemory(tables, input)),
    deleteRecord: async (ref) => Promise.resolve(tables.get(tableId(ref))?.delete(ref.id) ?? false),
    clearDraftScope: async (appId) => {
      const prefix = `${appId}\0draft\0`;
      deleteByPrefix(prefs, prefix);
      deleteByPrefix(tables, prefix);
      return Promise.resolve();
    },
    clearApp: async (appId, owner) => {
      deleteByPrefix(prefs, `${appId}\0`);
      deleteByPrefix(tables, `${appId}\0draft\0`);
      deleteByPrefix(tables, `${appId}\0live\0`);
      for (const [key, { bucket, id, keptFor }] of [...keptAt]) {
        if (key.startsWith(`${appId}\0`) && (keptFor === undefined || samePerson(keptFor, owner))) {
          tables.get(bucket)?.delete(id);
          keptAt.delete(key);
        }
      }
      return Promise.resolve();
    },
  };
}
