// Resolve independent levels in one warehouse query. No address members.
import { readFileSync } from "node:fs";
import type { Warehouse } from "../cube/client.ts";
import { geoCubeText } from "./geo-file.ts";
import { pointSql } from "./us-points.ts";
import { quotedName } from "../warehouse/sql-text.ts";

export interface USLocation {
  readonly country?: string;
  readonly latitude?: string;
  readonly longitude?: string;
  readonly state?: string;
  readonly city?: string;
  readonly zip?: string;
  readonly county_fips?: string;
}

interface Source {
  readonly warehouse: Warehouse;
  readonly location: USLocation;
  readonly from: string;
}

function reference(kind: "cities" | "zips", warehouse: Warehouse) {
  const groups = readFileSync(new URL(`./us-${kind}.sql`, import.meta.url), "utf8").trim();
  const split =
    warehouse === "snowflake"
      ? "LATERAL SPLIT_TO_TABLE(g.tokens, ';') t"
      : "UNNEST(string_split(g.tokens, ';')) AS t(value)";
  return `${kind} AS (
    SELECT g.states, g.options, g.counties, t.value AS token
    FROM (VALUES
${groups}
    ) AS g(states, options, counties, tokens), ${split}
  )`;
}

export function stateCodeSql(value: string): string {
  const names = [...geoCubeText("geo_states").matchAll(/\('([A-Z]{2})', '(\d{2})', '([^']+)',/g)];
  const cases = names.map(
    ([, code = "", fips = "", name = ""]) =>
      `WHEN '${name.toUpperCase()}' THEN '${code}' WHEN '${fips}' THEN '${code}' WHEN '${code}' THEN '${code}'`,
  );
  return `CASE ${value} ${cases.join(" ")} END`;
}
export function countrySql(value: string): string {
  return `CASE WHEN ${value} IN ('US','USA','UNITED STATES','UNITED STATES OF AMERICA') THEN 'US' ELSE ${value} END`;
}

function normalizedField(warehouse: Warehouse) {
  const field = (column: string) =>
    `f.${quotedName(warehouse === "snowflake" ? column.toUpperCase() : column)}`;
  return (column: string | undefined) =>
    column === undefined
      ? "CAST(NULL AS VARCHAR)"
      : `NULLIF(UPPER(TRIM(CAST(${field(column)} AS VARCHAR))), '')`;
}

function nation({ warehouse, location }: Source) {
  return location.country === undefined
    ? "'US'"
    : countrySql(normalizedField(warehouse)(location.country));
}

// Match scripts/us_markets.py: keep word boundaries instead of fusing distinct names.
export function cityKeySql(value: string, warehouse: Warehouse | undefined): string {
  return `TRIM(REGEXP_REPLACE(${value}, '[^A-Z0-9]+', ' '${warehouse === "snowflake" ? "" : ", 'g'"}))`;
}

function candidates(source: Source) {
  const { warehouse, location, from } = source;
  const normalized = normalizedField(warehouse);
  const state = stateCodeSql(normalized(location.state));
  const city = cityKeySql(normalized(location.city), warehouse);
  const zip = normalized(location.zip);
  const regex = warehouse === "snowflake" ? "REGEXP_LIKE" : "regexp_full_match";
  // Missing leading zeros are indistinguishable from incomplete ZIPs. Never pad.
  const zip5 = `CASE WHEN ${regex}(${zip}, '[0-9][0-9][0-9][0-9][0-9](-?[0-9][0-9][0-9][0-9])?') THEN LEFT(${zip},5) END`;
  const hasCity = location.city !== undefined;
  const hasZip = location.zip !== undefined;
  const empty = "CAST(NULL AS VARCHAR)";
  return `dipper_candidates AS (
    SELECT f.*, ${nation(source)} AS dipper_country, ${state} AS dipper_state,
      ${hasCity ? "c.counties" : empty} AS dipper_city_counties,
      ${hasZip ? "z.counties" : empty} AS dipper_zip_counties,
      ${hasCity ? "c.options" : empty} AS dipper_cities,
      ${hasZip ? "z.options" : empty} AS dipper_zips, ${hasZip ? "z.states" : empty} AS dipper_states
    FROM ${from} f
    ${hasCity ? `LEFT JOIN cities c ON c.states = ${state} AND c.token = ${city}` : ""}
    ${hasZip ? `LEFT JOIN zips z ON z.token = ${zip5}` : ""}
  )`;
}

// Neither a dominant county nor a majority of the land is evidence of a unique
// result. Only intersect the two candidate sets when both keys are recognized.
function intersect(warehouse: Warehouse, zip: string, city: string) {
  const overlap =
    warehouse === "snowflake"
      ? `ARRAY_TO_STRING(ARRAY_INTERSECTION(SPLIT(${zip},'|'),SPLIT(${city},'|')), '|')`
      : `array_to_string(list_intersect(string_split(${zip},'|'),string_split(${city},'|')), '|')`;
  return `CASE
      WHEN dipper_states IS NOT NULL AND dipper_state IS NOT NULL
        AND NOT CONTAINS('|' || dipper_states || '|', '|' || dipper_state || '|') THEN ''
      WHEN ${zip} IS NULL THEN ${city}
      WHEN ${city} IS NULL OR ${zip} = ${city} THEN ${zip}
      ELSE COALESCE(${overlap}, '') END`;
}

const levels = ["metro", "state", "county"];
function outcome(level: string) {
  const options = `dipper_${level}_options`;
  const zip =
    level === "county"
      ? "dipper_zip_counties"
      : level === "state"
        ? "dipper_states"
        : "dipper_zips";
  const stateSource =
    level === "state"
      ? `
      WHEN dipper_states IS NULL AND dipper_cities IS NULL THEN 'State'
      WHEN CONTAINS(dipper_states,'|') THEN 'ZIP and state'`
      : "";
  return `CASE
      WHEN dipper_country IS NULL THEN 'Missing country'
      WHEN dipper_country <> 'US' THEN 'Outside US'
      WHEN ${options} IS NULL THEN 'Unmatched'
      WHEN ${options} = '' THEN 'Conflicting'
      WHEN CONTAINS(${options},'|') THEN 'Ambiguous'
      WHEN ${options} = '0' THEN 'Outside metro'${stateSource}
      WHEN ${zip} IS NULL THEN 'City and state'
      WHEN CONTAINS(${zip},'|') THEN 'ZIP and city'
      ELSE 'ZIP' END AS dipper_${level}_match`;
}

function resolution(warehouse: Warehouse) {
  return `dipper_matches AS (
    SELECT *, ${intersect(warehouse, "dipper_zips", "dipper_cities")} AS dipper_metro_options,
      ${intersect(warehouse, "dipper_zip_counties", "dipper_city_counties")} AS dipper_county_options,
      ${intersect(warehouse, "dipper_states", "dipper_state")} AS dipper_state_options
    FROM dipper_candidates
  ),
  dipper_outcomes AS (
    SELECT *, ${levels.map(outcome).join(",\n      ")}
    FROM dipper_matches
  )`;
}

function administrative(source: Source) {
  const { location, warehouse, from } = source;
  const normalized = normalizedField(warehouse);
  const county = location.county_fips;
  const lookup =
    county === undefined
      ? ""
      : `LEFT JOIN (VALUES
${readFileSync(new URL("./us-fips.sql", import.meta.url), "utf8").trim()}
  ) a(fips,abbr,metro) ON a.fips=${normalized(county)}`;
  const keys =
    county === undefined
      ? [["state", stateCodeSql(normalized(location.state))] as const]
      : ([
          ["state", "a.abbr"],
          ["county", "a.fips"],
          ["metro", "a.metro"],
        ] as const);
  const country = nation(source);
  const columns = keys.map(
    ([
      level,
      key,
    ]) => `CASE WHEN ${country}='US' THEN NULLIF(${key},'0') END AS dipper_${level}_code,
    CASE WHEN ${country} IS NULL THEN 'Missing country'
      WHEN ${country}<>'US' THEN 'Outside US'
      WHEN ${key} IS NULL THEN 'Unmatched'
      WHEN ${key}='0' THEN 'Outside metro'
      ELSE '${county === undefined ? "State" : "County FIPS"}' END AS dipper_${level}_match`,
  );
  return `SELECT f.*, ${columns.join(",\n    ")} FROM ${from} f ${lookup}`;
}

/** Each referenced token occurs once; neither left join can drop or multiply a fact. */
export function usLocationSql(source: Source, installedSql?: string): string {
  const { latitude, longitude } = source.location;
  if (latitude !== undefined && longitude !== undefined) {
    return pointSql(
      source.warehouse,
      source.from,
      { latitude, longitude },
      nation(source),
      installedSql,
    );
  }
  if (
    source.location.county_fips !== undefined ||
    (source.location.city === undefined && source.location.zip === undefined)
  ) {
    return administrative(source);
  }
  const parts = [];
  if (source.location.city !== undefined) {
    parts.push(reference("cities", source.warehouse));
  }
  if (source.location.zip !== undefined) {
    parts.push(reference("zips", source.warehouse));
  }
  parts.push(candidates(source), resolution(source.warehouse));
  const codes = levels.map(
    (level) =>
      `CASE WHEN dipper_${level}_match IN ('ZIP','ZIP and city','City and state','State','ZIP and state') THEN dipper_${level}_options END AS dipper_${level}_code`,
  );
  return `WITH ${parts.join(",\n  ")}
  SELECT * EXCLUDE (dipper_country, dipper_state, dipper_cities, dipper_zips, dipper_states, dipper_zip_counties, dipper_city_counties, dipper_metro_options, dipper_state_options, dipper_county_options),
    ${codes.join(",\n    ")}
  FROM dipper_outcomes`;
}
