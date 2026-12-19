import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../../strict.ts";
import { Member, type Column, type QueryResult } from "../../cube/schema.ts";
import type { DatasetResult } from "../result.ts";
import {
  common,
  Name,
  Field,
  answerTitle,
  titled,
  format,
  formats,
  labels,
  unshownProblems,
  fieldFormatProblems,
  type Bound,
  type Grouped,
} from "./parts.ts";

const bindings = <F extends TSchema>(field: F) => ({
  metro: field,
  value: field,
  population: Type.Optional(field),
  metrics: Type.Optional(
    Type.Array(field, {
      maxItems: 2,
      uniqueItems: true,
      description:
        "Additional numeric fields to compare alongside value. Each can also color the map.",
    }),
  ),
  sidebar: Type.Optional(
    Type.Boolean({
      description: "Show a linked comparison table when space permits. Set false for just the map.",
    }),
  ),
});
const schema = Type.Object(
  {
    ...common,
    type: Type.Literal("map"),
    dataset: Name,
    ...bindings(Field),
    format,
    formats,
    labels,
  },
  strict,
);
const answer = Type.Object(
  { type: Type.Literal("map"), ...bindings(Member), title: answerTitle },
  strict,
);
export type MapComponent = Static<typeof schema>;

function unreadable(c: MapComponent, columns: readonly Column[]): string[] {
  const numberFields = c.population !== undefined ? [c.value, c.population] : [c.value];
  const problems = [...numberFields, ...(c.metrics ?? [])]
    .filter((name) => !columns.some((col) => col.name === name && col.type === "number"))
    .map((name) => `${name} must be a number.`);
  if (!columns.some((col) => col.name === c.metro && col.type === "string")) {
    problems.push(`${c.metro} must contain five-digit metro codes as text.`);
  }
  return problems;
}

// The bundled lookup has one name and one population per vintage for each code.
// Its labels can share the same dataset with a table without splitting a metro.
function datasetProblems(c: MapComponent, { grouping, time }: Grouped): string[] {
  const allowed = new Set([c.metro, c.population]);
  if (c.metro === "geo.metro_code") {
    for (const field of ["geo.metro", "geo.population_2020", "geo.population_2024"]) {
      allowed.add(field);
    }
  }
  if (
    time !== undefined ||
    !grouping.includes(c.metro) ||
    grouping.some((field) => !allowed.has(field))
  ) {
    return [
      `${c.id} needs one row per metro. Group by ${c.metro} without a time bucket or other breakdowns.`,
    ];
  }
  return [];
}

function bind(c: MapComponent): Bound<Static<typeof answer>> {
  const { metro, value, population, type, metrics, sidebar } = c;
  const measures = [value, ...(metrics ?? [])];
  const fields = [metro, ...measures, ...(population !== undefined ? [population] : [])];
  const fieldProblems = [
    ...fieldFormatProblems(c, measures),
    ...unshownProblems(c.id, "sets a label for", Object.keys(c.labels ?? {}), measures),
  ];
  if (new Set(fields).size !== fields.length) {
    fieldProblems.push("Use distinct columns for metro, value, additional metrics and population.");
  }
  return {
    fields,
    shown: () => fields,
    fieldProblems,
    datasetProblems: (dataset) => datasetProblems(c, dataset),
    derivedProblems: [],
    unreadable: (cols) => unreadable(c, cols),
    answer: {
      type,
      metro,
      value,
      ...(population !== undefined ? { population } : {}),
      ...(metrics !== undefined ? { metrics } : {}),
      ...(sidebar !== undefined ? { sidebar } : {}),
      ...titled(c),
    },
  };
}

export const mapChart = {
  schema,
  answer,
  bind,
  types: {
    map: {
      smallest: { w: 4, h: 14 },
      hint: "map for one value per US metro CBSA code, optionally indexed by population",
    },
  },
  is: (c: { type: string }): c is MapComponent => c.type === "map" && !("placeholder" in c),
};

export interface Market {
  code: string;
  value: number;
  population?: number;
  score: number;
  extra: number[];
}
export interface MetroMap {
  markets: Market[];
  unmatched: number;
}

function numeric(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function extraValues(c: MapComponent, row: QueryResult["rows"][number]): number[] | string {
  const values: number[] = [];
  for (const field of c.metrics ?? []) {
    const n = row[field];
    if (!numeric(n)) {
      return `Each metro needs a numeric value for ${field}.`;
    }
    values.push(n);
  }
  return values;
}

function market(c: MapComponent, row: QueryResult["rows"][number]): Market | string | null {
  const code = row[c.metro];
  if (code === null || code === "") {
    return null;
  }
  if (typeof code !== "string" || !/^\d{5}$/.test(code)) {
    return "Use a five-digit metro CBSA code, not a city name or ZIP.";
  }
  const value = row[c.value];
  if (!numeric(value)) {
    return "Each metro needs a numeric value.";
  }
  const extra = extraValues(c, row);
  if (typeof extra === "string") {
    return extra;
  }
  const item = { code, value, score: value, extra };
  return c.population === undefined ? item : indexedMarket(item, row[c.population]);
}

function indexedMarket(item: Market, population: unknown): Market | string {
  const { value } = item;
  if (!numeric(population) || population <= 0) {
    return "Each metro needs a positive population.";
  }
  if (value < 0) {
    return "Use nonnegative values for a population index.";
  }
  return { ...item, population, score: value / population };
}

function indexMarkets(markets: Market[]): string | undefined {
  const rate =
    markets.reduce((sum, m) => sum + m.value, 0) /
    markets.reduce((sum, m) => sum + (m.population ?? 0), 0);
  if (!Number.isFinite(rate) || rate <= 0) {
    return "The population index needs a positive total across metros.";
  }
  for (const m of markets) {
    m.score /= rate;
  }

  return undefined;
}

// Compare shares over exactly the returned, matched markets. A missing metro is not zero.
export function prepareMap(
  c: MapComponent,
  result: DatasetResult,
  coverage: { has: (code: string) => boolean },
): MetroMap | { problem: string } {
  if (result.current.truncated) {
    return { problem: "The map needs a complete result. Group by metro first." };
  }
  const problem = unreadable(c, result.columns)[0];
  if (problem !== undefined) {
    return { problem };
  }
  const markets: Market[] = [];
  const seen = new Set<string>();
  let unmatched = 0;
  for (const row of result.current.rows) {
    const item = market(c, row);
    if (item === null) {
      unmatched++;
      continue;
    }
    if (typeof item === "string") {
      return { problem: item };
    }
    if (!coverage.has(item.code)) {
      return {
        problem: `No US metro boundary for ${item.code}. Use 2024 metropolitan CBSA codes for the 50 states and DC.`,
      };
    }
    if (seen.has(item.code)) {
      return { problem: `More than one row for ${item.code}. Group by metro only.` };
    }
    seen.add(item.code);
    markets.push(item);
  }
  return finishMap(c, markets, unmatched);
}

function finishMap(
  c: MapComponent,
  markets: Market[],
  unmatched: number,
): MetroMap | { problem: string } {
  if (unmatched > 0 && markets.length === 0) {
    return { problem: "No rows have a metro code." };
  }
  if (c.population !== undefined && markets.length > 0) {
    const issue = indexMarkets(markets);
    if (issue !== undefined) {
      return { problem: issue };
    }
  }
  return { markets: markets.sort((a, b) => b.score - a.score), unmatched };
}
