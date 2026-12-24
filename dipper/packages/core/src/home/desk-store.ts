// A personal layout and its metric, range and pin choices change as a single versioned record.
import Type, { type Static } from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { HomeRange } from "../metrics/result.ts";
import { HomeLayout } from "./layout.ts";
import { PinnedApp, type PinStore } from "./pins.ts";
import { memoryHomeMetrics, sqlHomeMetrics, type HomeMetricStore } from "./metrics.ts";
import { metricRefs, renameMetrics } from "./references.ts";

/** A key that cannot be a person's email. */
export const STARTER = "";

export const Saved = Type.Object({
  layout: HomeLayout,
  pins: Type.Array(PinnedApp),
  range: Type.Optional(HomeRange),
  chosen: Type.Boolean(),
});
export type Saved = Static<typeof Saved>;
const Row = Type.Object({ person: Type.String(), version: Type.Integer(), data: Saved });
type Row = Static<typeof Row>;

export interface HomeUses {
  readonly people: number;
  readonly team: boolean;
}

/** Count the team layout separately, even when it shares numbers with personal layouts. */
export function homeUses(rows: readonly Row[]): HomeUses {
  const team = rows.some(({ person }) => person === STARTER);
  return { team, people: team ? rows.length - 1 : rows.length };
}

export interface HomeDeskStore {
  /** Read-only views over the same versioned row. */
  readonly pins: PinStore;
  readonly metrics: HomeMetricStore;
  readonly get: (person: string) => Promise<Row | undefined>;
  readonly save: (person: string, version: number, data: Saved) => Promise<boolean>;
  readonly all: () => Promise<Row[]>;
  /** Rename all affected metrics in each layout in a single version change. */
  readonly rename: (changes: ReadonlyMap<string, string>) => Promise<HomeUses>;
  /** Only one visit on the client's day wins, even across browsers. */
  readonly greet: (person: string, day: string) => Promise<boolean>;
}

const Pins = Type.Object({ pins: Type.Array(PinnedApp) });
const PINS = `SELECT data->'pins' AS pins FROM home_desk WHERE person IN ($1, $2)
  ORDER BY person = $1 DESC LIMIT 1`;
const GET = "SELECT person, version, data FROM home_desk";
const INSERT = `INSERT INTO home_desk(person, version, data) VALUES ($1,1,$2)
  ON CONFLICT (person) DO NOTHING RETURNING version`;
const UPDATE = `UPDATE home_desk SET data=$2, version=version+1 WHERE person=$1 AND version=$3 RETURNING version`;
const GREET = `INSERT INTO home_greeting (person, day) VALUES ($1,$2)
  ON CONFLICT (person) DO UPDATE SET day=excluded.day WHERE home_greeting.day < excluded.day RETURNING day`;

function holding(rows: Row[], changes: ReadonlyMap<string, string>): Row[] {
  return rows
    .filter(({ data }) => metricRefs(data.layout.items).some((name) => changes.has(name)))
    .map(({ person, version, data }) => ({
      person,
      version,
      data: { ...data, layout: renameMetrics(data.layout, changes) },
    }));
}

export function sqlHomeDesks(sql: Sql): HomeDeskStore {
  return {
    pins: {
      list: async (person) =>
        rowsOf(Pins, (await sql.query(PINS, [person, STARTER])).rows)[0]?.pins ?? [],
    },
    metrics: sqlHomeMetrics(sql),
    get: async (person) =>
      rowsOf(Row, (await sql.query(`${GET} WHERE person=$1`, [person])).rows)[0],
    all: async () => rowsOf(Row, (await sql.query(GET)).rows),
    save: async (person, version, data) => {
      const result =
        version === 0
          ? await sql.query(INSERT, [person, data])
          : await sql.query(UPDATE, [person, data, version]);
      return result.rows.length === 1;
    },
    rename: async (changes) =>
      sql.transaction(async (tx) => {
        const rows = rowsOf(Row, (await tx.query(`${GET} ORDER BY person FOR UPDATE`)).rows);
        const updated = holding(rows, changes);
        for (const { person, data, version } of updated) {
          await tx.query(UPDATE, [person, data, version]);
        }
        return homeUses(updated);
      }),
    greet: async (person, day) => (await sql.query(GREET, [person, day])).rows.length === 1,
  };
}

export function memoryHomeDesks(): HomeDeskStore {
  const rows = new Map<string, Row>();
  const greetings = new Map<string, string>();
  return {
    pins: {
      list: async (person) =>
        Promise.resolve(structuredClone((rows.get(person) ?? rows.get(STARTER))?.data.pins ?? [])),
    },
    metrics: memoryHomeMetrics(rows),
    get: async (person) => Promise.resolve(structuredClone(rows.get(person))),
    all: async () => Promise.resolve(structuredClone([...rows.values()])),
    save: async (person, version, data) => {
      if ((rows.get(person)?.version ?? 0) !== version) {
        return Promise.resolve(false);
      }
      rows.set(person, { person, version: version + 1, data: structuredClone(data) });
      return Promise.resolve(true);
    },
    rename: async (changes) => {
      const updated = holding([...rows.values()], changes);
      for (const row of updated) {
        rows.set(row.person, { ...row, version: row.version + 1 });
      }
      return Promise.resolve(homeUses(updated));
    },
    greet: async (person, day) => {
      const first = (greetings.get(person) ?? "") < day;
      if (first) {
        greetings.set(person, day);
      }
      return Promise.resolve(first);
    },
  };
}
