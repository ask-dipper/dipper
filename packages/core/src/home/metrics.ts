// Each person's choice of the metrics on their Home, and of the weeks or months its tiles cover
// (concept/interface.md#home). Both live in the stack's Postgres beside the pins, and whoever
// starts a surface hands the store to commands. A person who never chose, or went back to the
// default, has no choice here, and their Home shows the client's metrics over the last 7 completed
// days. The two choices are kept apart, so dropping one leaves the other.
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { HomeRange } from "../metrics/result.ts";

/** One person's choices: the metrics, the weeks or months, or both. */
interface HomeChoice {
  readonly metrics?: readonly string[];
  readonly range?: HomeRange;
}

/** Where the choices live. People are emails in lowercase, and times are ISO 8601 instants. */
export interface HomeMetricStore {
  /** The metrics the person chose, in their order, or undefined when they have no choice. */
  readonly get: (person: string) => Promise<string[] | undefined>;
  /** Replaces the person's choice with these metrics, in this order. */
  readonly set: (person: string, metrics: readonly string[], at: string) => Promise<void>;
  /** Removes the person's choice, if they have one, so their Home shows the client's metrics. */
  readonly clear: (person: string) => Promise<void>;
  /** The weeks or months the person chose, or undefined when they have no choice. */
  readonly getRange: (person: string) => Promise<HomeRange | undefined>;
  /** Replaces the person's weeks or months with these. */
  readonly setRange: (person: string, range: HomeRange, at: string) => Promise<void>;
  /** Removes the person's weeks or months, if any, so their Home shows the last 7 completed days. */
  readonly clearRange: (person: string) => Promise<void>;
  /** Every person's choices, for the Home mirror, which reads the tiles anyone's Home shows. */
  readonly all: () => Promise<HomeChoice[]>;
  /**
   * Swaps one metric's name for another in every person's choice, in place, and returns how many
   * people's choices held it (concept/metrics.md#renaming-one).
   */
  readonly rename: (from: string, to: string) => Promise<number>;
}

const CHOOSE = `INSERT INTO home_metric (person, metrics, chosen_at) VALUES ($1, $2, $3)
  ON CONFLICT (person) DO UPDATE SET metrics = EXCLUDED.metrics, chosen_at = EXCLUDED.chosen_at`;
const UNCHOOSE = `DELETE FROM home_metric WHERE person = $1`;
const CHOSEN = `SELECT metrics FROM home_metric WHERE person = $1`;
const RENAME_CHOSEN = `UPDATE home_metric SET metrics = array_replace(metrics, $1, $2)
  WHERE $1 = ANY(metrics) RETURNING person`;

const CHOOSE_RANGE = `INSERT INTO home_range (person, unit, count, current, chosen_at)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (person) DO UPDATE SET unit = EXCLUDED.unit, count = EXCLUDED.count,
    current = EXCLUDED.current, chosen_at = EXCLUDED.chosen_at`;
const UNCHOOSE_RANGE = `DELETE FROM home_range WHERE person = $1`;
const CHOSEN_RANGE = `SELECT unit, count, current FROM home_range WHERE person = $1`;

const EVERY_CHOICE = `SELECT m.metrics, r.unit, r.count, r.current
  FROM home_metric m FULL JOIN home_range r ON r.person = m.person`;

const Choice = Type.Object({ metrics: Type.Array(Type.String()) });
/** A person's row of each table side by side, with nulls for the one they have no row in. */
const EveryChoice = Type.Object({
  metrics: Type.Union([Type.Array(Type.String()), Type.Null()]),
  unit: Type.Union([HomeRange.properties.unit, Type.Null()]),
  count: Type.Union([HomeRange.properties.count, Type.Null()]),
  current: Type.Union([HomeRange.properties.current, Type.Null()]),
});

function choiceOf({ metrics, unit, count, current }: Type.Static<typeof EveryChoice>): HomeChoice {
  const ranged = unit !== null && count !== null && current !== null;
  return {
    ...(metrics === null ? {} : { metrics }),
    ...(ranged ? { range: { unit, count, current } } : {}),
  };
}

/**
 * Each person's choice of Home's metrics, in Postgres: one row a person, with the metrics in
 * order. Their weeks or months are a row of their own, so either choice can go without the other.
 */
export function sqlHomeMetrics(sql: Sql): HomeMetricStore {
  return {
    get: async (person) => rowsOf(Choice, (await sql.query(CHOSEN, [person])).rows)[0]?.metrics,
    set: async (person, metrics, at) => {
      await sql.query(CHOOSE, [person, [...metrics], at]);
    },
    clear: async (person) => {
      await sql.query(UNCHOOSE, [person]);
    },
    getRange: async (person) =>
      rowsOf(HomeRange, (await sql.query(CHOSEN_RANGE, [person])).rows)[0],
    setRange: async (person, { unit, count, current }, at) => {
      await sql.query(CHOOSE_RANGE, [person, unit, count, current, at]);
    },
    clearRange: async (person) => {
      await sql.query(UNCHOOSE_RANGE, [person]);
    },
    all: async () => rowsOf(EveryChoice, (await sql.query(EVERY_CHOICE)).rows).map(choiceOf),
    rename: async (from, to) => (await sql.query(RENAME_CHOSEN, [from, to])).rows.length,
  };
}

/** Each person's choice of Home's metrics, and of its weeks or months, in memory. */
export function memoryHomeMetrics(): HomeMetricStore {
  const choices = new Map<string, string[]>();
  const ranges = new Map<string, HomeRange>();
  return {
    get: async (person) => Promise.resolve(choices.get(person)),
    set: async (person, metrics) => {
      choices.set(person, [...metrics]);
      return Promise.resolve();
    },
    clear: async (person) => {
      choices.delete(person);
      return Promise.resolve();
    },
    getRange: async (person) => Promise.resolve(ranges.get(person)),
    setRange: async (person, range) => {
      ranges.set(person, { ...range });
      return Promise.resolve();
    },
    clearRange: async (person) => {
      ranges.delete(person);
      return Promise.resolve();
    },
    rename: async (from, to) => {
      const holding = [...choices].filter(([, metrics]) => metrics.includes(from));
      for (const [person, metrics] of holding) {
        choices.set(
          person,
          metrics.map((metric) => (metric === from ? to : metric)),
        );
      }
      return Promise.resolve(holding.length);
    },
    all: async () =>
      Promise.resolve(
        [...new Set([...choices.keys(), ...ranges.keys()])].map((person) => {
          const metrics = choices.get(person);
          const range = ranges.get(person);
          return {
            ...(metrics === undefined ? {} : { metrics }),
            ...(range === undefined ? {} : { range }),
          };
        }),
      ),
  };
}
