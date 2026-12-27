// Each result's asOf: the time up to which the data it reads is known to be complete. Each cube
// names the sources it reads. A report's coverage cube must describe the published data,
// not a more recent load into raw tables (docs/cube-conventions.md#coverage).
import Type from "typebox";
import { Value } from "typebox/value";
import { DIPPER_GROUP } from "../access/access.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun, loadMeta, loadQuery, type Meta } from "../cube/client.ts";
import { modelGroups, visibleMeta } from "../cube/request.ts";
import { sharedReads } from "../cube/shared-reads.ts";
import { COVERAGE_RELATION } from "../cube/built-in.ts";
import { readModel, type Located, type ModelCube } from "../model/model.ts";
import { ifRefused } from "../errors.ts";
import { coverageInputs, type CubeCoverageMeta } from "./view-coverage.ts";

const COVERAGE = "coverage";
const CoverageMeta = Type.Object({
  sources: Type.Optional(Type.Array(Type.String())),
  coverage: Type.Optional(Type.String()),
});
const ReferenceMeta = Type.Object({
  reference: Type.Record(Type.String(), Type.Unknown()),
});

/** Static reference cubes (calendar, geography) carry no source loads of their own. */
function isStaticReferenceCube(name: string | undefined, meta: unknown): boolean {
  return name === "calendar" || Value.Check(ReferenceMeta, meta);
}

/**
 * The oldest coverage among the sources the members' cubes read, as an ISO instant. Null when a
 * cube names no sources or a source's coverage isn't known. Read it before the data, so the data
 * is at least as complete.
 */
export async function coverageOf(
  context: Context,
  members: readonly string[],
): Promise<string | null> {
  return (await reportCoverage(context, members))?.asOf ?? null;
}

/** A summary tracks every contributing publication, even when the oldest one stays put. */
export async function reportCoverage(
  context: Context,
  members: readonly string[],
): Promise<{ asOf: string; publications: string[] } | null> {
  const reads = await sourcesOf(context, members);
  if (reads === null) {
    return null;
  }
  const times = await coverageTimes(context, reads.keys(), "report");
  const publications: string[] = [];
  for (const [cube, sources] of reads) {
    const bySource = times.get(cube);
    for (const source of sources) {
      const until = bySource?.get(source);
      if (typeof until !== "string") {
        return null;
      }
      publications.push(until);
    }
  }
  // The times share one format, so the earliest sorts first.
  const asOf = publications.toSorted()[0];
  return asOf === undefined ? null : { asOf, publications };
}

/** Older generated cubes also point straight at this relation. It is evidence
 * for freshness.list, not for any reporting table built from those sources. */
const RAW_COVERAGE = COVERAGE_RELATION.split(".")
  .map((name) => `"?${name}"?`)
  .join(String.raw`\s*\.\s*`);
const RAW_COVERAGE_TABLE = new RegExp(String.raw`(?:^|\.)\s*${RAW_COVERAGE}$`, "iu");
const RAW_COVERAGE_SQL = new RegExp(String.raw`\b${RAW_COVERAGE}\b`, "iu");

/** Whether each cube reads that relation. A cube can hold megabytes of SQL, so read it once. */
const readsRaw = new WeakMap<ModelCube, boolean>();

function readsRawCoverage(cube: ModelCube): boolean {
  const known = readsRaw.get(cube);
  if (known !== undefined) {
    return known;
  }
  const reads =
    RAW_COVERAGE_TABLE.test(cube.sql_table?.trim() ?? "") || RAW_COVERAGE_SQL.test(cube.sql ?? "");
  // A cube nothing else can change, as every cube from readModel is.
  if (Object.isFrozen(cube)) {
    readsRaw.set(cube, reads);
  }
  return reads;
}

/** A malformed model can't tell us which coverage tables are safe for reports. */
async function coverageModel({ repoDir, modelEdits }: Context): Promise<Located[] | undefined> {
  return readModel(repoDir, modelEdits).catch(ifRefused(undefined, "invalid_file"));
}

/** Only rows read after the evidence may carry its time. A cached result may
 * have been computed before publication, even with up-to-date refresh keys. */
export function afterCoverage<T extends Context>(
  context: T,
  asOf: string | null,
): { readonly context: T; readonly asOf: string | null } {
  const freshRows = { usedRollup: false };
  return {
    context: asOf === null ? context : { ...context, cube: { ...context.cube, freshRows } },
    // A rollup has its own build. Its input cutoffs aren't known, even
    // when its creation time is later than the publication.
    get asOf(): string | null {
      return freshRows.usedRollup ? null : asOf;
    },
  };
}

/** Read independent schedules together, bounding the work even for a whole model. */
const COVERAGE_BATCH = 4;

async function coverageTimes(
  context: Context,
  cubes: Iterable<string>,
  scope: "source" | "report",
) {
  const times = new Map<string, Times>();
  const names = [...new Set(cubes)];
  if (names.length === 0) {
    return times;
  }
  const present = await coverageCubes(context, scope);
  for (let i = 0; i < names.length; i += COVERAGE_BATCH) {
    const batch = names.slice(i, i + COVERAGE_BATCH);
    await Promise.all(
      batch.map(async (cube) => {
        times.set(cube, await timesIn(context, cube, present));
      }),
    );
  }
  return times;
}

/**
 * The coverage cubes the model has. Only Dipper's own group sees them, so they are looked up as
 * that group, not as the person.
 */
async function coverageCubes(
  context: Context,
  scope: "source" | "report",
): Promise<ReadonlySet<string>> {
  const meta = await loadMeta(context.cube, [DIPPER_GROUP], context.signal);
  return new Set(
    meta.cubes
      .filter((cube) => scope === "source" || cube.meta?.report_coverage === true)
      .map((cube) => cube.name),
  );
}

/** Each source's time in a coverage cube, by source. */
type Times = ReadonlyMap<unknown, unknown>;

/**
 * The times are the same for everyone, so requests that need them at once share one read. Never
 * share the rows of a query this way: a request that has just read its coverage could join rows
 * read before that coverage, and date them later than they are.
 */
const timeReads = sharedReads<Times>();

/** Whom shared reads take turns as. As one person's, they would wait behind all that person asked. */
const COVERAGE_OWNER = "coverage";

/**
 * Each source's time in the coverage cube named `cube`. A model without that cube provides no
 * coverage, so every source it would hold is unknown.
 */
async function timesIn(
  context: Context,
  cube: string,
  present: ReadonlySet<string>,
): Promise<Times> {
  if (!present.has(cube)) {
    return new Map();
  }
  return timeReads(context.cube, [cube], context.signal, async (stop) =>
    readTimes(context, cube, stop),
  );
}

/**
 * Reads a coverage cube, for every request waiting for it, until the signal says none is. Every
 * source of a coverage cube Cube can't run is unknown: Dipper Connectors makes the relation it reads on
 * a source's first publish, and a result with no known freshness is still a result.
 */
async function readTimes(context: Context, cube: string, signal: AbortSignal): Promise<Times> {
  const source = `${cube}.source`;
  const completeUntil = `${cube}.complete_until`;
  try {
    const freshRows = { usedRollup: false };
    const { rows } = await loadQuery(
      { ...context.cube, owner: COVERAGE_OWNER, freshRows },
      {
        query: { dimensions: [source, completeUntil] },
        groups: [DIPPER_GROUP],
        timezone: "UTC",
        signal,
        modelGroups: async () => modelGroups(context.repoDir),
      },
    );
    return freshRows.usedRollup
      ? new Map()
      : new Map(rows.map((row) => [row[source], row[completeUntil]]));
  } catch (error) {
    if (cubeCouldNotRun(error)) {
      return new Map();
    }
    throw error;
  }
}

function recordCubeSources(
  reads: Map<string, Set<string>>,
  { name, meta }: CubeCoverageMeta,
): boolean {
  const { sources = [], coverage = COVERAGE } = Value.Check(CoverageMeta, meta) ? meta : {};
  if (sources.length === 0) {
    return isStaticReferenceCube(name, meta);
  }
  const needed = reads.get(coverage) ?? new Set<string>();
  for (const source of sources) {
    needed.add(source);
  }
  reads.set(coverage, needed);
  return true;
}

/**
 * The sources the members' cubes read, by coverage cube. A managed view reads from the cubes on
 * its paths. Static reference cubes add no sources. Report coverage is unknown if any other
 * cube is missing, names no sources or relies on raw load times.
 */
async function sourcesOf(
  context: Context,
  members: readonly string[],
): Promise<Map<string, Set<string>> | null> {
  const meta = await visibleMeta(context);
  const named = new Map(meta.cubes.map((cube) => [cube.name, cube]));
  const names = new Set(members.map((member) => member.split(".", 1)[0] ?? member));
  const cubes = [...names].map((name) => named.get(name));
  // View paths and the raw-coverage check must describe the same model. Defer the read so
  // queries with no sources still skip the model entirely.
  let loading: Promise<Located[] | undefined> | undefined;
  const model = async () => (loading ??= coverageModel(context));
  const entries = await coverageInputs(context, cubes, model);
  const reads = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!recordCubeSources(reads, entry)) {
      return null;
    }
  }
  if (reads.size === 0) {
    return null;
  }
  const sources = await model();
  return sources === undefined ||
    sources.some(({ cube }) => reads.has(cube.name) && readsRawCoverage(cube))
    ? null
    : reads;
}

/** How far one source is known to be complete, and the cubes the person sees that read it. */
export interface SourceCoverage {
  readonly source: string;
  /** Unset when the source has no row in its coverage cube. */
  readonly completeUntil?: string;
  readonly cubes: string[];
}

/** Which visible cubes read each source and where to find its latest load. */
function sourceReaders(meta: Meta, model: readonly Located[] | undefined) {
  // Keep using the generated source cube even when every visible report
  // has opted into a separate, potentially older publication.
  const live = model?.some(({ cube }) => cube.name === COVERAGE && readsRawCoverage(cube)) === true;
  const readers = new Map<string, { coverage: string; cubes: string[] }>();
  for (const { name, meta: { sources = [], coverage = COVERAGE } = {} } of meta.cubes) {
    for (const source of sources) {
      const cubes = readers.get(source)?.cubes ?? [];
      cubes.push(name);
      readers.set(source, { coverage: live ? COVERAGE : coverage, cubes });
    }
  }
  return readers;
}

/**
 * Every source the cubes the person's groups see read, by name. A cube the person can't see adds
 * nothing, so its sources stay unnamed. Each coverage cube is read once.
 */
export async function freshnessOf(
  context: Context,
  published?: { readonly meta: Meta; readonly model: readonly Located[] },
): Promise<SourceCoverage[]> {
  const meta = published?.meta ?? (await visibleMeta(context));
  // Lineage already read the published files. Drafts need their own overlaid model.
  const model =
    published !== undefined && context.modelEdits === undefined
      ? published.model
      : await coverageModel(context);
  const readers = sourceReaders(meta, model);
  const times = await coverageTimes(
    context,
    [...readers.values()].map((reader) => reader.coverage),
    "source",
  );
  return [...readers]
    .map(([source, { coverage, cubes }]): SourceCoverage => {
      const until = times.get(coverage)?.get(source);
      return {
        source,
        ...(typeof until === "string" ? { completeUntil: until } : {}),
        cubes: cubes.toSorted(),
      };
    })
    .toSorted((a, b) => a.source.localeCompare(b.source));
}
