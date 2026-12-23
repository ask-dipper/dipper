// One shared reference matcher for cube members across cube rename, member rename, and usage
// checks: full names (cube.member), granularity keys (cube.member.<granularity>), same-cube model
// SQL ({member} and CUBE.member), and flat derived-SQL column names (cube_member[_granularity]).
import { isMap, isScalar, parseDocument, type Scalar } from "yaml";
import { GRANULARITIES } from "../cube/schema.ts";
import { pieceAt } from "@dipper/contracts";
import { membersOf, type Located, type ModelCube, type ModelMember } from "./model.ts";
import { applySplices, type Splice } from "./write.ts";

/** One member to match or rename across the model, client repo files, and stores. */
export interface MemberTarget {
  readonly cube: string;
  readonly member: string;
  /**
   * Granularities valid on this member (such as `week`, `week_sunday`). Empty for non-time
   * members; defaults to `GRANULARITIES` when omitted.
   */
  readonly granularities?: readonly string[];
}

/** A whole cube to match or rename across the model, client repo files, and stores. */
export interface CubeTarget {
  readonly cube: string;
  /** The cube's members when known; omitted when checking a Cube view or unknown cube. */
  readonly members?: readonly ModelMember[];
}

const EMPTY_SET: ReadonlySet<string> = new Set();

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Granularities sorted longest-first so regex alternations match `week_sunday` before `week`. */
function sortedGranularities(granularities: readonly string[]): string[] {
  return [...new Set(granularities)].toSorted((a, b) => b.length - a.length);
}

/** The granularities valid on a model member: all standard + custom for time dimensions, else none. */
export function granularitiesOf(member: ModelMember | undefined): readonly string[] {
  if (member === undefined) {
    return GRANULARITIES;
  }
  if (member.type !== "time") {
    return [];
  }
  const custom = (member.granularities ?? []).map(({ name }) => name);
  return sortedGranularities([...GRANULARITIES, ...custom]);
}

/**
 * Every member of a cube, including any inherited through `extends`. Returns `undefined` when an
 * `extends` parent isn't in `model`, so callers fall back to prefix matching.
 */
export function allMembersOf(
  model: readonly Located[],
  cube: ModelCube,
): ModelMember[] | undefined {
  const byName = new Map(model.map((each) => [each.cube.name, each.cube]));
  const seen = new Set<string>();
  const members = new Map<string, ModelMember>();
  let current: ModelCube | undefined = cube;
  while (current !== undefined && !seen.has(current.name)) {
    seen.add(current.name);
    for (const member of membersOf(current)) {
      if (!members.has(member.name)) {
        members.set(member.name, member);
      }
    }
    if (current.extends === undefined) {
      return [...members.values()];
    }
    current = byName.get(current.extends);
  }
  return undefined;
}

function granularitySuffix(granularities: readonly string[], separator: "." | "_"): string {
  const sorted = sortedGranularities(granularities);
  if (sorted.length === 0) {
    return "";
  }
  const sep = separator === "." ? String.raw`\.` : "_";
  return `(?:${sep}(?:${sorted.map(escapeRegex).join("|")}))?`;
}

/** Matches `cube.member` as a whole word, allowing an optional `.<granularity>` suffix. */
function dottedMemberPattern(target: MemberTarget, flags = ""): RegExp {
  const cube = escapeRegex(target.cube);
  const member = escapeRegex(target.member);
  const suffix = granularitySuffix(target.granularities ?? GRANULARITIES, ".");
  const end = suffix === "" ? String.raw`(?![\w.]*\w)` : String.raw`(?=${suffix}(?![\w.]*\w))`;
  return new RegExp(String.raw`(?<![\w.])${cube}\.${member}${end}`, flags);
}

/**
 * Matches `cube.` before any of the cube's members (with optional granularity), or any member of
 * an unknown cube/view when `members` is omitted.
 */
function dottedCubePattern(target: CubeTarget, flags = ""): RegExp {
  const cube = escapeRegex(target.cube);
  if (target.members === undefined) {
    // The member's first letter is looked at, not matched, so a rename doesn't replace it.
    return new RegExp(String.raw`(?<![\w.])${cube}\.(?=[A-Za-z_])`, flags);
  }
  if (target.members.length === 0) {
    return new RegExp("(?!)", flags);
  }
  const alts = [...target.members]
    .toSorted((a, b) => b.name.length - a.name.length)
    .map(
      (member) => `${escapeRegex(member.name)}${granularitySuffix(granularitiesOf(member), ".")}`,
    )
    .join("|");
  return new RegExp(String.raw`(?<![\w.])${cube}\.(?=(?:${alts})(?![\w.]*\w))`, flags);
}

/** Matches `{member}` in the same cube's SQL. */
export function ownBracedPattern(member: string, flags = ""): RegExp {
  return new RegExp(String.raw`\{${escapeRegex(member)}\}`, flags);
}

/** Matches `CUBE.member` (braced or unbraced) in the same cube's SQL, never `{CUBE}.member`. */
export function ownCubeDotPattern(member: string, flags = ""): RegExp {
  return new RegExp(String.raw`(?<![\w.])CUBE\.${escapeRegex(member)}(?!\w)`, flags);
}

/** Whether a Cube model SQL string references the member by full name, `{short}`, or `CUBE.short`. */
export function usesMemberInModelSql(
  sql: string,
  target: MemberTarget,
  sameCube: boolean,
): boolean {
  if (dottedMemberPattern(target).test(sql)) {
    return true;
  }
  if (!sameCube) {
    return false;
  }
  return ownBracedPattern(target.member).test(sql) || ownCubeDotPattern(target.member).test(sql);
}

/**
 * Flat DuckDB column names for one member, `cube_member` and `cube_member_<granularity>`, to their
 * new names. None where `source` is given and doesn't name the member.
 */
function flatNames(
  target: MemberTarget,
  toCube: string,
  toMember: string,
  source?: string,
): [string, string][] {
  if (source !== undefined && !dottedMemberPattern(target).test(source)) {
    return [];
  }
  const from = `${target.cube}_${target.member}`.toLowerCase();
  const to = `${toCube}_${toMember}`;
  const granularities = target.granularities ?? GRANULARITIES;
  return [
    [from, to],
    ...granularities.map((each): [string, string] => [
      `${from}_${each.toLowerCase()}`,
      `${to}_${each}`,
    ]),
  ];
}

/** Optional context for disambiguating flat column identifiers in plain DuckDB SQL. */
export interface SqlContext {
  /** Dataset table names to skip when scanning flat column identifiers. */
  readonly skip?: ReadonlySet<string>;
  /** Upstream query text (such as alert.query or draft datasets) to disambiguate colliding flat names. */
  readonly source?: string;
}

/** How a member's or a cube's name is found, and what takes its place in a rename. */
export interface Refs {
  /** The full name in any text. It is global, so look with `namesDotted`: `test` keeps its place. */
  readonly dotted: RegExp;
  readonly put: string;
  /** Flat DuckDB column names, lowercased, to their new names. `source` drops those it doesn't name. */
  readonly flat: (source?: string) => ReadonlyMap<string, string>;
}

/** How one member is found, and renamed to `toMember`. */
export function memberRefs(target: MemberTarget, toMember = target.member): Refs {
  return {
    dotted: dottedMemberPattern(target, "g"),
    put: `${target.cube}.${toMember}`,
    flat: (source) => new Map(flatNames(target, target.cube, toMember, source)),
  };
}

/** How any member of a cube is found, and moved to the cube's new name `toCube`. */
export function cubeRefs(target: CubeTarget, toCube = target.cube): Refs {
  const { cube, members = [] } = target;
  return {
    dotted: dottedCubePattern(target, "g"),
    put: `${toCube}.`,
    flat: (source) =>
      new Map(
        members.flatMap((each) => {
          const member = { cube, member: each.name, granularities: granularitiesOf(each) };
          return flatNames(member, toCube, each.name, source);
        }),
      ),
  };
}

/** Whether a text names it by its full name, such as orders.count. */
export const namesDotted = (text: string, { dotted }: Refs): boolean => text.search(dotted) !== -1;

/** Every name in a DuckDB SQL string, lowercased, outside its strings, comments, and parameters. */
function* namesIn(sql: string): Generator<{ name: string; at: number; end: number }> {
  let at = 0;
  while (at < sql.length) {
    const { name, end } = pieceAt(sql, at);
    if (name !== undefined) {
      yield { name: name.toLowerCase(), at, end };
    }
    at = end;
  }
}

/** Whether a DuckDB SQL string references any of the flat column names. */
function usesFlatSql(
  sql: string,
  names: ReadonlyMap<string, string>,
  skip: ReadonlySet<string> = EMPTY_SET,
): boolean {
  if (names.size === 0) {
    return false;
  }
  for (const { name } of namesIn(sql)) {
    if (!skip.has(name) && names.has(name)) {
      return true;
    }
  }
  return false;
}

/** Rewrites flat column names in a DuckDB SQL string. */
function rewriteFlatSql(
  sql: string,
  renames: ReadonlyMap<string, string>,
  skip: ReadonlySet<string> = EMPTY_SET,
): string {
  if (renames.size === 0) {
    return sql;
  }
  const splices: Splice[] = [];
  for (const { name, at, end } of namesIn(sql)) {
    const next = skip.has(name) ? undefined : renames.get(name);
    if (next !== undefined) {
      splices.push({ at, drop: end - at, text: sql[at] === '"' ? `"${next}"` : next });
    }
  }
  return applySplices(sql, splices);
}

interface DerivedEntry {
  readonly node: Scalar;
  /** Raw YAML text of the Cube datasets that transitively feed this derived dataset. */
  readonly upstreamText: string;
}

interface DerivedYamlSql {
  readonly entries: readonly DerivedEntry[];
  readonly datasets: ReadonlySet<string>;
}

function derivedSqlOf(pair: {
  readonly key: unknown;
  readonly value: unknown;
}): Scalar | undefined {
  if (!isMap(pair.value) || pair.value.get("source") !== "derived") {
    return undefined;
  }
  const sql = pair.value.get("sql", true);
  return isScalar(sql) && typeof sql.value === "string" ? sql : undefined;
}

function yamlDatasetsMap(text: string) {
  if (!text.includes("datasets:")) {
    return undefined;
  }
  const doc = parseDocument(text);
  const datasets = doc.errors.length === 0 ? doc.get("datasets", true) : undefined;
  return isMap(datasets) ? datasets : undefined;
}

/** The text of the datasets named in `sql`, for matching upstream dataset table names. */
function upstreamTextOf(sql: string, prior: ReadonlyMap<string, string>): string {
  const names = new Set([...namesIn(sql)].map(({ name }) => name));
  return [...names].flatMap((name) => prior.get(name) ?? []).join("\n");
}

/** A dataset's name, lowercased for DuckDB table matching. */
function keyOf({ key }: { readonly key: unknown }): string | undefined {
  return isScalar(key) && typeof key.value === "string" ? key.value.toLowerCase() : undefined;
}

function rawSliceOf(text: string, value: unknown): string {
  const range = isMap(value) ? value.range : undefined;
  return range ? text.slice(range[0], range[1]) : "";
}

/** Locates each derived dataset's `sql` scalar in an app YAML document, with its upstream Cube YAML. */
function derivedSqlInYaml(text: string): DerivedYamlSql {
  if (!text.includes("derived")) {
    return { entries: [], datasets: EMPTY_SET };
  }
  const datasets = yamlDatasetsMap(text);
  if (datasets === undefined) {
    return { entries: [], datasets: EMPTY_SET };
  }
  const prior = new Map<string, string>();
  const entries: DerivedEntry[] = [];
  for (const pair of datasets.items) {
    const key = keyOf(pair);
    const sql = derivedSqlOf(pair);
    const upstreamText =
      sql !== undefined && typeof sql.value === "string"
        ? upstreamTextOf(sql.value, prior)
        : rawSliceOf(text, pair.value);
    if (key !== undefined) {
      prior.set(key, upstreamText);
    }
    if (sql !== undefined) {
      entries.push({ node: sql, upstreamText });
    }
  }
  return { entries, datasets: new Set(prior.keys()) };
}

function spliceSlice(
  text: string,
  [start, end]: readonly [number, number],
  renames: ReadonlyMap<string, string>,
  skip: ReadonlySet<string>,
): Splice[] {
  const raw = text.slice(start, end);
  const rewritten = rewriteFlatSql(raw, renames, skip);
  return rewritten === raw ? [] : [{ at: start, drop: raw.length, text: rewritten }];
}

function spliceQuotedSql(
  node: Scalar,
  [start, valueEnd]: readonly [number, number],
  renames: ReadonlyMap<string, string>,
  skip: ReadonlySet<string>,
): Splice[] {
  if (typeof node.value !== "string") {
    return [];
  }
  const rewritten = rewriteFlatSql(node.value, renames, skip);
  if (rewritten === node.value) {
    return [];
  }
  const formatted =
    node.type === "QUOTE_DOUBLE"
      ? JSON.stringify(rewritten)
      : `'${rewritten.replaceAll("'", "''")}'`;
  return [{ at: start, drop: valueEnd - start, text: formatted }];
}

/** One splice rewriting a single YAML `sql` scalar in place, preserving its style and indentation. */
function spliceYamlSql(
  text: string,
  node: Scalar,
  renames: ReadonlyMap<string, string>,
  skip: ReadonlySet<string>,
): Splice[] {
  const range = node.range;
  if (!range || typeof node.value !== "string") {
    return [];
  }
  const [start, valueEnd] = range;
  if (node.type === "BLOCK_FOLDED" || node.type === "BLOCK_LITERAL") {
    const nl = text.indexOf("\n", start);
    return nl === -1 || nl >= valueEnd ? [] : spliceSlice(text, [nl + 1, valueEnd], renames, skip);
  }
  if (node.type === "QUOTE_DOUBLE" || node.type === "QUOTE_SINGLE") {
    return spliceQuotedSql(node, [start, valueEnd], renames, skip);
  }
  return spliceSlice(text, [start, valueEnd], renames, skip);
}

function rewriteDerivedYamlSql(
  text: string,
  renamesFor: (upstreamText: string) => ReadonlyMap<string, string>,
): string {
  const { entries, datasets } = derivedSqlInYaml(text);
  if (entries.length === 0) {
    return text;
  }
  const splices = entries.flatMap(({ node, upstreamText }) =>
    spliceYamlSql(text, node, renamesFor(upstreamText), datasets),
  );
  return applySplices(text, splices);
}

/** Every dataset name declared in an app YAML document, lowercased for DuckDB table matching. */
export function datasetNamesInYaml(text: string): ReadonlySet<string> {
  return new Set((yamlDatasetsMap(text)?.items ?? []).flatMap((pair) => keyOf(pair) ?? []));
}

/** Whether a file outside the model names it: dotted, by granularity, or in flat derived SQL. */
export function textUses(text: string, refs: Refs): boolean {
  if (namesDotted(text, refs)) {
    return true;
  }
  const { entries, datasets } = derivedSqlInYaml(text);
  return entries.some(
    ({ node, upstreamText }) =>
      typeof node.value === "string" && usesFlatSql(node.value, refs.flat(upstreamText), datasets),
  );
}

/** Renames it in any file outside the model: dotted, granularity keys, and derived SQL. */
export function renameInText(text: string, refs: Refs): string {
  return rewriteDerivedYamlSql(text, refs.flat).replaceAll(refs.dotted, refs.put);
}

/** Whether a plain DuckDB SQL string (alert.sql or derived op sql) names it. */
export function sqlUses(sql: string, refs: Refs, { source, skip }: SqlContext = {}): boolean {
  return namesDotted(sql, refs) || usesFlatSql(sql, refs.flat(source), skip);
}

/** Renames it in a plain DuckDB SQL string (alert.sql or derived op sql). */
export function renameInSql(sql: string, refs: Refs, { source, skip }: SqlContext = {}): string {
  return rewriteFlatSql(sql, refs.flat(source), skip).replaceAll(refs.dotted, refs.put);
}
