// Field names suggest a preview, not a write. Do not inspect sample values or
// pair fields from different addresses just because each looks geographic.
import { invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import type { ModelCube } from "../model/model.ts";
import type { USLocation } from "./join-schema.ts";

// The guards on a location join test a column's name by the same patterns.
export const ZIP = /(?:^|_)(?:zip|postal)(?:_?code)?$/i;
export const LATITUDE = /(?:^|_)(?:latitude|lat)$/i;
export const LONGITUDE = /(?:^|_)(?:longitude|lon|lng|long)$/i;

const roles: readonly [keyof USLocation, RegExp][] = [
  ["country", /(?:^|_)country(?:_code)?$/i],
  ["state", /(?:^|_)(?:state|province|region)(?:_code|_name|_fips)?$/i],
  ["city", /(?:^|_)(?:city|town|locality)(?:_name)?$/i],
  ["county_fips", /(?:^|_)county_(?:fips|code)$/i],
  ["zip", ZIP],
  ["latitude", LATITUDE],
  ["longitude", LONGITUDE],
];

function plainColumn(cube: ModelCube, name: string) {
  const source = cube.dimensions?.find((m) => m.name === name)?.sql;
  return source?.match(/^(?:\{CUBE\}\.)?([A-Za-z_][A-Za-z_0-9]*)$/)?.[1];
}

export function resolveFields(
  cube: ModelCube,
  mart: Mart | undefined,
  location: USLocation,
): USLocation {
  const fields: Partial<Record<keyof USLocation, string>> = {};
  for (const [role] of roles) {
    const name = location[role];
    if (name !== undefined) {
      fields[role] =
        mart?.columns.some((c) => c.name === name) === true
          ? name
          : (plainColumn(cube, name) ?? name);
    }
  }
  return fields;
}

function requiredChoice(): never {
  throw invalidInput(
    "No single safe location is clear. Specify us_location with the intended fields and country, or name an explicit code column. Never combine different addresses. A column nobody has reviewed is never suggested: record it with cube.review.",
  );
}
function candidates(cube: ModelCube, mart: Mart | undefined) {
  const found = new Map<keyof USLocation, { name: string; prefix: string; normalized: string }[]>();
  const columns = new Set(mart?.columns.map((c) => c.name));
  const names = new Set([...columns, ...(cube.dimensions ?? []).map((m) => m.name)]);
  for (const name of names) {
    const source = columns.has(name) ? name : plainColumn(cube, name);
    if (source === undefined) {
      continue;
    }
    const normalized = name.replaceAll(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase();
    for (const [role, pattern] of roles) {
      const match = pattern.exec(normalized);
      if (match) {
        const list = found.get(role) ?? [];
        // One candidate per underlying source, including its dimension aliases.
        if (!list.some((field) => field.name === source)) {
          list.push({ name: source, prefix: normalized.slice(0, match.index), normalized });
          found.set(role, list);
        }
      }
    }
  }
  return found;
}

function pick(fields: ReturnType<typeof candidates>, role: keyof USLocation, prefix?: string) {
  const all = fields.get(role) ?? [];
  const choices = prefix === undefined ? all : all.filter((c) => c.prefix === prefix);
  // Shopify supplies shipping_region and shipping_region_code together.
  // Only prefer a code over its own matching name, never over another address.
  const names = new Set(choices.map((c) => c.normalized));
  const [one, ...more] = choices.filter(
    (c) => !names.has(`${c.normalized.replace(/_name$/, "")}_code`),
  );
  if (more.length > 0) {
    requiredChoice();
  }
  return one;
}

export function suggestLocation(
  cube: ModelCube,
  mart: Mart | undefined,
  target: string,
): USLocation {
  const fields = candidates(cube, mart);
  const state = target === "geo_states" ? pick(fields, "state") : undefined;
  if (state) {
    return { state: state.name, country: countryFor(fields, state.prefix) };
  }
  if (target !== "geo_cities") {
    const county = pick(fields, "county_fips");
    if (county) {
      return { county_fips: county.name, country: countryFor(fields, county.prefix) };
    }
  }
  return address(fields, target);
}

function countryFor(fields: ReturnType<typeof candidates>, prefix: string) {
  const country = pick(fields, "country", prefix) ?? pick(fields, "country", "");
  return country?.name ?? requiredChoice();
}

function address(fields: ReturnType<typeof candidates>, target: string): USLocation {
  const city = pick(fields, "city");
  const zip = target === "geo_cities" ? undefined : pick(fields, "zip");
  if (city && zip && city.prefix !== zip.prefix) {
    requiredChoice();
  }
  const prefix = (city ?? zip)?.prefix;
  if (prefix === undefined) {
    return target === "geo_cities" ? requiredChoice() : coordinates(fields);
  }
  return postal(fields, prefix, city, zip);
}
function postal(
  fields: ReturnType<typeof candidates>,
  prefix: string,
  city: ReturnType<typeof pick>,
  zip: ReturnType<typeof pick>,
): USLocation {
  const state = pick(fields, "state", prefix);
  if (zip === undefined && (city === undefined || !state)) {
    requiredChoice();
  }
  return {
    country: countryFor(fields, prefix),
    ...(city !== undefined && state ? { city: city.name, state: state.name } : {}),
    ...(zip !== undefined ? { zip: zip.name } : {}),
  };
}

function coordinates(fields: ReturnType<typeof candidates>): USLocation {
  const lat = pick(fields, "latitude");
  const lng = pick(fields, "longitude");
  if (!lat || !lng || lat.prefix !== lng.prefix) {
    requiredChoice();
  }
  const country = pick(fields, "country", lat.prefix) ?? pick(fields, "country", "");
  return { latitude: lat.name, longitude: lng.name, ...(country ? { country: country.name } : {}) };
}
