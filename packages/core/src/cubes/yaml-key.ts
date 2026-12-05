// Primary-key validation for Cube YAML authoring: enforces at most one primary_key (required on
// new cubes and cubes with joins), rejects lookup columns as keys, and builds a Cube keyCheck
// whenever the key is new/changed and not a dbt-tested bare or joinedKeySql key.
import { isMap, isSeq, parseDocument, YAMLMap, YAMLSeq } from "yaml";
import type { Context } from "../command.ts";
import { invalidInput } from "../errors.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import type { ModelCube, ModelMember } from "../model/model.ts";
import type { KeyCount } from "./key-change.ts";
import { joinedKeySql, keySql, testsKey } from "./key-sql.ts";
import type { CubeMart } from "./reads.ts";
import type { MemberReads } from "./yaml-sql.ts";

export interface ValidatedKey {
  readonly key: { readonly column: string; readonly tested: boolean } | undefined;
  readonly keyCheck: KeyCount | undefined;
  readonly warnings: readonly string[];
}

const BARE_COLUMN = /^(?:\{CUBE\}\.)?([A-Za-z_][A-Za-z0-9_]*)$/;

function appendMeasure(seq: YAMLSeq, item: Record<string, unknown>): void {
  const map = new YAMLMap();
  for (const [k, v] of Object.entries(item)) {
    map.set(k, v);
  }
  seq.add(map);
}

function buildCountDraft(
  file: string,
  text: string,
  cubeName: string,
  keyCountSql: string,
): { readonly file: string; readonly text: string } {
  const doc = parseDocument(text);
  const cubes = doc.get("cubes", true);
  if (isSeq(cubes)) {
    const target = cubes.items.find((item) => isMap(item) && item.get("name") === cubeName);
    if (isMap(target)) {
      target.delete("access_policy");
      const existing = target.get("measures", true);
      const seq = isSeq(existing) ? existing : new YAMLSeq();
      if (!isSeq(existing)) {
        target.set("measures", seq);
      }
      appendMeasure(seq, { name: "dipper_rows", type: "count" });
      appendMeasure(seq, { name: "dipper_keys", sql: keyCountSql, type: "count_distinct" });
    }
  }
  return { file, text: doc.toString() };
}

function keyShapeOf(
  keyName: string,
  sql: string,
  columns: readonly string[],
): { readonly cols: readonly string[]; readonly display: string; readonly standard: boolean } {
  const trimmed = sql.trim();
  const bare = BARE_COLUMN.exec(trimmed)?.[1];
  if (bare !== undefined) {
    return { cols: [bare], display: bare, standard: true };
  }
  if (columns.length > 1 && trimmed === joinedKeySql(columns)) {
    return { cols: columns, display: columns.join(", "), standard: true };
  }
  return { cols: columns, display: keyName, standard: false };
}

function mustNotUseLookupKey(
  cubeName: string,
  mart: CubeMart | undefined,
  keyCols: readonly string[],
): void {
  if (mart === undefined) {
    return;
  }
  const lookupCol = keyCols.find((col) =>
    mart.columns.some((each) => each.name === col && each.from.mart !== mart.name),
  );
  if (lookupCol !== undefined) {
    throw invalidInput(
      `${lookupCol} comes from a lookup, so it cannot be ${cubeName}'s primary key.`,
    );
  }
}

function isKeyChanged(
  before: ModelCube | undefined,
  keyDim: ModelMember,
  sourceChanged: boolean,
): boolean {
  if (before === undefined || sourceChanged) {
    return true;
  }
  const prevKeys = (before.dimensions ?? []).filter((dimension) => dimension.primary_key === true);
  const [prevKey] = prevKeys;
  return (
    prevKeys.length !== 1 ||
    prevKey?.name !== keyDim.name ||
    (prevKey.sql ?? "").trim() !== (keyDim.sql ?? "").trim()
  );
}

function cubeRequiresKey(before: ModelCube | undefined, after: ModelCube): boolean {
  if (before === undefined) {
    return true;
  }
  const prevJoinNames = new Set((before.joins ?? []).map((j) => j.name));
  const addedJoin = (after.joins ?? []).some((j) => !prevJoinNames.has(j.name));
  const hadKey = (before.dimensions ?? []).some((d) => d.primary_key === true);
  return addedJoin || (hadKey && (after.joins ?? []).length > 0);
}

function findSinglePrimaryKey(
  before: ModelCube | undefined,
  after: ModelCube,
): ModelMember | undefined {
  const keys = (after.dimensions ?? []).filter((dimension) => dimension.primary_key === true);
  if (keys.length > 1) {
    throw invalidInput(`${after.name} has more than one primary_key dimension; keep only one.`);
  }
  const [keyDim] = keys;
  if (keyDim === undefined && cubeRequiresKey(before, after)) {
    throw invalidInput(`${after.name} needs a dimension with primary_key: true.`);
  }
  return keyDim;
}

function buildKeyCheckPlan(
  context: Pick<Context, "cube">,
  input: {
    readonly file: string;
    readonly text: string;
    readonly beside?: DraftFile["beside"];
    readonly cubeName: string;
    readonly keyDimName: string;
    readonly shape: ReturnType<typeof keyShapeOf>;
  },
): ValidatedKey {
  const { file, text, beside, cubeName, keyDimName, shape } = input;
  const countSql = shape.standard
    ? keySql(shape.cols, context.cube.warehouse)
    : `{CUBE}.${keyDimName}`;
  const warning = shape.standard
    ? `dbt doesn't test ${shape.display} as unique and never empty, so Cube counts it before publishing.`
    : `${cubeName}.${keyDimName} uses a custom primary_key expression, so Cube counts it before publishing.`;
  return {
    key: { column: shape.display, tested: false },
    keyCheck: {
      ...buildCountDraft(file, text, cubeName, countSql),
      ...(beside !== undefined && beside.length > 0 ? { beside } : {}),
      rows: `${cubeName}.dipper_rows`,
      keys: `${cubeName}.dipper_keys`,
      columns: shape.cols,
    },
    warnings: [warning],
  };
}

/** Validates the cube's primary_key dimension and prepares a Cube uniqueness check when needed. */
export function validateCubeYamlKey(
  context: Pick<Context, "cube">,
  input: {
    readonly file: string;
    readonly text: string;
    readonly beside?: DraftFile["beside"];
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly mart: CubeMart | undefined;
    readonly readsByMember: ReadonlyMap<string, MemberReads>;
    readonly sourceChanged: boolean;
  },
): ValidatedKey {
  const { file, text, beside, before, after, mart, readsByMember, sourceChanged } = input;
  const keyDim = findSinglePrimaryKey(before, after);
  if (keyDim === undefined) {
    return { key: undefined, keyCheck: undefined, warnings: [] };
  }
  const keyCols = readsByMember.get(`dimension:${keyDim.name}`)?.columns ?? [];
  mustNotUseLookupKey(after.name, mart, keyCols);
  const shape = keyShapeOf(keyDim.name, keyDim.sql ?? "", keyCols);
  const tested = mart !== undefined && shape.standard && testsKey(mart, shape.cols);
  if (!isKeyChanged(before, keyDim, sourceChanged) || tested) {
    return { key: { column: shape.display, tested }, keyCheck: undefined, warnings: [] };
  }
  return buildKeyCheckPlan(context, {
    file,
    text,
    ...(beside === undefined ? {} : { beside }),
    cubeName: after.name,
    keyDimName: keyDim.name,
    shape,
  });
}
