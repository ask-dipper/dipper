// Per-user preferences and shared operational records for custom apps (concept/custom-apps.md).
// Stored in a dedicated Postgres schema (state-sql.ts) or in memory when no database is configured.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** What published apps store, and what draft previews do, which a publish or a discard clears. */
export type CustomStateScope = "live" | "draft";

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

interface RecordQuery extends TableScope {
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

/** Persistence contract for custom app per-user preferences and shared typed tables. */
export interface CustomAppStateStore {
  readonly getPreference: (key: PrefKey) => Promise<unknown>;
  readonly setPreference: (key: PrefKey, value: unknown, at: string) => Promise<void>;
  readonly deletePreference: (key: PrefKey) => Promise<void>;
  /**
   * Deletes the preferences of someone who left, whatever case their email was in, and keeps those
   * of drafts, which hold a notebook's results, under another name.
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
  /** Deletes the records and preferences saved in the draft's previews. */
  readonly clearDraftScope: (appId: string) => Promise<void>;
  /** Deletes everything the app stored. */
  readonly clearApp: (appId: string) => Promise<void>;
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

/** In-memory custom app state store for local runs without Postgres and for unit tests. */
export function memoryCustomState(
  prefs = new Map<string, unknown>(),
  tables = new Map<string, TableBucket>(),
): CustomAppStateStore {
  const matching = ({ filter, ...where }: Omit<RecordQuery, "limit" | "offset">) =>
    [...(tables.get(tableId(where))?.values() ?? [])].filter((record) =>
      matchesFilter(record.data, filter),
    );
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
    retirePerson: async (person, former) => {
      retirePrefs(prefs, person, former);
      return Promise.resolve();
    },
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
    updateRecord: async (input) => Promise.resolve(updateInMemory(tables, input)),
    deleteRecord: async (ref) => Promise.resolve(tables.get(tableId(ref))?.delete(ref.id) ?? false),
    clearDraftScope: async (appId) => {
      const prefix = `${appId}\0draft\0`;
      deleteByPrefix(prefs, prefix);
      deleteByPrefix(tables, prefix);
      return Promise.resolve();
    },
    clearApp: async (appId) => {
      deleteByPrefix(prefs, `${appId}\0`);
      deleteByPrefix(tables, `${appId}\0`);
      return Promise.resolve();
    },
  };
}

/**
 * A throwaway copy of what `saved` holds, for a test run. Each table and preference is copied when
 * it is first used, and nothing done to the copy reaches `saved`.
 */
export function copiedCustomState(saved: CustomAppStateStore): CustomAppStateStore {
  const prefs = new Map<string, unknown>();
  const tables = new Map<string, TableBucket>();
  const copies = new Map<string, Promise<void>>();
  const once = async (id: string, copy: () => Promise<void>): Promise<void> => {
    const copying = copies.get(id) ?? copy();
    copies.set(id, copying);
    return copying;
  };
  const copyPref = async (key: PrefKey) =>
    once(prefId(key), async () => {
      prefs.set(prefId(key), await saved.getPreference(key));
    });
  const copyTable = async ({ appId, scope, table }: TableScope) =>
    once(tableId({ appId, scope, table }), async () => {
      const where = { appId, scope, table };
      const limit = await saved.countFound(where);
      const records = await saved.findRecords({ ...where, limit });
      tables.set(tableId(where), new Map(records.map((record) => [record.id, record])));
    });
  const memory = memoryCustomState(prefs, tables);
  const onPref =
    <Rest extends unknown[], T>(run: (key: PrefKey, ...rest: Rest) => Promise<T>) =>
    async (key: PrefKey, ...rest: Rest): Promise<T> => {
      await copyPref(key);
      return run(key, ...rest);
    };
  const onTable =
    <Input extends TableScope, T>(run: (input: Input) => Promise<T>) =>
    async (input: Input): Promise<T> => {
      await copyTable(input);
      return run(input);
    };
  return {
    ...memory,
    getPreference: onPref(memory.getPreference),
    setPreference: onPref(memory.setPreference),
    deletePreference: onPref(memory.deletePreference),
    findRecords: onTable(memory.findRecords),
    countFound: onTable(memory.countFound),
    getRecord: onTable(memory.getRecord),
    insertRecord: onTable(memory.insertRecord),
    updateRecord: onTable(memory.updateRecord),
    deleteRecord: onTable(memory.deleteRecord),
    insertRecords: async (inputs) => {
      await Promise.all(inputs.map(copyTable));
      return memory.insertRecords(inputs);
    },
  };
}
