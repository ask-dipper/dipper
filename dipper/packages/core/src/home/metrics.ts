// Read just the numbers and dates of a desktop. The mirror needs these from every layout,
// including the team's, without loading anyone's notes, links or conversations.
import Type, { type Static } from "typebox";
import { rowsOf, type Queries } from "../db/sql.ts";
import { HomeRange } from "../metrics/result.ts";
import { iconMetrics, numbers } from "./references.ts";
import type { HomeLayout } from "./layout.ts";

interface HomeChoice {
  readonly person: string;
  readonly metrics: readonly string[];
  /** The metrics its icons open, in folders too. */
  readonly icons: readonly string[];
  readonly chosen: boolean;
  readonly range: HomeRange | undefined;
}

export interface HomeMetricStore {
  readonly get: (person: string) => Promise<HomeChoice | undefined>;
  readonly getRange: (person: string) => Promise<HomeRange | undefined>;
  readonly all: () => Promise<HomeChoice[]>;
}

const Period = Type.Object({ period: Type.Union([HomeRange, Type.Null()]) });
const Choice = Type.Object({
  person: Type.String(),
  metrics: Type.Array(Type.String()),
  icons: Type.Array(Type.String()),
  chosen: Type.Boolean(),
  ...Period.properties,
});
const CHOICES = `SELECT person,
   jsonb_path_query_array(data, '$.layout.items[*] ? (@.kind == "number").metric') AS metrics,
   jsonb_path_query_array(data, '$.layout.items[*] ? (@.kind == "metric").target')
     || jsonb_path_query_array(data, '$.layout.items[*].inside[*] ? (@.kind == "metric").target') AS icons,
   (data->>'chosen')::boolean AS chosen, data->'range' AS period FROM home_desk`;
const RANGE = "SELECT data->'range' AS period FROM home_desk WHERE person=$1";

function choiceOf({ period, ...choice }: Static<typeof Choice>): HomeChoice {
  return { ...choice, range: period ?? undefined };
}

export function sqlHomeMetrics(sql: Queries): HomeMetricStore {
  return {
    get: async (person) =>
      rowsOf(Choice, (await sql.query(`${CHOICES} WHERE person=$1`, [person])).rows).map(
        choiceOf,
      )[0],
    getRange: async (person) =>
      rowsOf(Period, (await sql.query(RANGE, [person])).rows)[0]?.period ?? undefined,
    all: async () => rowsOf(Choice, (await sql.query(CHOICES)).rows).map(choiceOf),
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
    icons: iconMetrics(data.layout.items),
    chosen: data.chosen,
    range: structuredClone(data.range),
  };
}

export function memoryHomeMetrics(rows: ReadonlyMap<string, Desktop>): HomeMetricStore {
  return {
    get: async (person) => {
      const row = rows.get(person);
      return Promise.resolve(row === undefined ? undefined : choiceOn(row));
    },
    getRange: async (person) => Promise.resolve(structuredClone(rows.get(person)?.data.range)),
    all: async () => Promise.resolve([...rows.values()].map(choiceOn)),
  };
}
