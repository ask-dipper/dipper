import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import { hashOf } from "../drafts/text-edit.ts";
import { usesOf, joinsNaming } from "../model-uses.ts";
import type { Context } from "../command.ts";
import { loadQuery, type CubeConnection } from "../cube/client.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { editCube, editPolicy, listMember } from "../model/member-edit.ts";
import { membersOf, type Located, type ModelCube } from "../model/model.ts";
import { isPersonal } from "../model/policy.ts";
import { sameColumn, unreviewed } from "../model/column-facts.ts";
import { lookupsIn } from "../model/lookups.ts";
import { isKnown, martNameOf, peersAround } from "../model/reads.ts";
import { peersFlag, readersOf, withoutMember } from "../model/visibility.ts";
import { warehouseTable } from "../model/warehouse.ts";
import { addMember, dropDimension } from "../model/write.ts";
import { requestFor } from "../query/request.ts";
import {
  checkGeoAccess,
  geoCubeText,
  isBuiltinMetro,
  isGeography,
  matchLevel,
  readsPlainly,
} from "../geo/geo-file.ts";
import { LATITUDE, LONGITUDE, resolveFields, ZIP } from "./location-fields.ts";
import { cityKeySql, stateCodeSql, countrySql, usLocationSql } from "./us-location.ts";
import type { USLocation } from "./join-schema.ts";

// The ZIP exception is for a reviewed postal column only, never a general
// transformation of personal data or a way to bypass a member's access policy.
function postalInput(mart: Mart, zip: string) {
  const field = mart.columns.find((c) => c.name === zip);
  if (!ZIP.test(zip) || field?.pii !== true) {
    throw new CommandError(
      "forbidden",
      "Use a ZIP or postal code column marked pii: true. Mark it with cube.review, and never expose it as a public dimension.",
    );
  }
}

function privateInput(model: readonly Located[], cube: ModelCube, column: string) {
  const peers = [{ cube, nameOf: (name: string) => name }, ...peersAround(model, cube)];
  for (const peer of peers) {
    const name = peer.nameOf(column);
    if (name !== undefined && readersOf(peer.cube, name).length > 0) {
      throw new CommandError(
        "forbidden",
        "This location column is already used by a model member. Use a private source column, not a member with its own access rules.",
      );
    }
  }
}

function checkPair({ latitude, longitude, city, state, zip }: USLocation) {
  if (zip !== undefined || city !== undefined || state !== undefined) {
    throw invalidInput("Choose coordinates or postal matching, not both.");
  }
  if (latitude === undefined || longitude === undefined) {
    throw invalidInput("Provide both latitude and longitude source columns.");
  }
  if (!LATITUDE.test(latitude) || !LONGITUDE.test(longitude)) {
    throw new CommandError(
      "forbidden",
      "Use reviewed latitude and longitude columns, never unrelated personal fields.",
    );
  }
}

function administrativeKeys(location: USLocation, target: string) {
  if (location.county_fips !== undefined) {
    if (Object.keys(location).some((key) => key !== "country" && key !== "county_fips")) {
      throw invalidInput("Use county_fips alone or with country.");
    }
    return true;
  }
  if (
    location.state !== undefined &&
    location.city === undefined &&
    location.zip === undefined &&
    location.latitude === undefined &&
    location.longitude === undefined
  ) {
    if (target !== "geo_states") {
      throw invalidInput("A state by itself matches only geo_states.");
    }
    return true;
  }

  return false;
}

function checkKeys(location: USLocation, target: string) {
  if (administrativeKeys(location, target)) {
    return;
  }
  if (location.latitude !== undefined || location.longitude !== undefined) {
    checkPair(location);
    return;
  }
  if (location.country === undefined) {
    throw invalidInput("Postal matching needs a country code column.");
  }
  if (
    (location.city === undefined) !== (location.state === undefined) ||
    (location.zip === undefined && location.city === undefined)
  ) {
    throw invalidInput("Give a ZIP column, a city and two-letter state pair, or both.");
  }
}

/** Whether the column's own facts, or another cube on the same table, mark it as personal. */
function isPrivate(
  model: readonly Located[],
  cube: ModelCube,
  mart: Mart | undefined,
  column: string,
): boolean {
  return (
    mart?.columns.some(({ name, pii }) => pii === true && sameColumn(name, column)) === true ||
    peersFlag(peersAround(model, cube), column)
  );
}

/** Where a location's columns are checked: the match it is for says which may stay private. */
interface Checked {
  readonly model: readonly Located[];
  readonly cube: ModelCube;
  readonly mart: Mart | undefined;
  readonly location: USLocation;
  readonly target: string;
}

/**
 * A field that only the private lookup reads, which gives people the matched place and never the
 * value: a ZIP, a coordinate, or a city or state marked personal. A join straight to cities or
 * states has no lookup, and its key is the value itself.
 */
function isLookupOnly({ model, cube, mart, location, target }: Checked, name: string): boolean {
  const { zip, latitude, longitude, city, state } = location;
  if (name === zip || name === latitude || name === longitude) {
    return true;
  }
  const looked = target !== "geo_cities" && !(target === "geo_states" && stateOnly(location));
  return looked && (name === city || name === state) && isPrivate(model, cube, mart, name);
}

function validate(checked: Checked) {
  const { model, cube, mart, location } = checked;
  const fields = Object.values(location).filter((name): name is string => typeof name === "string");
  if (new Set(fields.map((name) => name.toLowerCase())).size !== fields.length) {
    throw invalidInput("Use a distinct column for each location field.");
  }
  const missing = fields.filter((name) => !reviewed(checked, name));
  if (missing.length > 0) {
    throw unreviewed(cube.name, missing);
  }
  for (const name of fields) {
    if (name === location.zip && mart) {
      postalInput(mart, name);
    }
    if (isLookupOnly(checked, name)) {
      privateInput(model, cube, name);
    } else {
      checkGeoAccess(model, cube, mart, name);
    }
  }
}

/** A column with known facts, or one a dimension already shows. A ZIP or a coordinate needs facts. */
function reviewed({ cube, mart, location }: Checked, name: string) {
  const known = isKnown(mart, name);
  const { zip, latitude, longitude } = location;
  return known || (![zip, latitude, longitude].includes(name) && readsPlainly(cube, name));
}

/** SQL a person wrote, when it still reads the same inside brackets. */
function wrapped(cube: ModelCube, sql: string) {
  const last = sql.slice(sql.lastIndexOf("\n") + 1);
  if (sql.trimEnd().endsWith(";") || last.includes("--") || /[{}]/.test(sql)) {
    throw invalidInput(
      `The SQL of ${cube.name} ends in a semicolon or a comment, or holds braces, so the lookup can't be put around it. Take those out with cube.edit first.`,
    );
  }
  return `(${sql})`;
}

function sourceOf(cube: ModelCube, mart: Mart | undefined) {
  if (
    cube.sql_table !== undefined &&
    /^[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*$/.test(cube.sql_table)
  ) {
    return cube.sql_table;
  }
  if (cube.sql !== undefined && warehouseTable(cube) !== undefined) {
    return `(${cube.sql})`;
  }
  if (cube.sql !== undefined && mart !== undefined && lookupsIn(cube) === undefined) {
    return wrapped(cube, cube.sql);
  }
  throw invalidInput(
    "Matching needs a cube on a table, or on SQL whose location columns are recorded with cube.review. A cube with lookups can't be matched.",
  );
}

function matching(cube: ModelCube) {
  if (!Value.Check(MatchMeta, cube.meta)) {
    return undefined;
  }
  const match = cube.meta.us_match;
  const sql = cube.sql ?? "";
  if (hashOf(sql) !== match.sql_hash) {
    throw new CommandError(
      "conflict",
      "The US lookup was edited. Review it before changing its joins.",
    );
  }
  return {
    match,
    levels: match.levels ?? ["metro"],
    from: sql.slice(match.source_start, match.source_start + match.source_length),
  };
}

function checkReference(other: Located) {
  const target = other.cube.name;
  if (
    !isGeography(target) ||
    !(target === "geo" ? isBuiltinMetro(other.text) : other.text === geoCubeText(target))
  ) {
    throw invalidInput(
      "Automatic matching requires Dipper's built-in geo reference. Keep custom geo joins explicit.",
    );
  }
}

/** The mart the cube was on, which its new SQL no longer says. SQL of its own may name none. */
function martMetadata(cube: ModelCube, mart: Mart | undefined) {
  const name = martNameOf(cube) ?? (warehouseTable(cube) === undefined ? undefined : mart?.name);
  return name === undefined ? {} : { mart: name };
}

function lookupText(
  home: Located,
  warehouse: Warehouse,
  location: USLocation,
  mart: Mart | undefined,
  level: string,
) {
  const { cube } = home;
  const existing = matching(cube);
  const from = existing?.from ?? sourceOf(cube, mart);
  const sql = usLocationSql({ warehouse, from, location }, existing ? cube.sql : undefined);
  if (existing && sql !== cube.sql) {
    throw invalidInput(
      "Use the same location columns and lookup version for every automatic geography join.",
    );
  }
  return editCube(home.text, cube.name, {
    own: { sql_table: undefined, sql },
    meta: {
      ...martMetadata(cube, mart),
      us_match: {
        version: 2,
        levels: [...(existing?.levels ?? []), level],
        sql_hash: hashOf(sql),
        source_start: sql.indexOf(`FROM ${from} f`) + 5,
        source_length: from.length,
        table: existing?.match.table ?? cube.sql_table !== undefined,
      },
    },
  });
}

// The place key is null when a normalized name occurs twice in its state.
// Unlike a postal crosswalk this is an ordinary join. It needs no source wrapper.
function namedJoin(
  warehouse: Warehouse | undefined,
  location: USLocation,
  level: "state" | "city",
) {
  const { city, state, country } = location;
  if (
    state === undefined ||
    location.zip !== undefined ||
    (city === undefined && level === "city")
  ) {
    throw invalidInput("Use a city and state for geo_cities, never a postal area or a point.");
  }
  const value = (field: string) => `NULLIF(UPPER(TRIM(CAST({CUBE}.${field} AS VARCHAR))), '')`;
  const region = stateCodeSql(value(state));
  const key =
    city === undefined ? region : `(${region} || ':' || ${cityKeySql(value(city), warehouse)})`;
  const scoped =
    country === undefined ? key : `CASE WHEN ${countrySql(value(country))}='US' THEN ${key} END`;
  return `${scoped} = ${level === "state" ? "{geo_states}.state_code" : "{geo_cities}.city_key"}`;
}

function stateOnly({ state, city }: USLocation) {
  return state !== undefined && city === undefined;
}

function validateSource(
  model: readonly Located[],
  cube: ModelCube,
  mart: Mart | undefined,
  location: USLocation,
  target: string,
) {
  if (cube.extends !== undefined) {
    throw invalidInput(
      `${cube.name} extends another cube, so Dipper can't tell what its columns hold. Match the cube it extends instead.`,
    );
  }
  checkKeys(location, target);
  validate({ model, cube, mart, location, target });
}

export function locationJoin(
  warehouse: Warehouse | undefined,
  model: readonly Located[],
  home: Located,
  other: Located,
  mart: Mart | undefined,
  input: USLocation,
): { text: string; coverageMeasure?: string; direct?: string } {
  const { cube } = home;
  checkReference(other);
  const location = resolveFields(cube, mart, input);
  const level = matchLevel(other.cube.name);
  const dimension = `${level}_match`;
  validateSource(model, cube, mart, location, other.cube.name);
  const measure = cube.measures?.find(
    (m) => m.type === "count" && m.public !== false && !isPersonal(m.meta),
  );
  const coverage = measure ? { coverageMeasure: `${cube.name}.${measure.name}` } : {};
  if (level === "city" || (level === "state" && stateOnly(location))) {
    return { text: home.text, ...coverage, direct: namedJoin(warehouse, location, level) };
  }
  if (
    membersOf(cube).some((m) => m.name === dimension) ||
    mart?.columns.some((c) => c.name.toLowerCase().startsWith("dipper_")) === true
  ) {
    throw invalidInput(
      `Matching needs the ${dimension} dimension name and the dipper_ column prefix to be free.`,
    );
  }
  const edited = lookupText(home, warehouse ?? "duckdb", location, mart, level);
  const matched = addMember(
    edited,
    { cube: cube.name, list: "dimensions" },
    {
      name: dimension,
      title: { metro: "Metro match", state: "State match", county: "County match" }[level],
      type: "string",
      sql: `dipper_${dimension}`,
      description: `How the US location matched, or why it is excluded from ${level} comparisons.`,
    },
  );
  return { text: listMember(matched, cube, dimension), ...coverage };
}

const MatchMeta = Type.Object({
  us_match: Type.Object({
    sql_hash: Type.String(),
    source_start: Type.Integer({ minimum: 5 }),
    source_length: Type.Integer({ minimum: 1 }),
    table: Type.Boolean(),
    levels: Type.Optional(Type.Array(Type.String())),
  }),
});

/** The file without the match status, in the cube's dimensions or its access policy. */
function withoutStatus(text: string, cube: ModelCube, status: string): string {
  const { access_policy: now = [] } = cube;
  const { access_policy: next = [] } = withoutMember(cube, "dimensions", status);
  const dropped = dropDimension(text, cube.name, status);
  return isDeepStrictEqual(next, now) ? dropped : editPolicy(dropped, cube.name, next);
}

/** Remove only the unchanged wrapper we installed. The original warehouse
 * projection (including any row filter) stays in the SQL, not public metadata. */
export async function removeMatching(
  context: Context,
  model: readonly Located[],
  home: Located,
  text: string,
  target: string,
): Promise<string> {
  const { cube } = home;
  const current = matching(cube);
  const level = matchLevel(target);
  if (current === undefined || !current.levels.includes(level)) {
    return text;
  }
  const { match, from: source, levels } = current;
  const status = `${level}_match`;
  const dimension = cube.dimensions?.find((m) => m.name === status);
  if (dimension?.sql !== `dipper_${status}`) {
    throw new CommandError(
      "conflict",
      `The ${level} lookup was edited. Review it before removing this join.`,
    );
  }
  const name = `${cube.name}.${status}`;
  const uses = [...(await usesOf(context, model, name)), ...joinsNaming(model, name, model)];
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `${name} is used by ${uses.join(", ")}. Remove those uses first.`,
    );
  }
  const stripped = withoutStatus(text, cube, status);
  if (levels.length > 1) {
    return editCube(stripped, cube.name, {
      own: {},
      meta: { us_match: { ...match, version: 2, levels: levels.filter((l) => l !== level) } },
    });
  }
  const original = match.table
    ? { sql_table: source, sql: undefined }
    : { sql: source.slice(1, -1) };
  return editCube(stripped, cube.name, {
    own: original,
    meta: { us_match: undefined, ...(match.table ? { mart: undefined } : {}) },
  });
}

async function namedCounts(
  context: Context,
  cube: CubeConnection,
  measure: string,
  target: string,
) {
  const city = target === "geo_cities";
  const member = city ? "geo_cities.city_code" : "geo_states.state_code";
  const matched = city ? "City and state" : "State";
  const counts = [];
  for (const operator of ["set", "notSet"] as const) {
    const { rows } = await loadQuery(
      cube,
      requestFor(context, {
        measures: [measure],
        filters: [{ member, operator }],
      }),
    );
    const count = rows[0]?.[measure] ?? 0;
    if (typeof count !== "number") {
      throw new CommandError("upstream", "Cube did not count geographic matches.");
    }
    counts.push({ status: operator === "set" ? matched : "Unmatched", count });
  }
  return counts;
}

export async function matchCounts(
  context: Context,
  cube: CubeConnection,
  name: string,
  measure: string,
  target: string,
  direct: boolean,
): Promise<{ status: string; count: number }[]> {
  if (direct) {
    return namedCounts(context, cube, measure, target);
  }
  const status = `${name}.${matchLevel(target)}_match`;
  const { rows, truncated } = await loadQuery(
    cube,
    requestFor(context, { measures: [measure], dimensions: [status] }),
  );
  if (truncated) {
    throw new CommandError("upstream", "Cube did not return complete coverage.");
  }
  return rows.map((row) => {
    const label = row[status],
      count = row[measure];
    if (typeof label !== "string" || typeof count !== "number") {
      throw new CommandError("upstream", "Cube did not count location matches.");
    }
    return { status: label, count };
  });
}
