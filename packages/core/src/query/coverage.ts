// Each result's asOf: the time up to which the data it reads is known to be complete. Each cube
// names the sources it reads in its meta, and the coverage cube holds each source's time, which
// dbt builds from the loads' run records (concept/data-stack.md#freshness). A cube whose sources
// build on another schedule names its own coverage cube, as landing pages do.
import Type from "typebox";
import { Value } from "typebox/value";
import { DIPPER_GROUP } from "../access/access.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun, loadMeta, loadQuery } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import { ManagedView, viewCoverageMeta } from "./view-coverage.ts";

const COVERAGE = "coverage";
const CoverageMeta = Type.Object({
  sources: Type.Optional(Type.Array(Type.String())),
  coverage: Type.Optional(Type.String()),
});

/**
 * The oldest coverage among the sources the members' cubes read, as an ISO instant. Null when a
 * cube names no sources or a source's coverage isn't known. Read it before the data, so the data
 * is at least as complete.
 */
export async function coverageOf(
  context: Context,
  members: readonly string[],
): Promise<string | null> {
  const reads = await sourcesOf(context, members);
  if (reads === null) {
    return null;
  }
  const times = await coverageTimes(context, reads.keys());
  let oldest: string | null = null;
  for (const [cube, sources] of reads) {
    const bySource = times.get(cube);
    for (const source of sources) {
      const until = bySource?.get(source);
      if (typeof until !== "string") {
        return null;
      }
      // The times share one format, so the earliest sorts first.
      if (oldest === null || until < oldest) {
        oldest = until;
      }
    }
  }
  return oldest;
}

/** Read independent schedules together, bounding the work even for a whole model. */
const COVERAGE_BATCH = 4;

async function coverageTimes(context: Context, cubes: Iterable<string>) {
  const times = new Map<string, Map<unknown, unknown>>();
  const names = [...new Set(cubes)];
  if (names.length === 0) {
    return times;
  }
  const present = await coverageCubes(context);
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
async function coverageCubes(context: Context): Promise<ReadonlySet<string>> {
  const meta = await loadMeta(context.cube, [DIPPER_GROUP], context.signal);
  return new Set(meta.cubes.map((cube) => cube.name));
}

/**
 * Each source's time in the coverage cube named `cube`. A model without that cube provides no
 * coverage, so every source it would hold is unknown. So is every source of a coverage cube Cube
 * can't run: Pipelines makes the relation it reads on a source's first publish, and a result with
 * no known freshness is still a result.
 */
async function timesIn(
  context: Context,
  cube: string,
  present: ReadonlySet<string>,
): Promise<Map<unknown, unknown>> {
  if (!present.has(cube)) {
    return new Map();
  }
  const source = `${cube}.source`;
  const completeUntil = `${cube}.complete_until`;
  try {
    const { rows } = await loadQuery(context.cube, {
      query: { dimensions: [source, completeUntil] },
      groups: [DIPPER_GROUP],
      timezone: "UTC",
      signal: context.signal,
      modelGroups: async () => modelGroups(context.repoDir),
    });
    return new Map(rows.map((row) => [row[source], row[completeUntil]]));
  } catch (error) {
    if (cubeCouldNotRun(error)) {
      return new Map();
    }
    throw error;
  }
}

/**
 * The sources the members' cubes read, by coverage cube. A managed view reads from the cubes on
 * its published paths. If any cube is missing or names no sources, freshness is unknown.
 */
async function sourcesOf(
  context: Context,
  members: readonly string[],
): Promise<Map<string, Set<string>> | null> {
  const meta = await loadMeta(context.cube, context.person.groups, context.signal);
  const named = new Map(meta.cubes.map((cube) => [cube.name, cube]));
  const names = new Set(members.map((member) => member.split(".", 1)[0] ?? member));
  const cubes = [...names].map((name) => named.get(name));
  const views = cubes.flatMap((cube) => (Value.Check(ManagedView, cube) ? [cube.name] : []));
  const managed = views.length === 0 ? undefined : await viewCoverageMeta(context.repoDir, views);
  const metadata = cubes.flatMap((cube) =>
    Value.Check(ManagedView, cube) ? (managed?.get(cube.name) ?? [undefined]) : [cube?.meta],
  );
  const reads = new Map<string, Set<string>>();
  for (const info of metadata) {
    const { sources = [], coverage = COVERAGE } = Value.Check(CoverageMeta, info) ? info : {};
    if (sources.length === 0) {
      return null;
    }
    const needed = reads.get(coverage) ?? new Set<string>();
    for (const source of sources) {
      needed.add(source);
    }
    reads.set(coverage, needed);
  }
  return reads.size === 0 ? null : reads;
}

/** How far one source is known to be complete, and the cubes the person sees that read it. */
export interface SourceCoverage {
  readonly source: string;
  /** Unset when the source has no row in its coverage cube. */
  readonly completeUntil?: string;
  readonly cubes: string[];
}

/**
 * Every source the cubes the person's groups see read, by name. A cube the person can't see adds
 * nothing, so its sources stay unnamed. Each coverage cube is read once.
 */
export async function freshnessOf(context: Context): Promise<SourceCoverage[]> {
  const meta = await loadMeta(context.cube, context.person.groups, context.signal);
  const readers = new Map<string, { coverage: string; cubes: string[] }>();
  for (const { name, meta: { sources = [], coverage = COVERAGE } = {} } of meta.cubes) {
    for (const source of sources) {
      const cubes = readers.get(source)?.cubes ?? [];
      cubes.push(name);
      readers.set(source, { coverage, cubes });
    }
  }
  const times = await coverageTimes(
    context,
    [...readers.values()].map((reader) => reader.coverage),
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
