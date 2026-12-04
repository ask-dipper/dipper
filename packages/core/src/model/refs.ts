// One shared reference matcher for cube members across cube rename, member rename, and usage
// checks: full names (cube.member), granularity keys (cube.member.<granularity>), same-cube model
// SQL ({member} and CUBE.member), and flat derived-SQL column names (cube_member[_granularity]).
import { isMap, isScalar, parseDocument, type Scalar } from "yaml";
import { GRANULARITIES } from "../cube/schema.ts";
import { pieceAt } from "../derived/scan.ts";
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
export function dottedMemberPattern(target: MemberTarget, flags = ""): RegExp {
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
export function dottedCubePattern(target: CubeTarget, flags = ""): RegExp {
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

/** Flat DuckDB column names for one member: `cube_member` plus `cube_member_<granularity>`. */
function flatMemberEntries(
  target: MemberTarget,
  toCube: string,
  toMember: string,
): [string, string][] {
  const baseFrom = `${target.cube}_${target.member}`.toLowerCase();
  const baseTo = `${toCube}_${toMember}`;
  const grans = target.granularities ?? GRANULARITIES;
  return [
    [baseFrom, baseTo],
    ...grans.map((gran): [string, string] => [
      `${baseFrom}_${gran.toLowerCase()}`,
      `${baseTo}_${gran}`,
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

function flatRenamesOfMember(
  target: MemberTarget,
  toMember: string,
  source?: string,
): Map<string, string> {
  if (source !== undefined && !dottedMemberPattern(target).test(source)) {
    return new Map();
  }
  return new Map(flatMemberEntries(target, target.cube, toMember));
}

function flatNamesOfMember(target: MemberTarget, source?: string): Set<string> {
  return new Set(flatRenamesOfMember(target, target.member, source).keys());
}

function activeCubeMembers(target: CubeTarget, source?: string): readonly ModelMember[] {
  const members = target.members ?? [];
  if (source === undefined) {
    return members;
  }
  return members.filter((member) =>
    dottedMemberPattern({
      cube: target.cube,
      member: member.name,
      granularities: granularitiesOf(member),
    }).test(source),
  );
}

function flatRenamesOfCube(
  target: CubeTarget,
  toCube: string,
  source?: string,
): Map<string, string> {
  const entries = activeCubeMembers(target, source).flatMap((member) =>
    flatMemberEntries(
      { cube: target.cube, member: member.name, granularities: granularitiesOf(member) },
      toCube,
      member.name,
    ),
  );
  return new Map(entries);
}

function flatNamesOfCube(target: CubeTarget, source?: string): Set<string> {
  return new Set(flatRenamesOfCube(target, target.cube, source).keys());
}

/** Whether a DuckDB SQL string references any of the flat column names outside strings/comments. */
function usesFlatSql(
  sql: string,
  names: ReadonlySet<string>,
  skip: ReadonlySet<string> = EMPTY_SET,
): boolean {
  if (names.size === 0) {
    return false;
  }
  let at = 0;
  while (at < sql.length) {
    const piece = pieceAt(sql, at);
    const key = piece.name?.toLowerCase();
    if (key !== undefined && !skip.has(key) && names.has(key)) {
      return true;
    }
    at = piece.end;
  }
  return false;
}

/** Rewrites flat column names in a DuckDB SQL string, skipping strings, comments, and parameters. */
function rewriteFlatSql(
  sql: string,
  renames: ReadonlyMap<string, string>,
  skip: ReadonlySet<string> = EMPTY_SET,
): string {
  if (renames.size === 0) {
    return sql;
  }
  const splices: Splice[] = [];
  let at = 0;
  while (at < sql.length) {
    const piece = pieceAt(sql, at);
    const key = piece.name?.toLowerCase();
    const next = key !== undefined && !skip.has(key) ? renames.get(key) : undefined;
    if (next !== undefined) {
      const quoted = sql[at] === '"';
      splices.push({ at, drop: piece.end - at, text: quoted ? `"${next}"` : next });
    }
    at = piece.end;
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

/** Lowercased SQL identifiers referenced in `sql`, for matching upstream dataset table names. */
function sqlIdentifiers(sql: string): Set<string> {
  const names = new Set<string>();
  let at = 0;
  while (at < sql.length) {
    const piece = pieceAt(sql, at);
    if (piece.name !== undefined) {
      names.add(piece.name.toLowerCase());
    }
    at = piece.end;
  }
  return names;
}

function upstreamTextOf(sql: string, prior: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  for (const name of sqlIdentifiers(sql)) {
    const upstream = prior.get(name);
    if (upstream !== undefined) {
      parts.push(upstream);
    }
  }
  return parts.join("\n");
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
    const key =
      isScalar(pair.key) && typeof pair.key.value === "string" ? pair.key.value : undefined;
    const sql = derivedSqlOf(pair);
    const upstreamText =
      sql !== undefined && typeof sql.value === "string"
        ? upstreamTextOf(sql.value, prior)
        : rawSliceOf(text, pair.value);
    if (key !== undefined) {
      prior.set(key.toLowerCase(), upstreamText);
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
  const datasets = yamlDatasetsMap(text);
  if (datasets === undefined) {
    return EMPTY_SET;
  }
  const names = new Set<string>();
  for (const pair of datasets.items) {
    if (isScalar(pair.key) && typeof pair.key.value === "string") {
      names.add(pair.key.value.toLowerCase());
    }
  }
  return names;
}

/** Whether a file outside the model names the member (dotted, granularity, or flat derived SQL). */
export function textUsesMember(text: string, target: MemberTarget): boolean {
  if (dottedMemberPattern(target).test(text)) {
    return true;
  }
  const { entries, datasets } = derivedSqlInYaml(text);
  return entries.some(
    ({ node, upstreamText }) =>
      typeof node.value === "string" &&
      usesFlatSql(node.value, flatNamesOfMember(target, upstreamText), datasets),
  );
}

/** Rewrites the member in any file outside the model: dotted, granularity keys, and derived SQL. */
export function renameMemberInText(text: string, target: MemberTarget, toMember: string): string {
  const withSql = rewriteDerivedYamlSql(text, (upstreamText) =>
    flatRenamesOfMember(target, toMember, upstreamText),
  );
  return withSql.replaceAll(dottedMemberPattern(target, "g"), `${target.cube}.${toMember}`);
}

/** Whether a plain DuckDB SQL string (alert.sql or derived op sql) names the member. */
export function sqlUsesMember(
  sql: string,
  target: MemberTarget,
  context: SqlContext = {},
): boolean {
  return (
    dottedMemberPattern(target).test(sql) ||
    usesFlatSql(sql, flatNamesOfMember(target, context.source), context.skip)
  );
}

/** Rewrites the member in a plain DuckDB SQL string (alert.sql or derived op sql). */
export function renameMemberInSql(
  sql: string,
  target: MemberTarget,
  toMember: string,
  context: SqlContext = {},
): string {
  const flat = rewriteFlatSql(
    sql,
    flatRenamesOfMember(target, toMember, context.source),
    context.skip,
  );
  return flat.replaceAll(dottedMemberPattern(target, "g"), `${target.cube}.${toMember}`);
}

/** Whether a file outside the model names any member of the cube (dotted, granularity, or derived SQL). */
export function textUsesCube(text: string, target: CubeTarget): boolean {
  if (dottedCubePattern(target).test(text)) {
    return true;
  }
  if (target.members === undefined || target.members.length === 0) {
    return false;
  }
  const { entries, datasets } = derivedSqlInYaml(text);
  return entries.some(
    ({ node, upstreamText }) =>
      typeof node.value === "string" &&
      usesFlatSql(node.value, flatNamesOfCube(target, upstreamText), datasets),
  );
}

/** Rewrites the cube in any file outside the model: dotted, granularity keys, and derived SQL. */
export function renameCubeInText(text: string, target: CubeTarget, toCube: string): string {
  const withSql = rewriteDerivedYamlSql(text, (upstreamText) =>
    flatRenamesOfCube(target, toCube, upstreamText),
  );
  return withSql.replaceAll(dottedCubePattern(target, "g"), `${toCube}.`);
}

/** Whether a plain DuckDB SQL string (alert.sql or derived op sql) names any member of the cube. */
export function sqlUsesCube(sql: string, target: CubeTarget, context: SqlContext = {}): boolean {
  return (
    dottedCubePattern(target).test(sql) ||
    usesFlatSql(sql, flatNamesOfCube(target, context.source), context.skip)
  );
}

/** Rewrites the cube in a plain DuckDB SQL string (alert.sql or derived op sql). */
export function renameCubeInSql(
  sql: string,
  target: CubeTarget,
  toCube: string,
  context: SqlContext = {},
): string {
  const flat = rewriteFlatSql(sql, flatRenamesOfCube(target, toCube, context.source), context.skip);
  return flat.replaceAll(dottedCubePattern(target, "g"), `${toCube}.`);
}
