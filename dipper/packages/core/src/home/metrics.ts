// Read just the numbers and dates of a desktop. The mirror needs these from every layout,
// including the team's, without loading anyone's notes, links or conversations.
import Type from "typebox";
import { rowsOf, type Queries } from "../db/sql.ts";
import { DEFAULT_HOME_RANGE, HomeRange } from "../model/metric-result.ts";
import { rangeOf } from "./range.ts";
import { numbers } from "./references.ts";
import type { HomeLayout } from "./layout.ts";

interface HomeChoice {
  readonly person: string;
  readonly metrics: readonly string[];
  readonly chosen: boolean;
  readonly range: HomeRange;
}

export interface HomeMetricStore {
  readonly get: (person: string) => Promise<HomeChoice | undefined>;
  /** The person's dates, or the default without any. */
  readonly getRange: (person: string) => Promise<HomeRange>;
  readonly all: () => Promise<HomeChoice[]>;
}

const Range = Type.Object({ range: HomeRange });
const Choice = Type.Object({
  person: Type.String(),
  metrics: Type.Array(Type.String()),
  chosen: Type.Boolean(),
  ...Range.properties,
});
/** A saved null is JSON's, so only a row with no dates takes the default. */
const DATES = `coalesce(data->'range', '${JSON.stringify(DEFAULT_HOME_RANGE)}'::jsonb) AS range`;
const CHOICES = `SELECT person,
   jsonb_path_query_array(data, '$.layout.items[*] ? (@.kind == "number").metric') AS metrics,
   (data->>'chosen')::boolean AS chosen, ${DATES} FROM home_desk`;
const RANGE = `SELECT ${DATES} FROM home_desk WHERE person=$1`;

export function sqlHomeMetrics(sql: Queries): HomeMetricStore {
  return {
    get: async (person) =>
      rowsOf(Choice, (await sql.query(`${CHOICES} WHERE person=$1`, [person])).rows)[0],
    getRange: async (person) => rangeOf(rowsOf(Range, (await sql.query(RANGE, [person])).rows)[0]),
    all: async () => rowsOf(Choice, (await sql.query(CHOICES)).rows),
  };
}

interface Desktop {
  readonly person: string;
  readonly data: {
    readonly layout: HomeLayout;
    readonly range?: HomeRange;
    readonly chosen: boolean;
  };
}

function choiceOn({ person, data }: Desktop): HomeChoice {
  return {
    person,
    metrics: numbers(data.layout.items),
    chosen: data.chosen,
    range: structuredClone(rangeOf(data)),
  };
}

export function memoryHomeMetrics(rows: ReadonlyMap<string, Desktop>): HomeMetricStore {
  return {
    get: async (person) => {
      const row = rows.get(person);
      return Promise.resolve(row === undefined ? undefined : choiceOn(row));
    },
    getRange: async (person) => Promise.resolve(structuredClone(rangeOf(rows.get(person)?.data))),
    all: async () => Promise.resolve([...rows.values()].map(choiceOn)),
  };
}
