// Semantic diffing, in-use guards, unique title checks, calculation-change propagation, and
// term retirement / workspace usage tracking for Cube YAML authoring.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { phraseOf } from "../metrics/match-names.ts";
import { retireNotes, termsReplacedBy } from "../metrics/retire.ts";
import { usesOf, usesOfCube } from "../metrics/uses.ts";
import { membersOf, type Located, type ModelCube, type ModelMember } from "../model/model.ts";
import type { Term } from "../terms/term.ts";
import { dateNameOf } from "./yaml-joins.ts";
import type { CubeYamlMemberDiff, CubeYamlSummary } from "./yaml-preview-result.ts";
import type { MemberReads } from "./yaml-sql.ts";

const AliasesMeta = Type.Object({ aliases: Type.Optional(Type.Array(Type.String())) });
const UnlistedMeta = Type.Object({ unlisted: Type.Literal(true) });

const isListedMeasure = (member: ModelMember): boolean => !Value.Check(UnlistedMeta, member.meta);
const isPublicMember = (member: ModelMember): boolean =>
  member.public ?? member.primary_key !== true;
const aliasesOf = (meta: unknown): readonly string[] =>
  Value.Check(AliasesMeta, meta) ? (meta.aliases ?? []) : [];

/** Diffs named Cube member/join lists between published and drafted states. */
export function diffNamedList<T extends { readonly name: string }>(
  before: readonly T[],
  after: readonly T[],
): CubeYamlMemberDiff {
  const beforeMap = new Map(before.map((item) => [item.name, item]));
  const afterMap = new Map(after.map((item) => [item.name, item]));
  const added = after.filter((item) => !beforeMap.has(item.name)).map((item) => item.name);
  const removed = before.filter((item) => !afterMap.has(item.name)).map((item) => item.name);
  const changed = after
    .filter((item) => {
      const prev = beforeMap.get(item.name);
      return prev !== undefined && JSON.stringify(prev) !== JSON.stringify(item);
    })
    .map((item) => item.name);
  const commonBefore = before.filter((item) => afterMap.has(item.name)).map((item) => item.name);
  const commonAfter = after.filter((item) => beforeMap.has(item.name)).map((item) => item.name);
  return {
    added,
    changed,
    removed,
    reordered: JSON.stringify(commonBefore) !== JSON.stringify(commonAfter),
  };
}

/** Lists top-level cube fields that changed or were authored on a new cube. */
export function changedCubeFields(before: ModelCube | undefined, after: ModelCube): string[] {
  if (before === undefined) {
    return [
      "title",
      "description",
      after.sql_table !== undefined ? "sql_table" : "sql",
      "access_policy",
    ];
  }
  const fields = [
    "title",
    "description",
    "sql_table",
    "sql",
    "public",
    "access_policy",
    "meta",
  ] as const;
  return fields.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

function sameCubeRefsTo(
  after: ModelCube,
  target: string,
  readsByMember: ReadonlyMap<string, MemberReads>,
): string[] {
  const full = `${after.name}.${target}`;
  const hitting: string[] = [];
  for (const [key, reads] of readsByMember) {
    if (reads.refs.some((ref) => ref === target || ref === full)) {
      hitting.push(`${after.name}.${key.split(":")[1] ?? key}`);
    }
  }
  return hitting;
}

async function checkCubeVisibilityAndDate(
  context: Context,
  publishedModel: readonly Located[],
  before: ModelCube,
  after: ModelCube,
): Promise<void> {
  if (after.public === false && before.public !== false) {
    const uses = await usesOfCube(context, publishedModel, after.name);
    if (uses.length > 0) {
      throw new CommandError(
        "conflict",
        `${after.name} cannot be hidden (public: false) while used by ${uses.join(", ")}.`,
      );
    }
  }
  const beforeDate = dateNameOf(before);
  if (beforeDate !== undefined && dateNameOf(after) === beforeDate) {
    if (!(after.dimensions ?? []).some((d) => d.name === beforeDate && d.type === "time")) {
      throw new CommandError(
        "conflict",
        `${after.name}.${beforeDate} is the date the cube's metrics are counted by, so it cannot be removed or changed from type: time without changing meta.date.`,
      );
    }
  }
}

async function checkRemovedOrHiddenMembers(input: {
  readonly context: Context;
  readonly publishedModel: readonly Located[];
  readonly before: ModelCube;
  readonly after: ModelCube;
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
}): Promise<void> {
  const { context, publishedModel, before, after, readsByMember } = input;
  for (const list of ["measures", "dimensions", "segments"] as const) {
    for (const prev of before[list] ?? []) {
      const now = (after[list] ?? []).find((m) => m.name === prev.name);
      if (now !== undefined && (!isPublicMember(prev) || isPublicMember(now))) {
        continue;
      }
      const external = (
        await usesOf(context, publishedModel, `${before.name}.${prev.name}`)
      ).filter((u) => !u.startsWith(`${before.name}.`));
      const sameCube = now === undefined ? sameCubeRefsTo(after, prev.name, readsByMember) : [];
      const all = [...external, ...sameCube];
      if (all.length > 0) {
        throw new CommandError(
          "conflict",
          `${before.name}.${prev.name} is used by ${all.join(", ")}. Update or remove those uses first (or use model.rename to rename a member).`,
        );
      }
    }
  }
}

/** Guards meta.date type, cube hiding, and removed/hidden/moved in-use members. */
export async function checkInUseGuards(input: {
  readonly context: Context;
  readonly publishedModel: readonly Located[];
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
}): Promise<void> {
  const { context, publishedModel, before, after, readsByMember } = input;
  if (before !== undefined) {
    await checkCubeVisibilityAndDate(context, publishedModel, before, after);
    await checkRemovedOrHiddenMembers({ context, publishedModel, before, after, readsByMember });
  }
  const afterDate = dateNameOf(after);
  if (
    afterDate !== undefined &&
    !(after.dimensions ?? []).some((d) => d.name === afterDate && d.type === "time")
  ) {
    throw invalidInput(
      `meta.date names ${afterDate}, which is not a time dimension on ${after.name}.`,
    );
  }
}

function checkMemberTitle(input: {
  readonly kind: "measure" | "segment";
  readonly cubeName: string;
  readonly member: ModelMember;
  readonly seenLocal: Map<string, string>;
  readonly others: ReadonlyMap<string, { readonly full: string; readonly title: string }>;
  readonly prevTitle: string | undefined;
}): void {
  const { kind, cubeName, member, seenLocal, others, prevTitle } = input;
  const title = member.title ?? member.name;
  const phrase = phraseOf(title);
  const localPrev = seenLocal.get(phrase);
  if (localPrev !== undefined) {
    throw new CommandError(
      "conflict",
      `${cubeName}.${localPrev} and ${cubeName}.${member.name} share the title "${title}".`,
    );
  }
  seenLocal.set(phrase, member.name);
  const clash = others.get(phrase);
  if (clash !== undefined && prevTitle !== title) {
    throw new CommandError(
      "conflict",
      `${clash.full} is already titled "${clash.title}". A title names one ${kind === "measure" ? "metric" : "segment"}. Pick another.`,
    );
  }
}

function checkKindTitles(
  kind: "measure" | "segment",
  before: ModelCube | undefined,
  after: ModelCube,
  otherModel: readonly Located[],
): void {
  const list = kind === "measure" ? "measures" : "segments";
  const listed = (cube: ModelCube) =>
    (cube[list] ?? []).filter((m) => (kind === "segment" ? true : isListedMeasure(m)));
  const prevTitles = new Map(
    listed(before ?? { name: "" }).map((m) => [m.name, m.title ?? m.name]),
  );
  const others = new Map<string, { readonly full: string; readonly title: string }>();
  for (const { cube } of otherModel) {
    for (const m of listed(cube)) {
      const title = m.title ?? m.name;
      others.set(phraseOf(title), { full: `${cube.name}.${m.name}`, title });
    }
  }
  const seenLocal = new Map<string, string>();
  for (const member of listed(after)) {
    checkMemberTitle({
      kind,
      cubeName: after.name,
      member,
      seenLocal,
      others,
      prevTitle: prevTitles.get(member.name),
    });
  }
}

/** Validates listed metric and segment title uniqueness while exempting meta.unlisted measures. */
export function checkUniqueTitles(
  before: ModelCube | undefined,
  after: ModelCube,
  otherModel: readonly Located[],
): void {
  checkKindTitles("measure", before, after, otherModel);
  checkKindTitles("segment", before, after, otherModel);
}

const sameCubeRefName = (ref: string, cubeName: string): string | undefined => {
  if (!ref.includes(".")) {
    return ref;
  }
  return ref.startsWith(`${cubeName}.`) ? ref.slice(cubeName.length + 1) : undefined;
};

function propagateChangedSet(input: {
  readonly items: readonly ModelMember[];
  readonly kind: "dimension" | "measure";
  readonly changed: Set<string>;
  readonly cubeName: string;
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
}): void {
  const { items, kind, changed, cubeName, readsByMember } = input;
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of items) {
      if ((kind === "measure" && item.type !== "number") || changed.has(item.name)) {
        continue;
      }
      const refs = readsByMember.get(`${kind}:${item.name}`)?.refs ?? [];
      if (refs.some((ref) => changed.has(sameCubeRefName(ref, cubeName) ?? ""))) {
        changed.add(item.name);
        grew = true;
      }
    }
  }
}

function changedDimensionNames(
  before: ModelCube,
  after: ModelCube,
  readsByMember: ReadonlyMap<string, MemberReads>,
): ReadonlySet<string> {
  const prevDims = new Map((before.dimensions ?? []).map((d) => [d.name, d]));
  const changed = new Set(
    (after.dimensions ?? [])
      .filter((d) => {
        const prev = prevDims.get(d.name);
        return prev === undefined || (prev.sql ?? "").trim() !== (d.sql ?? "").trim();
      })
      .map((d) => d.name),
  );
  propagateChangedSet({
    items: after.dimensions ?? [],
    kind: "dimension",
    changed,
    cubeName: after.name,
    readsByMember,
  });
  return changed;
}

function measureDefinitionChanged(measure: ModelMember, prev: ModelMember | undefined): boolean {
  if (prev === undefined) {
    return true;
  }
  return (
    prev.type !== measure.type ||
    (prev.sql ?? "").trim() !== (measure.sql ?? "").trim() ||
    JSON.stringify(prev.filters ?? []) !== JSON.stringify(measure.filters ?? []) ||
    JSON.stringify(prev.rolling_window) !== JSON.stringify(measure.rolling_window)
  );
}

function measureDirectlyChanged(input: {
  readonly measure: ModelMember;
  readonly prev: ModelMember | undefined;
  readonly cubeName: string;
  readonly changedDims: ReadonlySet<string>;
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
}): boolean {
  const { measure, prev, cubeName, changedDims, readsByMember } = input;
  if (measureDefinitionChanged(measure, prev)) {
    return true;
  }
  const refs = readsByMember.get(`measure:${measure.name}`)?.refs ?? [];
  return refs.some((ref) => changedDims.has(sameCubeRefName(ref, cubeName) ?? ""));
}

/** Returns public measures whose calculation changed directly or via dimension/number deps. */
export function calcChangedMeasures(
  before: ModelCube | undefined,
  after: ModelCube,
  readsByMember: ReadonlyMap<string, MemberReads>,
  sourceChanged: boolean,
): string[] {
  const allMeasures = after.measures ?? [];
  if (before === undefined || sourceChanged || dateNameOf(before) !== dateNameOf(after)) {
    return allMeasures.filter((m) => m.public !== false).map((m) => `${after.name}.${m.name}`);
  }
  const changedDims = changedDimensionNames(before, after, readsByMember);
  const prevMap = new Map((before.measures ?? []).map((m) => [m.name, m]));
  const direct = new Set(
    allMeasures
      .filter((measure) =>
        measureDirectlyChanged({
          measure,
          prev: prevMap.get(measure.name),
          cubeName: after.name,
          changedDims,
          readsByMember,
        }),
      )
      .map((m) => m.name),
  );
  propagateChangedSet({
    items: allMeasures,
    kind: "measure",
    changed: direct,
    cubeName: after.name,
    readsByMember,
  });
  return allMeasures
    .filter((m) => m.public !== false && direct.has(m.name))
    .map((m) => `${after.name}.${m.name}`);
}

async function retiresForMember(
  context: Context,
  noun: "metric" | "dimension" | "segment",
  member: ModelMember,
  prev: ModelMember | undefined,
): Promise<{ readonly terms: readonly Term[]; readonly warnings: readonly string[] }> {
  const named = { title: member.title ?? member.name, aliases: aliasesOf(member.meta) };
  const titleChanged =
    prev === undefined ||
    (prev.title ?? prev.name) !== named.title ||
    JSON.stringify(aliasesOf(prev.meta)) !== JSON.stringify(named.aliases);
  if (!titleChanged) {
    return { terms: [], warnings: [] };
  }
  const found = await termsReplacedBy(context, named);
  return { terms: found, warnings: retireNotes(found, named, noun) };
}

async function collectListRetires(
  context: Context,
  list: "measures" | "dimensions" | "segments",
  before: ModelCube | undefined,
  after: ModelCube,
): Promise<{ readonly terms: readonly Term[]; readonly warnings: readonly string[] }> {
  const noun = list === "measures" ? "metric" : list === "dimensions" ? "dimension" : "segment";
  const prevMap = new Map((before === undefined ? [] : membersOf(before)).map((m) => [m.name, m]));
  const terms: Term[] = [];
  const warnings: string[] = [];
  for (const member of after[list] ?? []) {
    if (noun === "metric" && !isListedMeasure(member)) {
      continue;
    }
    const found = await retiresForMember(context, noun, member, prevMap.get(member.name));
    terms.push(...found.terms);
    warnings.push(...found.warnings);
  }
  return { terms, warnings };
}

/** Collects affected downstream uses and glossary terms retired by renamed/added members. */
export async function collectUsesAndRetires(input: {
  readonly context: Context;
  readonly publishedModel: readonly Located[];
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly summary: CubeYamlSummary;
  readonly loses: readonly string[];
}): Promise<{
  readonly uses: string[];
  readonly retires: Term[];
  readonly retireWarnings: string[];
}> {
  const { context, publishedModel, before, after, summary, loses } = input;
  const changedNames = [
    ...summary.measures.changed,
    ...summary.dimensions.changed,
    ...summary.segments.changed,
  ];
  const memberUses = await Promise.all(
    changedNames.map(async (name) => usesOf(context, publishedModel, `${after.name}.${name}`)),
  );
  const cubeUses = loses.length > 0 ? await usesOfCube(context, publishedModel, after.name) : [];
  const retiresById = new Map<string, Term>();
  const retireWarnings: string[] = [];
  for (const list of ["measures", "dimensions", "segments"] as const) {
    const found = await collectListRetires(context, list, before, after);
    found.terms.forEach((term) => retiresById.set(term.id, term));
    retireWarnings.push(...found.warnings);
  }
  return {
    uses: [...new Set([...memberUses.flat(), ...cubeUses])],
    retires: [...retiresById.values()],
    retireWarnings,
  };
}
