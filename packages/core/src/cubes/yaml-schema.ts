// Strict allowlist schema validation for Cube YAML authoring: parses YAML, blocks Jinja and
// unsafe/unsupported Cube keys, enforces Dipper meta.* schemas while preserving unchanged custom
// client meta keys, and isolates multi-cube file edits to the target cube.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { isMap, isSeq, parse, parseDocument, YAMLParseError, type Document } from "yaml";
import { Better } from "../cube/schema.ts";
import { invalidInput } from "../errors.ts";
import { ICON_NAME, MEMBER_NAME, MODEL_NAME, SOURCE_NAME } from "../metrics/names.ts";
import { membersOf, type ModelCube } from "../model/model.ts";
import { describeErrors } from "../schema/describe.ts";
import { CALENDAR, isCalendar } from "./calendar-file.ts";
import { COVERAGE_CUBE } from "./get.ts";
import { StoredLookups } from "./lookups.ts";
import { normalizeNewlines } from "./yaml-draft.ts";

const TABLE = "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)*$";
const WINDOW_SPAN = /^(?:unbounded|\d+\s+(?:second|minute|hour|day|week|month|quarter|year)s?)$/i;
const Exact = { additionalProperties: false } as const;
const MetaRecord = Type.Optional(Type.Record(Type.String(), Type.Unknown()));
const NonEmpty = Type.String({ minLength: 1 });
const Name = Type.String({ pattern: MODEL_NAME });

const Granularity = Type.Object(
  {
    name: Name,
    interval: NonEmpty,
    origin: Type.Optional(NonEmpty),
    offset: Type.Optional(NonEmpty),
    title: Type.Optional(NonEmpty),
  },
  Exact,
);

const RollingWindow = Type.Object(
  {
    trailing: Type.Optional(NonEmpty),
    leading: Type.Optional(NonEmpty),
    offset: Type.Optional(Type.Enum(["start", "end"])),
    type: Type.Optional(Type.Literal("to_date")),
    granularity: Type.Optional(NonEmpty),
  },
  Exact,
);

const StrictMeasure = Type.Object(
  {
    name: Name,
    title: Type.Optional(NonEmpty),
    description: Type.Optional(NonEmpty),
    sql: Type.Optional(NonEmpty),
    type: Type.Enum(["sum", "count", "count_distinct", "avg", "min", "max", "number"]),
    format: Type.Optional(Type.Enum(["number", "currency", "percent"])),
    filters: Type.Optional(Type.Array(Type.Object({ sql: NonEmpty }, Exact))),
    rolling_window: Type.Optional(RollingWindow),
    public: Type.Optional(Type.Boolean()),
    meta: MetaRecord,
  },
  Exact,
);

const StrictDimension = Type.Object(
  {
    name: Name,
    title: Type.Optional(NonEmpty),
    description: Type.Optional(NonEmpty),
    sql: Type.Optional(NonEmpty),
    type: Type.Enum(["string", "number", "boolean", "time"]),
    format: Type.Optional(NonEmpty),
    primary_key: Type.Optional(Type.Boolean()),
    public: Type.Optional(Type.Boolean()),
    granularities: Type.Optional(Type.Array(Granularity)),
    meta: MetaRecord,
  },
  Exact,
);

const StrictSegment = Type.Object(
  {
    name: Name,
    title: Type.Optional(NonEmpty),
    description: Type.Optional(NonEmpty),
    sql: NonEmpty,
    meta: MetaRecord,
  },
  Exact,
);

const StrictJoin = Type.Object(
  {
    name: Name,
    relationship: Type.Optional(Type.String({ minLength: 1 })),
    sql: Type.Optional(NonEmpty),
  },
  Exact,
);

const PolicyNames = Type.Union([Type.Literal("*"), Type.Array(Name)]);
const StrictPolicyEntry = Type.Object(
  {
    group: NonEmpty,
    member_level: Type.Optional(
      Type.Object(
        {
          includes: Type.Optional(PolicyNames),
          excludes: Type.Optional(Type.Array(Name)),
        },
        Exact,
      ),
    ),
  },
  Exact,
);

const StrictCube = Type.Object(
  {
    name: Name,
    title: Type.Optional(NonEmpty),
    description: Type.Optional(NonEmpty),
    sql_table: Type.Optional(NonEmpty),
    sql: Type.Optional(NonEmpty),
    public: Type.Optional(Type.Boolean()),
    joins: Type.Optional(Type.Array(StrictJoin)),
    measures: Type.Optional(Type.Array(StrictMeasure)),
    dimensions: Type.Optional(Type.Array(StrictDimension)),
    segments: Type.Optional(Type.Array(StrictSegment)),
    access_policy: Type.Optional(Type.Array(StrictPolicyEntry)),
    meta: MetaRecord,
  },
  Exact,
);
type StrictModelCube = Static<typeof StrictCube>;

const RawFile = Type.Object(
  {
    cubes: Type.Array(Type.Object({ name: Type.String() }, { additionalProperties: true }), {
      minItems: 1,
    }),
  },
  Exact,
);

const CubeMetaSchema = Type.Object({
  icon: Type.Optional(Type.String({ pattern: ICON_NAME, maxLength: 60 })),
  sources: Type.Optional(Type.Array(Type.String({ pattern: SOURCE_NAME }))),
  date: Type.Optional(Name),
  coverage: Type.Optional(Name),
  made_in_dipper: Type.Optional(Type.Boolean()),
  mart: Type.Optional(Name),
  table: Type.Optional(Type.String({ pattern: TABLE, maxLength: 200 })),
  lookups: Type.Optional(StoredLookups),
});

const MeasureMetaSchema = Type.Object({
  icon: Type.Optional(Type.String({ pattern: ICON_NAME, maxLength: 60 })),
  aliases: Type.Optional(Type.Array(NonEmpty)),
  better: Type.Optional(Better),
  agent_note: Type.Optional(NonEmpty),
  nuance: Type.Optional(NonEmpty),
  target_for: Type.Optional(Type.String({ pattern: MEMBER_NAME })),
  unlisted: Type.Optional(Type.Boolean()),
  copy_of: Type.Optional(Type.String({ pattern: MEMBER_NAME })),
  negative: Type.Optional(Type.Boolean()),
  made_in_dipper: Type.Optional(Type.Boolean()),
});

const DimensionMetaSchema = Type.Object({
  icon: Type.Optional(Type.String({ pattern: ICON_NAME, maxLength: 60 })),
  aliases: Type.Optional(Type.Array(NonEmpty)),
  agent_note: Type.Optional(NonEmpty),
  nuance: Type.Optional(NonEmpty),
  pii: Type.Optional(Type.Boolean()),
  made_in_dipper: Type.Optional(Type.Boolean()),
});

const SegmentMetaSchema = Type.Object({
  made_in_dipper: Type.Optional(Type.Boolean()),
});

function checkFlowJoins(doc: Document, cubeName: string): void {
  const cubes = doc.get("cubes", true);
  if (!isSeq(cubes)) {
    return;
  }
  const target = cubes.items.find((item) => isMap(item) && item.get("name") === cubeName);
  const joins = isMap(target) ? target.get("joins", true) : undefined;
  if (isSeq(joins) && joins.flow === true) {
    throw invalidInput(
      "Write joins as a block list (one `- name:` per line), or omit joins when empty.",
    );
  }
}

/** Throws if `text` has Jinja tags or flow-style `joins:` on the target cube. */
function checkYamlSyntax(text: string, cubeName: string): void {
  if (/\{\{|\{%/.test(text)) {
    throw invalidInput("Cube YAML cannot contain Jinja templates ({{ or {%).");
  }
  const doc: Document = parseDocument(text);
  if (doc.errors.length > 0) {
    throw invalidInput(`Invalid YAML: ${doc.errors[0]?.message ?? "syntax error"}`);
  }
  checkFlowJoins(doc, cubeName);
}

function parseRawFile(text: string): Static<typeof RawFile> {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    if (error instanceof YAMLParseError) {
      throw invalidInput(`Invalid YAML: ${error.message}`);
    }
    throw error;
  }
  if (!Value.Check(RawFile, raw)) {
    throw invalidInput(`Invalid cube YAML file: ${describeErrors(RawFile, raw)}`);
  }
  return raw;
}

function checkMultiCubeFile(
  cubes: readonly Record<string, unknown>[],
  cubeName: string,
  beforeFileText: string | undefined,
): void {
  const names = cubes.map((cube) => String(cube["name"]));
  if (new Set(names).size !== names.length) {
    throw invalidInput("Each cube in the file must have a unique name.");
  }
  const beforeCubes = beforeFileText === undefined ? [] : parseRawFile(beforeFileText).cubes;
  const beforeSiblings = beforeCubes.filter((cube) => cube.name !== cubeName);
  const afterSiblings = cubes.filter((cube) => cube["name"] !== cubeName);
  if (JSON.stringify(afterSiblings) !== JSON.stringify(beforeSiblings)) {
    throw invalidInput(
      `Only the ${cubeName} cube may change in this draft; leave sibling cubes in the file untouched.`,
    );
  }
}

function checkMetaKeys(
  label: string,
  meta: Record<string, unknown> | undefined,
  beforeMeta: unknown,
  schema: ReturnType<typeof Type.Object>,
): void {
  if (meta === undefined) {
    return;
  }
  const allowed = new Set(Object.keys(schema.properties));
  const prev =
    typeof beforeMeta === "object" && beforeMeta !== null ? Object.entries(beforeMeta) : [];
  const prevMap = new Map(prev);
  for (const [key, value] of Object.entries(meta)) {
    if (!allowed.has(key)) {
      const same = prevMap.has(key) && JSON.stringify(prevMap.get(key)) === JSON.stringify(value);
      if (!same) {
        throw invalidInput(
          `${label} uses unknown meta.${key}. Allowed meta keys: ${[...allowed].join(", ")}.`,
        );
      }
    }
  }
  const knownOnly = Object.fromEntries(Object.entries(meta).filter(([key]) => allowed.has(key)));
  if (!Value.Check(schema, knownOnly)) {
    throw invalidInput(`Invalid ${label} meta: ${describeErrors(schema, knownOnly)}`);
  }
}

function checkRollingWindow(measure: Static<typeof StrictMeasure>): void {
  const window = measure.rolling_window;
  if (window === undefined) {
    return;
  }
  if (measure.type === "number") {
    throw invalidInput(`Measure ${measure.name} has type number and cannot use rolling_window.`);
  }
  if (window.trailing === undefined && window.leading === undefined && window.type !== "to_date") {
    throw invalidInput(
      `Measure ${measure.name}'s rolling_window needs trailing, leading, or type: to_date.`,
    );
  }
  for (const [key, span] of [
    ["trailing", window.trailing],
    ["leading", window.leading],
  ] as const) {
    if (span !== undefined && !WINDOW_SPAN.test(span.trim())) {
      throw invalidInput(
        `Measure ${measure.name}'s rolling_window.${key} ("${span}") must be "unbounded" or an interval like "7 day" or "1 month".`,
      );
    }
  }
}

function checkDimensionGranularities(dimension: Static<typeof StrictDimension>): void {
  const list = dimension.granularities;
  if (list === undefined) {
    return;
  }
  if (dimension.type !== "time") {
    throw invalidInput(
      `Dimension ${dimension.name} has granularities, which are allowed only on type: time dimensions.`,
    );
  }
  const names = list.map(({ name }) => name);
  if (new Set(names).size !== names.length) {
    throw invalidInput(`Dimension ${dimension.name} repeats a granularity name.`);
  }
}

function checkCubeMetaAndMembers(after: StrictModelCube, before: ModelCube | undefined): void {
  checkMetaKeys(`cube ${after.name}`, after.meta, before?.meta, CubeMetaSchema);
  const memberNames = membersOf(after).map(({ name }) => name);
  if (new Set(memberNames).size !== memberNames.length) {
    throw invalidInput(
      `Cube ${after.name} repeats a member name across measures, dimensions, or segments.`,
    );
  }
  if ((after.measures ?? []).length === 0 && (after.dimensions ?? []).length === 0) {
    throw invalidInput(`Cube ${after.name} needs at least one measure or dimension.`);
  }
  checkMemberListMeta(after, before);
}

function checkMemberListMeta(after: StrictModelCube, before: ModelCube | undefined): void {
  const beforeMap = (list: "measures" | "dimensions" | "segments") =>
    new Map((before?.[list] ?? []).map((member) => [member.name, member.meta]));
  const mPrev = beforeMap("measures");
  for (const measure of after.measures ?? []) {
    checkMetaKeys(
      `measure ${measure.name}`,
      measure.meta,
      mPrev.get(measure.name),
      MeasureMetaSchema,
    );
    checkRollingWindow(measure);
  }
  const dPrev = beforeMap("dimensions");
  for (const dimension of after.dimensions ?? []) {
    checkMetaKeys(
      `dimension ${dimension.name}`,
      dimension.meta,
      dPrev.get(dimension.name),
      DimensionMetaSchema,
    );
    checkDimensionGranularities(dimension);
  }
  const sPrev = beforeMap("segments");
  for (const segment of after.segments ?? []) {
    checkMetaKeys(
      `segment ${segment.name}`,
      segment.meta,
      sPrev.get(segment.name),
      SegmentMetaSchema,
    );
  }
}

export interface ValidatedSchema {
  readonly normalizedText: string;
  readonly after: StrictModelCube;
}

/** Parses and structurally validates a proposed Cube YAML file for `cubeName`. */
export function validateCubeYamlSchema({
  cubeName,
  rawText,
  beforeFileText,
  before,
}: {
  readonly cubeName: string;
  readonly rawText: string;
  readonly beforeFileText: string | undefined;
  readonly before: ModelCube | undefined;
}): ValidatedSchema {
  if (before === undefined && (cubeName === CALENDAR || cubeName === COVERAGE_CUBE)) {
    throw invalidInput(
      `${cubeName} is managed by Dipper and cannot be created with cube.yaml.draft.`,
    );
  }
  if (before !== undefined && (isCalendar(before) || before.name === COVERAGE_CUBE)) {
    throw invalidInput(
      `${before.name} is managed by Dipper and cannot be edited with cube.yaml.draft.`,
    );
  }
  const normalizedText = normalizeNewlines(rawText);
  checkYamlSyntax(normalizedText, cubeName);
  const raw = parseRawFile(normalizedText);
  checkMultiCubeFile(raw.cubes, cubeName, beforeFileText);
  const target = raw.cubes.find((cube) => cube.name === cubeName);
  if (target === undefined) {
    throw invalidInput(`The YAML file must define the cube named ${cubeName}.`);
  }
  if (!Value.Check(StrictCube, target)) {
    throw invalidInput(`Invalid cube ${cubeName}: ${describeErrors(StrictCube, target)}`);
  }
  checkCubeMetaAndMembers(target, before);
  return { normalizedText, after: target };
}
