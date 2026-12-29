// Per-person phone Pulse choices: synced with desktop Home by default, or a custom metric list.
import Type, { type Static } from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { PulseMode, PulsePeriod } from "./pulse-schema.ts";

export const PulseChoice = Type.Object({
  mode: PulseMode,
  period: PulsePeriod,
  metrics: Type.Optional(Type.Array(Type.String())),
});
export type PulseChoice = Static<typeof PulseChoice>;

interface PulseRow {
  readonly person: string;
  readonly choice: PulseChoice;
}

export interface PulseStore {
  readonly get: (person: string) => Promise<PulseChoice | undefined>;
  readonly set: (person: string, choice: PulseChoice, now: string) => Promise<void>;
  readonly all: () => Promise<PulseRow[]>;
  /** Removes this person's Pulse choices so a reused email starts fresh. */
  readonly forgetPerson: (person: string) => Promise<void>;
}

const DbRow = Type.Object({
  person: Type.String(),
  mode: PulseMode,
  period: PulsePeriod,
  metrics: Type.Union([Type.Array(Type.String()), Type.Null()]),
});

const toChoice = (row: Static<typeof DbRow>): PulseChoice => ({
  mode: row.mode,
  period: row.period,
  ...(row.metrics === null ? {} : { metrics: row.metrics }),
});

const SELECT_ONE = "SELECT person, mode, period, metrics FROM pulse_choice WHERE person = $1";
const SELECT_ALL = "SELECT person, mode, period, metrics FROM pulse_choice ORDER BY person";
const UPSERT = `INSERT INTO pulse_choice (person, mode, period, metrics, updated_at)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (person) DO UPDATE
  SET mode = EXCLUDED.mode, period = EXCLUDED.period, metrics = EXCLUDED.metrics, updated_at = EXCLUDED.updated_at`;

export function sqlPulseStore(sql: Sql): PulseStore {
  return {
    get: async (person) => {
      const row = rowsOf(DbRow, (await sql.query(SELECT_ONE, [person])).rows)[0];
      return row === undefined ? undefined : toChoice(row);
    },
    set: async (person, choice, now) => {
      await sql.query(UPSERT, [person, choice.mode, choice.period, choice.metrics ?? null, now]);
    },
    all: async () =>
      rowsOf(DbRow, (await sql.query(SELECT_ALL)).rows).map((row) => ({
        person: row.person,
        choice: toChoice(row),
      })),
    forgetPerson: async (person) => {
      await sql.query("DELETE FROM pulse_choice WHERE person = $1", [person]);
    },
  };
}

export function memoryPulseStore(): PulseStore {
  const rows = new Map<string, PulseChoice>();
  return {
    get: async (person) => Promise.resolve(structuredClone(rows.get(person))),
    set: async (person, choice) => {
      rows.set(person, structuredClone(choice));
      await Promise.resolve();
    },
    all: async () =>
      Promise.resolve(
        [...rows.entries()]
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([person, choice]) => ({ person, choice: structuredClone(choice) })),
      ),
    forgetPerson: async (person) => {
      rows.delete(person);
      return Promise.resolve();
    },
  };
}
