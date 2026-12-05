// Master semantic diff planner for Cube YAML authoring: orchestrates schema, source, join,
// SQL, key, and access checks, enforces drift, in-use guards, unique titles, view safety, and
// term retirement, and produces checkedInputs for atomic publishChecked commits.
import { createHash } from "node:crypto";
import Type from "typebox";
import { Value } from "typebox/value";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { CommandError } from "../errors.ts";
import { readSchemas, type Mart } from "../marts/dbt.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { readModel, type Located, type ModelCube } from "../model/model.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { repoText } from "../repo/files.ts";
import { TERMS_FILE } from "../terms/file.ts";
import type { Term } from "../terms/term.ts";
import { martsOrNone, type Dated } from "./calendar-join.ts";
import { COVERAGE_FILE } from "./coverage-file.ts";
import type { JoinPlan } from "./join.ts";
import type { KeyCount } from "./key-change.ts";
import type { LookupCount } from "./lookup-plan.ts";
import { AUDIENCE_DRAFTS } from "./stored.ts";
import { validateCubeYamlAccess, type ValidatedAccess } from "./yaml-access.ts";
import {
  calcChangedMeasures,
  changedCubeFields,
  checkInUseGuards,
  checkUniqueTitles,
  collectUsesAndRetires,
  diffNamedList,
} from "./yaml-diff.ts";
import { normalizeNewlines, type CubeYamlDraft } from "./yaml-draft.ts";
import { validateCubeYamlJoins, type ValidatedJoins } from "./yaml-joins.ts";
import { validateCubeYamlKey, type ValidatedKey } from "./yaml-key.ts";
import type { CubeYamlAudienceChange, CubeYamlSummary } from "./yaml-preview-result.ts";
import { validateCubeYamlSchema } from "./yaml-schema.ts";
import { validateCubeYamlSource, type ValidatedSource } from "./yaml-source.ts";
import { analyzeCubeYamlSql, checkCubeYamlSqlRefs, type ValidatedSql } from "./yaml-sql.ts";

export interface CubeYamlPlan extends DraftFile {
  readonly name: string;
  readonly title: string;
  readonly file: string;
  readonly text: string;
  readonly beside: Dated["beside"];
  readonly checkedInputs: string;
  readonly changes: boolean;
  readonly drifted: boolean;
  readonly beforeText: string | undefined;
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly summary: CubeYamlSummary;
  readonly audience: CubeYamlAudienceChange;
  readonly uses: readonly string[];
  readonly retires: readonly Term[];
  readonly warnings: readonly string[];
  readonly key: { readonly column: string; readonly tested: boolean } | undefined;
  readonly keyCheck: KeyCount | undefined;
  readonly lookupCounts: readonly LookupCount[];
  readonly joinPlans: readonly JoinPlan[];
  readonly onCalendar: boolean;
  readonly calculationChanged: readonly string[];
  readonly table: string | undefined;
  readonly sources: readonly string[] | undefined;
}

export const sha256Hex = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

async function competingTypedDraftsWarning(context: Context, cubeName: string): Promise<string[]> {
  const stores = [
    ["metric", METRIC_DRAFTS],
    ["segment", SEGMENT_DRAFTS],
    ["dimension", DIMENSION_DRAFTS],
    ["cube.access", AUDIENCE_DRAFTS],
  ] as const;
  const found: string[] = [];
  for (const [noun, drafts] of stores) {
    const rows = (await drafts.store(context)?.list()) ?? [];
    for (const row of rows) {
      if (row.name === cubeName || row.name.startsWith(`${cubeName}.`)) {
        found.push(`${noun} ${row.name}`);
      }
    }
  }
  return found.length === 0
    ? []
    : [
        `Open typed draft(s) on ${cubeName}: ${found.join(", ")}. Publishing this YAML draft may conflict with them.`,
      ];
}

async function safeSchemas(repoDir: string): Promise<Map<string, string>> {
  try {
    return await readSchemas(repoDir);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_found") {
      return new Map();
    }
    throw error;
  }
}

function buildCheckedInputs(input: {
  readonly liveHash: string | undefined;
  readonly beside: Dated["beside"];
  readonly coverageText: string | undefined;
  readonly termsText: string | undefined;
  readonly accessYaml: string;
  readonly otherModel: readonly Located[];
  readonly marts: readonly Mart[];
  readonly schemas: ReadonlyMap<string, string>;
}): string {
  return sha256Hex(
    JSON.stringify({
      liveHash: input.liveHash,
      beside: input.beside,
      coverageText: input.coverageText,
      termsText: input.termsText,
      accessYaml: input.accessYaml,
      otherModel: input.otherModel.map(({ file, text }) => [file, text]),
      marts: input.marts,
      schemas: [...input.schemas.entries()],
    }),
  );
}

const SourcesMeta = Type.Object({ sources: Type.Optional(Type.Array(Type.String())) });

function sourcesOf(cube: ModelCube): readonly string[] | undefined {
  return Value.Check(SourcesMeta, cube.meta) ? cube.meta.sources : undefined;
}

async function resolveCubeTarget(
  context: Context,
  model: readonly Located[],
  draft: CubeYamlDraft,
  strictDrift: boolean | undefined,
): Promise<{
  readonly existing: Located | undefined;
  readonly file: string;
  readonly liveHash: string | undefined;
  readonly drifted: boolean;
}> {
  const existing = model.find(({ cube }) => cube.name === draft.cube);
  const file = existing?.file ?? `model/cubes/${draft.cube}.yml`;
  if (existing === undefined && (await repoText(context.repoDir, file)) !== undefined) {
    throw new CommandError("conflict", `${file} already exists in the client repo.`);
  }
  const beforeText = existing?.text;
  const liveHash = beforeText === undefined ? undefined : sha256Hex(normalizeNewlines(beforeText));
  const drifted = draft.baseHash !== liveHash;
  if (drifted && strictDrift === true) {
    throw new CommandError(
      "conflict",
      `${file} changed since this draft was started. Read the latest file with cube.get and re-draft before publishing.`,
    );
  }
  return { existing, file, liveHash, drifted };
}

interface PipelineResult {
  readonly source: ValidatedSource;
  readonly joins: ValidatedJoins;
  readonly sql: ValidatedSql;
  readonly keyResult: ValidatedKey;
  readonly access: ValidatedAccess;
}

async function validateStructureAndJoins(input: {
  readonly context: Context;
  readonly otherModel: readonly Located[];
  readonly marts: readonly Mart[];
  readonly schemas: ReadonlyMap<string, string>;
  readonly draft: CubeYamlDraft;
  readonly existing: Located | undefined;
  readonly file: string;
}): Promise<{ readonly source: ValidatedSource; readonly joins: ValidatedJoins }> {
  const { context, otherModel, marts, schemas, draft, existing, file } = input;
  const schema = validateCubeYamlSchema({
    cubeName: draft.cube,
    rawText: draft.yaml,
    beforeFileText: existing?.text,
    before: existing?.cube,
  });
  const source = validateCubeYamlSource(
    context,
    { otherModel, marts, schemas },
    { before: existing?.cube, after: schema.after },
  );
  const joins = await validateCubeYamlJoins(context, {
    file,
    text: schema.normalizedText,
    before: existing?.cube,
    after: schema.after,
    beforeFileText: existing?.text,
    otherModel,
    marts,
    sourceChanged: source.sourceChanged,
  });
  return { source, joins };
}

async function validateReadsAndGuards(input: {
  readonly context: Context;
  readonly publishedModel: readonly Located[];
  readonly otherModel: readonly Located[];
  readonly marts: readonly Mart[];
  readonly existing: Located | undefined;
  readonly file: string;
  readonly source: ValidatedSource;
  readonly joins: ValidatedJoins;
}): Promise<ValidatedSql> {
  const { context, publishedModel, otherModel, marts, existing, file, source, joins } = input;
  const readsByMember = await analyzeCubeYamlSql(context, {
    before: existing?.cube,
    after: joins.after,
    mart: source.mart,
    sourceChanged: source.sourceChanged,
  });
  await checkInUseGuards({
    context,
    publishedModel,
    before: existing?.cube,
    after: joins.after,
    readsByMember,
  });
  return checkCubeYamlSqlRefs(context, {
    file,
    after: joins.after,
    otherModel,
    mart: source.mart,
    marts,
    readsByMember,
  });
}

async function validateSqlKeyAccess(input: {
  readonly context: Context;
  readonly publishedModel: readonly Located[];
  readonly otherModel: readonly Located[];
  readonly marts: readonly Mart[];
  readonly accessYaml: string;
  readonly existing: Located | undefined;
  readonly file: string;
  readonly source: ValidatedSource;
  readonly joins: ValidatedJoins;
}): Promise<PipelineResult> {
  const { context, otherModel, accessYaml, existing, file, source, joins } = input;
  const sql = await validateReadsAndGuards(input);
  const keyResult = validateCubeYamlKey(context, {
    file,
    text: joins.text,
    beside: joins.beside,
    before: existing?.cube,
    after: joins.after,
    mart: source.mart,
    readsByMember: sql.readsByMember,
    sourceChanged: source.sourceChanged,
  });
  const access = validateCubeYamlAccess({
    before: existing?.cube,
    after: joins.after,
    otherModel,
    reading: source.reading,
    mart: source.mart,
    readsByMember: sql.readsByMember,
    accessYaml,
    sourceChanged: source.sourceChanged,
  });
  return { source, joins, sql, keyResult, access };
}

async function loadPlanInputs(context: Context) {
  const [model, marts, schemas, accessYaml, coverageText, termsText] = await Promise.all([
    readModel(context.repoDir),
    martsOrNone(context.repoDir),
    safeSchemas(context.repoDir),
    readAccessFile(context.repoDir),
    repoText(context.repoDir, COVERAGE_FILE),
    repoText(context.repoDir, TERMS_FILE),
  ]);
  return { model, marts, schemas, accessYaml, coverageText, termsText };
}

type PlanInputs = Awaited<ReturnType<typeof loadPlanInputs>>;
type CubeTarget = Awaited<ReturnType<typeof resolveCubeTarget>>;

function summarizePlan(
  before: ModelCube | undefined,
  joins: ValidatedJoins,
  access: ValidatedAccess,
): CubeYamlSummary {
  const diffList = (key: "measures" | "dimensions" | "segments" | "joins") =>
    diffNamedList(before?.[key] ?? [], joins.after[key] ?? []);
  return {
    measures: diffList("measures"),
    dimensions: diffList("dimensions"),
    segments: diffList("segments"),
    joins: diffList("joins"),
    cubeFields: changedCubeFields(before, joins.after),
    unflaggedPii: [...access.unflaggedPii],
  };
}

function buildPlanResult(
  inputs: PlanInputs,
  target: CubeTarget,
  pipeline: PipelineResult,
  meta: {
    readonly otherModel: readonly Located[];
    readonly summary: CubeYamlSummary;
    readonly uses: readonly string[];
    readonly retires: readonly Term[];
    readonly warnings: readonly string[];
  },
): CubeYamlPlan {
  const { existing, file, liveHash, drifted } = target;
  const { source, joins, sql, keyResult, access } = pipeline;
  const checkedInputs = buildCheckedInputs({
    liveHash,
    beside: joins.beside,
    ...inputs,
    otherModel: meta.otherModel,
  });
  return {
    name: joins.after.name,
    title: joins.after.title ?? joins.after.name,
    file,
    text: joins.text,
    beside: joins.beside,
    checkedInputs,
    changes: existing !== undefined,
    drifted,
    beforeText: existing?.text,
    before: existing?.cube,
    after: joins.after,
    summary: meta.summary,
    audience: access.audience,
    uses: meta.uses,
    retires: meta.retires,
    warnings: meta.warnings,
    key: keyResult.key,
    keyCheck: keyResult.keyCheck,
    lookupCounts: source.lookupCounts,
    joinPlans: joins.joinPlans,
    onCalendar: joins.onCalendar,
    calculationChanged: calcChangedMeasures(
      existing?.cube,
      joins.after,
      sql.readsByMember,
      source.sourceChanged,
    ),
    table: source.table,
    sources: sourcesOf(joins.after),
  };
}

async function collectAllWarnings(
  context: Context,
  target: CubeTarget,
  pipeline: PipelineResult,
  retireWarnings: readonly string[],
): Promise<string[]> {
  const drift = target.drifted
    ? [
        `${target.file} changed since this draft was started. Review and re-draft before publishing.`,
      ]
    : [];
  const typed = await competingTypedDraftsWarning(context, pipeline.joins.after.name);
  return [
    ...drift,
    ...typed,
    ...pipeline.source.warnings,
    ...pipeline.joins.warnings,
    ...pipeline.sql.warnings,
    ...pipeline.keyResult.warnings,
    ...pipeline.access.warnings,
    ...retireWarnings,
  ];
}

/** Plans and validates a Cube YAML draft against the current repository state. */
export async function planCubeYaml(
  context: Context,
  draft: CubeYamlDraft,
  options: { readonly strictDrift?: boolean } = {},
): Promise<CubeYamlPlan> {
  const inputs = await loadPlanInputs(context);
  const target = await resolveCubeTarget(context, inputs.model, draft, options.strictDrift);
  const otherModel = inputs.model.filter(({ cube }) => cube.name !== draft.cube);
  const { existing, file } = target;
  const { source, joins } = await validateStructureAndJoins({
    context,
    otherModel,
    marts: inputs.marts,
    schemas: inputs.schemas,
    draft,
    existing,
    file,
  });
  const pipeline = await validateSqlKeyAccess({
    context,
    publishedModel: inputs.model,
    otherModel,
    marts: inputs.marts,
    accessYaml: inputs.accessYaml,
    existing,
    file,
    source,
    joins,
  });
  checkUniqueTitles(existing?.cube, joins.after, otherModel);
  await refuseBrokenViews(context.repoDir, new Map([[file, joins.text]]));
  const summary = summarizePlan(existing?.cube, joins, pipeline.access);
  const { uses, retires, retireWarnings } = await collectUsesAndRetires({
    context,
    publishedModel: inputs.model,
    before: existing?.cube,
    after: joins.after,
    summary,
    loses: pipeline.access.audience.loses,
  });
  const warnings = await collectAllWarnings(context, target, pipeline, retireWarnings);
  return buildPlanResult(inputs, target, pipeline, {
    otherModel,
    summary,
    uses,
    retires,
    warnings,
  });
}
