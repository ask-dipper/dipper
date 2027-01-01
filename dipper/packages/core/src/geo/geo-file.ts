import { readFileSync } from "node:fs";
import { GEOGRAPHIES } from "@dipper/contracts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { unreviewed } from "../model/column-facts.ts";
import { membersOf, type Located, type ModelCube } from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { isKnown, peersAround } from "../model/reads.ts";
import { peersFlag, peersShow, readersOf } from "../model/visibility.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { repoText } from "../repo/files.ts";
import { referenceRows } from "./reference-rows.ts";

type Geography = keyof typeof GEOGRAPHIES;
type Level = (typeof GEOGRAPHIES)[Geography]["level"];

export function isGeography(name: string): name is Geography {
  return Object.hasOwn(GEOGRAPHIES, name);
}

export function matchLevel(target: string): Level {
  return isGeography(target) ? GEOGRAPHIES[target].level : "metro";
}

function cityBlocks(): string[] {
  return Array.from({ length: 5 }, (_, i) =>
    referenceRows(new URL(`./us-places-${String(i)}.sql.gz`, import.meta.url)),
  );
}

/** Pinned, public reference SQL. Works on read-only warehouses, without a load or API key. */
export function geoCubeText(name: Geography = "geo"): string {
  const text = readFileSync(new URL(`./${name}.yml`, import.meta.url), "utf8");
  if (name !== "geo_cities") {
    return text;
  }
  const blocks = cityBlocks().map(
    (rows) => `SELECT * FROM (VALUES\n${rows}\n) AS places(city_code, city, state_code, city_key)`,
  );
  return text.replace("@places@", () => blocks.join("\nUNION ALL\n").replaceAll("\n", "\n      "));
}

// The original untagged 2024 release remains usable without rewriting client files.
// Check the actual content, never just the metadata a client can edit.
const ORIGINAL_METROS = "a8af63930bea453f5aba5f0ef8b80ab74b986a4856813d65de20efe7823fdeb4";
/** What older installs added to each member, a permanent ID of its own. */
const ADDED_IDS = /^ +meta:\n +subject_id: [0-9a-f-]{36}\n/gmu;

/** Whether the file is the shipped reference, whatever IDs an older install added. */
export function isBuiltinReference(name: Geography, text: string): boolean {
  // The SQL, which comes before the members, can hold anything.
  const members = text.search(/^ {4}dimensions:/mu);
  const shipped = text.slice(0, members) + text.slice(members).replaceAll(ADDED_IDS, "");
  return shipped === geoCubeText(name) || (name === "geo" && hashOf(shipped) === ORIGINAL_METROS);
}

// Only the pinned reference files shipped with Dipper, never a client's model.
const codes = new Map<Level, ReadonlySet<string>>();

export function areaCodes(level: Level): ReadonlySet<string> {
  const known = codes.get(level);
  if (known) {
    return known;
  }
  const name = Object.keys(GEOGRAPHIES)
    .filter(isGeography)
    .find((cube) => GEOGRAPHIES[cube].level === level);
  if (!name) {
    throw new Error(`Missing reference cube for ${level}.`);
  }
  // The city codes are in the five SQL files. Don't build the full cube just to read them.
  const blocks = name === "geo_cities" ? cityBlocks() : [geoCubeText(name)];
  const found = new Set<string>();
  for (const sql of blocks) {
    for (const [, code] of sql.matchAll(/\('([A-Z]{2}|\d{5}|\d{7})',/g)) {
      if (code !== undefined) {
        found.add(code);
      }
    }
  }
  codes.set(level, found);
  return found;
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
