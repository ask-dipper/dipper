import { readFileSync } from "node:fs";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { unreviewed } from "../model/column-facts.ts";
import { membersOf, type Located, type ModelCube } from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { isKnown, peersAround } from "../model/reads.ts";
import { peersFlag, peersShow, readersOf } from "../model/visibility.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { withoutAddedIds } from "../model/subject-ids.ts";
import { repoText } from "../repo/files.ts";

const GEOGRAPHIES = {
  geo: { level: "metro", key: "metro_code" },
  geo_states: { level: "state", key: "state_code" },
  geo_counties: { level: "county", key: "county_code" },
  geo_cities: { level: "city", key: "city_code" },
} as const;
type Geography = keyof typeof GEOGRAPHIES;
type Level = (typeof GEOGRAPHIES)[Geography]["level"];

export function isGeography(name: string): name is Geography {
  return Object.hasOwn(GEOGRAPHIES, name);
}

export function geographyKey(name: Geography): string {
  return GEOGRAPHIES[name].key;
}

export function matchLevel(target: string): Level {
  return isGeography(target) ? GEOGRAPHIES[target].level : "metro";
}

/** Pinned, public reference SQL. Works on read-only warehouses, without a load or API key. */
export function geoCubeText(name: Geography = "geo"): string {
  const text = readFileSync(new URL(`./${name}.yml`, import.meta.url), "utf8");
  if (name !== "geo_cities") {
    return text;
  }
  const blocks = Array.from({ length: 5 }, (_, i) => {
    const rows = readFileSync(
      new URL(`./us-places-${String(i)}.sql`, import.meta.url),
      "utf8",
    ).trim();
    return `SELECT * FROM (VALUES\n${rows}\n) AS places(city_code, city, state_code, city_key)`;
  });
  return text.replace("@places@", () => blocks.join("\nUNION ALL\n").replaceAll("\n", "\n      "));
}

// The original untagged 2024 release remains usable without rewriting client files.
// Check the actual content, never just the metadata a client can edit.
const ORIGINAL_METROS = "a8af63930bea453f5aba5f0ef8b80ab74b986a4856813d65de20efe7823fdeb4";
/** Whether the file is the shipped reference. Installing it adds member IDs, which don't count. */
export function isBuiltinReference(name: Geography, text: string): boolean {
  const shipped = withoutAddedIds(text);
  return shipped === geoCubeText(name) || (name === "geo" && hashOf(shipped) === ORIGINAL_METROS);
}

// app.check uses the same release as the map, even for datasets on a client's own model.
let codes: Set<string> | undefined;
export function metroCodes(): ReadonlySet<string> {
  codes ??= new Set([...geoCubeText().matchAll(/\('(\d{5})',/g)].map((match) => match[1] ?? ""));
  return codes;
}

export function areaCodes(level: Level): ReadonlySet<string> {
  if (level === "metro") {
    return metroCodes();
  }
  const names = { state: "geo_states", county: "geo_counties", city: "geo_cities" } as const;
  const text = geoCubeText(names[level]);
  return new Set([...text.matchAll(/\('([A-Z]{2}|\d{5}|\d{7})',/g)].map((match) => match[1] ?? ""));
}

// Grouping measures by a geography exposes the source key even if the source
// dimension itself is masked or hidden. Check the column before running a draft.
export function checkGeoAccess(
  model: readonly Located[],
  home: ModelCube,
  mart: Mart | undefined,
  column: string,
): void {
  const peers = peersAround(model, home);
  const name = column.toLowerCase();
  const readers = new Set(readersOf(home, column));
  const matching = membersOf(home).filter(
    (m) => readers.has(m.name) || m.name.toLowerCase() === name,
  );
  const facts = mart?.columns.find((c) => c.name.toLowerCase() === name);
  if (facts?.pii === true || matching.some((m) => isPersonal(m.meta)) || peersFlag(peers, column)) {
    throw new CommandError(
      "forbidden",
      `${home.name}.${column} is marked as personal data. Join on a non-personal geographic code, never on a postal code.`,
    );
  }
  const groups = home.access_policy?.map((entry) => entry.group) ?? [EVERYONE];
  const allowed = groups.every(
    (group) =>
      group !== undefined &&
      peersShow(peers, group, column) &&
      matching.every((m) => m.public !== false && sees(home, group, m.name)),
  );
  if (!allowed || home.extends !== undefined) {
    throw new CommandError(
      "forbidden",
      `Joining geo could expose ${home.name}.${column} to people who cannot see it. Use a geographic code visible to every group that can read this cube.`,
    );
  }
  mustBeKnown(home, isKnown(mart, column), column);
}

/** Throws for a column nobody has described, reviewed, or already shown people. */
function mustBeKnown(home: ModelCube, known: boolean, column: string): void {
  if (!known && !readsPlainly(home, column)) {
    throw unreviewed(home.name, [column]);
  }
}

/** Whether a dimension people already query shows the column as it is, unflagged. */
export const readsPlainly = (cube: ModelCube, column: string): boolean =>
  cube.dimensions?.some(
    ({ sql, meta, public: open }) =>
      open !== false && !isPersonal(meta) && (sql === column || sql === `{CUBE}.${column}`),
  ) === true;

/** Never replace a client's own geography or commandeer a file that defines other cubes. */
export async function missingGeoCube(
  repoDir: string,
  model: readonly Located[],
  name: Geography,
): Promise<DraftFile | undefined> {
  const file = `model/cubes/${name}.yml`;
  if (
    model.some(({ cube }) => cube.name === name) ||
    (await repoText(repoDir, file)) !== undefined
  ) {
    return undefined;
  }
  return { file, text: geoCubeText(name) };
}
