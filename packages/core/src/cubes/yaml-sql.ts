// SQL AST validation, member-reference typing, cycle detection, dbt column checks, and
// copy_of/target_for validation for Cube YAML authoring.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { Warehouse } from "../cube/client.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { readExpression } from "../metrics/expression.ts";
import type { Located, ModelCube, ModelMember } from "../model/model.ts";
import { cubeWarnings } from "./day-check.ts";
import { behindUtc } from "./day-check.ts";
import { columnOf } from "./members.ts";
import { unnamedMart, type CubeMart } from "./reads.ts";

export interface MemberReads {
  readonly columns: readonly string[];
  readonly refs: readonly string[];
}

export interface ValidatedSql {
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
  readonly warnings: readonly string[];
}

const BRACED = /\{([^{}]+)\}/g;
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;
const TargetMeta = Type.Object({
  copy_of: Type.Optional(Type.String()),
  target_for: Type.Optional(Type.String()),
  unlisted: Type.Optional(Type.Boolean()),
});

const memberKey = (kind: "measure" | "dimension" | "segment", name: string): string =>
  `${kind}:${name}`;

function sameFilters(
  a: readonly { readonly sql: string }[] | undefined,
  b: readonly { readonly sql: string }[] | undefined,
): boolean {
  const left = (a ?? []).map(({ sql }) => sql.trim());
  const right = (b ?? []).map(({ sql }) => sql.trim());
  return left.length === right.length && left.every((sql, index) => sql === right[index]);
}

function checkMeasureShape(measure: ModelMember): void {
  if (measure.type !== "count" && (measure.sql === undefined || measure.sql.trim() === "")) {
    throw invalidInput(`Measure ${measure.name} of type ${measure.type ?? "unknown"} needs sql.`);
  }
  if (measure.type === "number" && (measure.filters ?? []).length > 0) {
    throw invalidInput(
      `Measure ${measure.name} is type number and cannot have filters. Filter the measures it calculates from.`,
    );
  }
}

function extractRoughReads(sql: string, mart: CubeMart | undefined): MemberReads {
  const refs = new Set<string>();
  const withoutBraces = sql.replace(BRACED, (_, inner: string) => {
    if (inner !== "CUBE") {
      refs.add(inner);
    }
    return " ";
  });
  const tokens = withoutBraces.match(IDENTIFIER) ?? [];
  const lowerCols = new Map((mart?.columns ?? []).map((col) => [col.name.toLowerCase(), col.name]));
  const columns = new Set<string>();
  for (const token of tokens) {
    if (token === "CUBE") {
      continue;
    }
    const matched = lowerCols.get(token.toLowerCase());
    columns.add(matched ?? token);
  }
  return { columns: [...columns], refs: [...refs] };
}

async function parseMemberSql(
  member: ModelMember,
  owner: "metric" | "dimension" | "segment",
  warehouse: Warehouse | undefined,
): Promise<MemberReads> {
  const columns = new Set<string>();
  const refs = new Set<string>();
  if (member.sql !== undefined) {
    const main = await readExpression(member.sql, "sql", owner, warehouse);
    main.columns.forEach((col) => columns.add(col));
    main.refs.forEach((ref) => refs.add(ref));
  }
  for (const filter of member.filters ?? []) {
    const parsed = await readExpression(filter.sql, "filters", "metric", warehouse);
    parsed.columns.forEach((col) => columns.add(col));
    parsed.refs.forEach((ref) => refs.add(ref));
  }
  return { columns: [...columns], refs: [...refs] };
}

function resolveTargetCube(
  after: ModelCube,
  otherModel: readonly Located[],
  cubeName: string,
  ref: string,
): ModelCube {
  const sameCube = cubeName === after.name;
  const target = sameCube ? after : otherModel.find(({ cube }) => cube.name === cubeName)?.cube;
  const joined = sameCube || (after.joins ?? []).some((join) => join.name === cubeName);
  if (target === undefined || !joined) {
    throw invalidInput(`{${ref}} names ${cubeName}, which ${after.name} does not join.`);
  }
  return target;
}

function resolveRef(
  after: ModelCube,
  otherModel: readonly Located[],
  ref: string,
): {
  readonly kind: "measure" | "dimension" | "segment";
  readonly sameCube: boolean;
  readonly name: string;
} {
  const [first = "", second] = ref.split(".");
  const cubeName = second === undefined ? after.name : first;
  const memberName = second ?? first;
  const target = resolveTargetCube(after, otherModel, cubeName, ref);
  const sameCube = cubeName === after.name;
  if ((target.measures ?? []).some((m) => m.name === memberName)) {
    return { kind: "measure", sameCube, name: memberName };
  }
  if ((target.dimensions ?? []).some((d) => d.name === memberName)) {
    return { kind: "dimension", sameCube, name: memberName };
  }
  if ((target.segments ?? []).some((s) => s.name === memberName)) {
    throw invalidInput(`{${ref}} is a segment and cannot be referenced inside SQL.`);
  }
  throw invalidInput(`${cubeName} has no metric or dimension named ${memberName}.`);
}

function sameCubeDependencyKeys(after: ModelCube, reads: MemberReads | undefined): string[] {
  const keys: string[] = [];
  for (const ref of reads?.refs ?? []) {
    const [first = "", second] = ref.split(".");
    if (second === undefined || first === after.name) {
      const name = second ?? first;
      const isMeasure = (after.measures ?? []).some((m) => m.name === name);
      keys.push(memberKey(isMeasure ? "measure" : "dimension", name));
    }
  }
  return keys;
}

function checkCycles(after: ModelCube, readsByMember: ReadonlyMap<string, MemberReads>): void {
  const nodes = [
    ...(after.measures ?? []).map((m) => memberKey("measure", m.name)),
    ...(after.dimensions ?? []).map((d) => memberKey("dimension", d.name)),
  ];
  const state = new Map<string, "visiting" | "done">();
  const visit = (nodeKey: string): void => {
    const current = state.get(nodeKey);
    if (current === "visiting") {
      throw invalidInput(`${nodeKey.split(":")[1] ?? nodeKey} references itself in a cycle.`);
    }
    if (current === "done") {
      return;
    }
    state.set(nodeKey, "visiting");
    sameCubeDependencyKeys(after, readsByMember.get(nodeKey)).forEach(visit);
    state.set(nodeKey, "done");
  };
  nodes.forEach(visit);
}

function checkOneMeasureLinkTargets(
  after: ModelCube,
  measure: ModelMember,
  allMeasures: ReadonlySet<string>,
): string[] {
  if (!Value.Check(TargetMeta, measure.meta)) {
    return [];
  }
  const self = `${after.name}.${measure.name}`;
  const pairs: readonly (readonly [string, string | undefined])[] = [
    ["copy_of", measure.meta.copy_of],
    ["target_for", measure.meta.target_for],
  ];
  for (const [key, target] of pairs) {
    if (target !== undefined && (target === self || !allMeasures.has(target))) {
      throw invalidInput(
        `${self}'s meta.${key} names ${target}, which must be another measure in the model.`,
      );
    }
  }
  return measure.meta.copy_of !== undefined && measure.meta.unlisted !== true
    ? [`${self} sets meta.copy_of without meta.unlisted: true.`]
    : [];
}

function checkMeasureLinks(after: ModelCube, otherModel: readonly Located[]): string[] {
  const allMeasures = new Set([
    ...otherModel.flatMap(({ cube }) => (cube.measures ?? []).map((m) => `${cube.name}.${m.name}`)),
    ...(after.measures ?? []).map((m) => `${after.name}.${m.name}`),
  ]);
  return (after.measures ?? []).flatMap((measure) =>
    checkOneMeasureLinkTargets(after, measure, allMeasures),
  );
}

function checkColumnsExist(
  cubeName: string,
  mart: CubeMart | undefined,
  columns: readonly string[],
): void {
  if (columns.length === 0) {
    return;
  }
  if (mart === undefined) {
    throw new CommandError("conflict", unnamedMart(cubeName));
  }
  columns.forEach((column) => columnOf(mart, column));
}

function checkMemberRefs(input: {
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly kind: "measure" | "dimension" | "segment";
  readonly member: ModelMember;
  readonly reads: MemberReads;
}): void {
  const { after, otherModel, kind, member, reads } = input;
  const allowsMeasures = kind === "measure" && member.type === "number";
  for (const ref of reads.refs) {
    const resolved = resolveRef(after, otherModel, ref);
    if (!allowsMeasures && resolved.kind === "measure") {
      throw invalidInput(
        `${after.name}.${member.name} references metric {${ref}}, which is only allowed in type: number measures.`,
      );
    }
  }
}

function isMemberSqlChanged(
  prev: ModelMember | undefined,
  member: ModelMember,
  sourceChanged: boolean,
): boolean {
  return (
    sourceChanged ||
    prev === undefined ||
    prev.type !== member.type ||
    (prev.sql ?? "").trim() !== (member.sql ?? "").trim() ||
    !sameFilters(prev.filters, member.filters)
  );
}

function checkRequiredSql(
  list: "measures" | "dimensions" | "segments",
  kind: "measure" | "dimension" | "segment",
  member: ModelMember,
): void {
  if (list === "measures") {
    checkMeasureShape(member);
  } else if (member.sql === undefined || member.sql.trim() === "") {
    throw invalidInput(`${kind} ${member.name} needs sql.`);
  }
}

async function analyzeOneMember(input: {
  readonly list: "measures" | "dimensions" | "segments";
  readonly member: ModelMember;
  readonly prev: ModelMember | undefined;
  readonly cubeName: string;
  readonly mart: CubeMart | undefined;
  readonly sourceChanged: boolean;
  readonly warehouse: Warehouse | undefined;
}): Promise<{ readonly key: string; readonly reads: MemberReads }> {
  const { list, member, prev, cubeName, mart, sourceChanged, warehouse } = input;
  const kind = list === "measures" ? "measure" : list === "dimensions" ? "dimension" : "segment";
  checkRequiredSql(list, kind, member);
  const owner = kind === "measure" ? "metric" : kind;
  const changed = isMemberSqlChanged(prev, member, sourceChanged);
  const joinedSql = [member.sql ?? "", ...(member.filters ?? []).map((f) => f.sql)].join(" ");
  const reads = changed
    ? await parseMemberSql(member, owner, warehouse)
    : extractRoughReads(joinedSql, mart);
  if (changed) {
    checkColumnsExist(cubeName, mart, reads.columns);
  }
  return { key: memberKey(kind, member.name), reads };
}

async function analyzeMemberList(
  input: {
    readonly list: "measures" | "dimensions" | "segments";
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly mart: CubeMart | undefined;
    readonly sourceChanged: boolean;
    readonly warehouse: Warehouse | undefined;
  },
  readsByMember: Map<string, MemberReads>,
): Promise<void> {
  const { list, before, after, mart, sourceChanged, warehouse } = input;
  const prevMap = new Map((before?.[list] ?? []).map((member) => [member.name, member]));
  for (const member of after[list] ?? []) {
    const analyzed = await analyzeOneMember({
      list,
      member,
      prev: prevMap.get(member.name),
      cubeName: after.name,
      mart,
      sourceChanged,
      warehouse,
    });
    readsByMember.set(analyzed.key, analyzed.reads);
  }
}

/** Parses added/changed SQL & filter expressions and checks dbt column availability. */
export async function analyzeCubeYamlSql(
  context: Pick<Context, "cube">,
  input: {
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly mart: CubeMart | undefined;
    readonly sourceChanged: boolean;
  },
): Promise<ReadonlyMap<string, MemberReads>> {
  const { before, after, mart, sourceChanged } = input;
  const readsByMember = new Map<string, MemberReads>();
  for (const list of ["dimensions", "measures", "segments"] as const) {
    await analyzeMemberList(
      { list, before, after, mart, sourceChanged, warehouse: context.cube.warehouse },
      readsByMember,
    );
  }
  return readsByMember;
}

/** Validates member references, cycles, copy_of/target_for links, and day-check warnings. */
export function checkCubeYamlSqlRefs(
  context: Pick<Context, "cube" | "timezone">,
  input: {
    readonly file: string;
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly mart: CubeMart | undefined;
    readonly marts: readonly Mart[];
    readonly readsByMember: ReadonlyMap<string, MemberReads>;
  },
): ValidatedSql {
  const { file, after, otherModel, mart, marts, readsByMember } = input;
  for (const [list, kind] of [
    ["measures", "measure"],
    ["dimensions", "dimension"],
    ["segments", "segment"],
  ] as const) {
    for (const member of after[list] ?? []) {
      const reads = readsByMember.get(memberKey(kind, member.name));
      if (reads !== undefined) {
        checkMemberRefs({ after, otherModel, kind, member, reads });
      }
    }
  }
  checkCycles(after, readsByMember);
  const linkWarnings = checkMeasureLinks(after, otherModel);
  const dayWarnings =
    mart !== undefined && behindUtc(context.timezone)
      ? cubeWarnings({ file, text: "", cube: after }, marts, {
          timezone: context.timezone,
          warehouse: context.cube.warehouse,
        })
      : [];
  return { readsByMember, warnings: [...linkWarnings, ...dayWarnings] };
}
