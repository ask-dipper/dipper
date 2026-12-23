// Shared store CRUD helpers for scheduled items (alerts and routines) in memory and Postgres.
import Type, { type Static, type TSchema } from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";

/** Normalizes any ISO instant to the canonical UTC ISO-8601 form. */
export function isoInstant(at: string): string {
  return new Date(at).toISOString();
}

export interface MemoryItemSpec<Stored, Hydrated> {
  readonly normalize: (item: Stored) => Stored;
  readonly hydrate: (item: Stored) => Hydrated;
  readonly onRemove?: (id: string) => void;
}

export interface MemoryItemCrud<Stored, Hydrated, StateChange> {
  readonly create: (item: Stored) => Promise<void>;
  readonly get: (id: string) => Promise<Hydrated | undefined>;
  readonly listMatching: (match: (item: Stored) => boolean) => Promise<Hydrated[]>;
  readonly update: (item: Stored) => Promise<void>;
  readonly setState: (id: string, change: StateChange, prev: string) => Promise<boolean>;
  readonly remove: (id: string) => Promise<void>;
}

/** Shared create/get/list/update/setState/remove over an in-memory map. */
export function memoryItemStore<
  Stored extends { readonly id: string; readonly createdAt: string; readonly updatedAt: string },
  Hydrated,
  StateChange extends { readonly updatedAt: string },
>(
  items: Map<string, Stored>,
  spec: MemoryItemSpec<Stored, Hydrated>,
): MemoryItemCrud<Stored, Hydrated, StateChange> {
  return {
    create: async (item) => {
      items.set(item.id, spec.normalize(item));
      return Promise.resolve();
    },
    get: async (id) => {
      const found = items.get(id);
      return Promise.resolve(found === undefined ? undefined : spec.hydrate(found));
    },
    listMatching: async (match) =>
      Promise.resolve(
        [...items.values()]
          .filter(match)
          .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map(spec.hydrate),
      ),
    update: async (item) => {
      if (items.has(item.id)) {
        items.set(item.id, spec.normalize(item));
      }
      return Promise.resolve();
    },
    setState: async (id, change, prev) => {
      const existing = items.get(id);
      const unchanged = existing?.updatedAt === isoInstant(prev);
      if (existing !== undefined && unchanged) {
        items.set(id, spec.normalize({ ...existing, ...change }));
      }
      return Promise.resolve(unchanged);
    },
    remove: async (id) => {
      items.delete(id);
      spec.onRemove?.(id);
      return Promise.resolve();
    },
  };
}

interface SqlItemQueries {
  readonly create: string;
  readonly get: string;
  readonly update: string;
  readonly setState: string;
  readonly remove: string;
  readonly forgetRuns: string;
}

export interface SqlItemSpec<Stored, S extends TSchema> {
  readonly schema: S;
  readonly paramsOf: (item: Stored) => readonly unknown[];
  readonly queries: SqlItemQueries;
}

interface SqlStateChange {
  readonly state: string;
  readonly pausedReason: string | null;
  readonly updatedAt: string;
}

export interface SqlItemCrud<Stored, Hydrated> {
  readonly create: (item: Stored) => Promise<void>;
  readonly get: (id: string) => Promise<Hydrated | undefined>;
  readonly update: (item: Stored) => Promise<void>;
  readonly setState: (id: string, change: SqlStateChange, prev: string) => Promise<boolean>;
  readonly remove: (id: string) => Promise<void>;
  readonly forgetRuns: (before: string) => Promise<number>;
}

/** What a forgetRuns query answers: how many runs it deleted. */
const Forgotten = Type.Object({ runs: Type.Integer() });

/** Shared create/get/update/setState/remove/forgetRuns against Postgres. */
export function sqlItemStore<Stored, S extends TSchema>(
  sql: Sql,
  spec: SqlItemSpec<Stored, S>,
): SqlItemCrud<Stored, Static<S>> {
  const { queries } = spec;
  return {
    create: async (item) => {
      await sql.query(queries.create, spec.paramsOf(item));
    },
    get: async (id) => rowsOf(spec.schema, (await sql.query(queries.get, [id])).rows)[0],
    update: async (item) => {
      await sql.query(queries.update, spec.paramsOf(item));
    },
    setState: async (id, { state, pausedReason, updatedAt }, prev) => {
      const { rows } = await sql.query(queries.setState, [
        id,
        state,
        pausedReason,
        updatedAt,
        prev,
      ]);
      return rows.length > 0;
    },
    remove: async (id) => {
      await sql.query(queries.remove, [id]);
    },
    forgetRuns: async (before) => {
      const [gone] = rowsOf(Forgotten, (await sql.query(queries.forgetRuns, [before])).rows);
      return gone?.runs ?? 0;
    },
  };
}
