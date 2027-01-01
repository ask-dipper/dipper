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
  fieldNamingProblems,
  type Bound,
  type Grouped,
} from "./parts.ts";

const bindings = <F extends TSchema>(field: F) => ({
  geography: Type.Optional(field),
  level: Type.Optional(Type.Enum(["state", "county", "city", "metro"])),
  // Published maps before geography bindings used this key.
  metro: Type.Optional(field),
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
const layer = Type.Optional(
  Type.Object({ dataset: Name, code: Field, population: Type.Optional(Field) }, strict),
);
const schema = Type.Object(
  {
    ...common,
    type: Type.Literal("map"),
    dataset: Name,
    ...bindings(Field),
    states: layer,
    counties: layer,
    format,
    formats,
    labels,
  },
  {
    ...strict,
    description:
      "US map. Bind geography to a text code and value to any numeric field, one row per area. Infer level from geo_states.state_code, geo_counties.county_code, geo_cities.city_code or geo.metro_code; otherwise specify level: state (two letters), county (5-digit FIPS), city (7-digit place FIPS) or metro (5-digit CBSA). A state map can drill into counties with counties: {dataset, code}; a metro map can add states and then counties. Group each dataset independently.",
  },
);
const answer = Type.Object(
  { type: Type.Literal("map"), ...bindings(Member), title: answerTitle },
  strict,
);
export type MapComponent = Static<typeof schema>;

type Level = NonNullable<MapComponent["level"]>;

/** The levels used by map bindings and by cube joins to the shipped references. */
export const GEOGRAPHIES = {
  geo: { level: "metro", key: "metro_code" },
  geo_states: { level: "state", key: "state_code" },
  geo_counties: { level: "county", key: "county_code" },
  geo_cities: { level: "city", key: "city_code" },
} as const;
const referenceLevels = new Map<string, Level>(
  Object.entries(GEOGRAPHIES).map(([cube, { key, level }]) => [`${cube}.${key}`, level]),
);
function fieldOf(c: MapComponent): string {
  return c.geography ?? c.metro ?? "";
}
function levelOf(c: MapComponent): Level {
  return c.level ?? referenceLevels.get(fieldOf(c)) ?? "metro";
}
function geographyProblems(c: MapComponent): string[] {
  if ((c.geography === undefined) === (c.metro === undefined)) {
    return [
      `${c.id} must set exactly one of geography and metro. Use metro only for legacy CBSA maps.`,
    ];
  }
  const known = referenceLevels.get(fieldOf(c));
  if (c.metro !== undefined && levelOf(c) !== "metro") {
    return [`${c.id} must set geography, not metro, for a map that isn't of metros.`];
  }
  if (known !== undefined && c.level !== undefined && known !== c.level) {
    return [`${c.id} sets level ${c.level}, but ${fieldOf(c)} holds ${known} codes.`];
  }
  if (c.geography !== undefined && known === undefined && !c.level) {
    return [`${c.id} must set level, since ${fieldOf(c)} isn't a geography field Dipper ships.`];
  }
  return [];
}

// Keep one metric definition, but never roll a metro up into a state or divide
// county orders by the state's population. Each level has a separate grouping.
function layers(c: MapComponent) {
  const { states, counties, population: _population, metro: _metro, ...base } = c;
  const mapped = (area: NonNullable<typeof states>, level: Level): MapComponent => ({
    ...base,
    dataset: area.dataset,
    geography: area.code,
    level,
    ...(area.population !== undefined ? { population: area.population } : {}),
  });
  return [
    ...(states ? [{ level: "state" as const, component: mapped(states, "state") }] : []),
    ...(counties ? [{ level: "county" as const, component: mapped(counties, "county") }] : []),
  ];
}

function unreadable(c: MapComponent, columns: readonly Column[]): string[] {
  const numberFields = c.population !== undefined ? [c.value, c.population] : [c.value];
  const problems = [...numberFields, ...(c.metrics ?? [])]
    .filter((name) => !columns.some((col) => col.name === name && col.type === "number"))
    .map((name) => `${name} must be a number.`);
  if (!columns.some((col) => col.name === fieldOf(c) && col.type === "string")) {
    problems.push(`${fieldOf(c)} must contain geographic codes as text.`);
  }
  return problems;
}

// The bundled lookup has one name and one population per vintage for each code.
// Its labels can share the same dataset with a table without splitting a metro.
function datasetProblems(c: MapComponent, { grouping, time }: Grouped): string[] {
  const key = fieldOf(c);
  const allowed = new Set([key, c.population]);
  const reference = referenceLevels.get(key);
  if (reference !== undefined) {
    const cube = key.split(".")[0] ?? "";
    for (const field of [
      reference,
      "population_2020",
      "population_2024",
      "state",
      "state_code",
      "state_fips",
    ]) {
      allowed.add(`${cube}.${field}`);
    }
  }
  if (
    time !== undefined ||
    !grouping.includes(key) ||
    grouping.some((field) => !allowed.has(field))
  ) {
    return [
      `${c.id} needs one row per geographic code. Group by ${key} without a time bucket or other breakdowns.`,
    ];
  }
  return [];
}

function layerProblems(c: MapComponent) {
  const fieldProblems = geographyProblems(c);
  if (c.states && levelOf(c) !== "metro") {
    fieldProblems.push(
      "Add states only to a metro base. A state map can drill straight to counties.",
    );
  }
  if (c.counties && !c.states && levelOf(c) !== "state") {
    fieldProblems.push("Counties require a state layer for drill-down.");
  }
  for (const area of layers(c)) {
    if ((area.component.population === undefined) !== (c.population === undefined)) {
      fieldProblems.push(
        "Bind each map level's own population, or omit population from all levels.",
      );
    }
  }

  return fieldProblems;
}

function bindingOf(c: MapComponent) {
  if (c.metro !== undefined) {
    return { metro: c.metro };
  }
  return { geography: fieldOf(c), ...(c.level ? { level: c.level } : {}) };
}

function bind(c: MapComponent): Bound<Static<typeof answer>> {
  const { value, population, type, metrics, sidebar } = c;
  const measures = [value, ...(metrics ?? [])];
  const fields = [fieldOf(c), ...measures, ...(population !== undefined ? [population] : [])];
  const fieldProblems = fieldNamingProblems(c, measures);
  fieldProblems.push(...layerProblems(c));
  if (new Set(fields).size !== fields.length) {
    fieldProblems.push(
      "Use distinct columns for geography, value, additional metrics and population.",
    );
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
      ...bindingOf(c),
      value,
      ...(population !== undefined ? { population } : {}),
      ...(metrics !== undefined ? { metrics } : {}),
      ...(sidebar !== undefined ? { sidebar } : {}),
      ...titled(c),
    },
  };
}

export const mapChart = {
  fieldOf,
  levelOf,
  layers,
  schema,
  answer,
  bind,
  types: {
    map: {
      smallest: { w: 4, h: 14 },
      hint: "map any numeric field by US state, county, city or metro using geography and value",
    },
  },
  is: (c: { type: string }): c is MapComponent => c.type === "map",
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
      return `Each area needs a numeric value for ${field}.`;
    }
    values.push(n);
  }
  return values;
}

function validCode(code: unknown, level: Level): code is string {
  return (
    typeof code === "string" &&
    (level === "state" ? /^[A-Z]{2}$/ : level === "city" ? /^\d{7}$/ : /^\d{5}$/).test(code)
  );
}
function market(
  c: MapComponent,
  row: QueryResult["rows"][number],
  level: Level,
): Market | string | null {
  const code = row[fieldOf(c)];
  if (code === null || code === "") {
    return null;
  }
  if (!validCode(code, level)) {
    return {
      state: "Use two-letter state codes.",
      city: "Use seven-digit Census place codes.",
      county: "Use five-digit county FIPS codes.",
      metro: "Use a five-digit metro CBSA code, not a city name or ZIP.",
    }[level];
  }
  const value = row[c.value];
  if (!numeric(value)) {
    return "Each area needs a numeric value.";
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
    return "Each area needs a positive population.";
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
    return "The population index needs a positive total across areas.";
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
  level: Level = levelOf(c),
  stateFips?: string,
): MetroMap | { problem: string } {
  if (result.current.truncated) {
    return { problem: "The map needs a complete result. Group by area first." };
  }
  const problem = unreadable(c, result.columns)[0];
  if (problem !== undefined) {
    return { problem };
  }
  const markets: Market[] = [];
  const seen = new Set<string>();
  let unmatched = 0;
  for (const row of result.current.rows) {
    const item = market(c, row, level);
    if (item === null) {
      unmatched++;
      continue;
    }
    if (typeof item === "string") {
      return { problem: item };
    }
    if (!coverage.has(item.code)) {
      return {
        problem: `No US ${level} boundary for ${item.code}. Use 2024 codes for the 50 states and DC.`,
      };
    }
    if (seen.has(item.code)) {
      return { problem: `More than one row for ${item.code}. Group by area only.` };
    }
    seen.add(item.code);
    markets.push(item);
  }
  if (stateFips !== undefined) {
    return countyMap(c, markets, stateFips);
  }
  return finishMap(c, markets, unmatched);
}

// Without a selected state (app.check), check every state's benchmark separately.
function countyMap(c: MapComponent, markets: Market[], stateFips: string) {
  if (stateFips !== "each") {
    return finishMap(
      c,
      markets.filter((m) => m.code.startsWith(stateFips)),
      0,
    );
  }
  const groups = Map.groupBy(markets, (m) => m.code.slice(0, 2));
  for (const group of groups.values()) {
    const checked = finishMap(c, group, 0);
    if ("problem" in checked) {
      return checked;
    }
  }
  return { markets, unmatched: 0 };
}

function finishMap(
  c: MapComponent,
  markets: Market[],
  unmatched: number,
): MetroMap | { problem: string } {
  if (unmatched > 0 && markets.length === 0) {
    return { problem: "No rows have an area code." };
  }
  if (c.population !== undefined && markets.length > 0) {
    const issue = indexMarkets(markets);
    if (issue !== undefined) {
      return { problem: issue };
    }
  }
  return { markets: markets.sort((a, b) => b.score - a.score), unmatched };
}
