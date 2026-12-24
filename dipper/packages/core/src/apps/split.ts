// Ad-hoc splitting for scalar Cube datasets: lists eligible split dimensions across reachable
// cubes/views and converts browser slice filters safely without ref expansion.
import type { Context } from "../command.ts";
import type { Meta } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { maskedMembers } from "../cube/personal.ts";
import type { Filter } from "../cube/schema.ts";
import { titleOf, wordingOf } from "../cube/wording.ts";
import { shortName } from "../cube/view-reach.ts";
import { EMPTY_REACH, readModelReach, type ModelReach } from "../model/view-reach.ts";
import {
  type DatasetSlice,
  type SplitDimension,
  type SplitDimensionsResult,
  isDerived,
  parseRef,
  type App,
  type CubeDataset,
  type Dataset,
  type DatasetFilter,
} from "@dipper/contracts";
import { findDataset } from "./run-find.ts";

function cubeOf(member: string): string {
  return member.split(".")[0] ?? "";
}

/** Why a dataset can't be split ad hoc by a dimension, or undefined when it can. */
export function unsplittable(name: string, dataset: Dataset): string | undefined {
  if (isDerived(dataset)) {
    return `dataset ${name} is derived, and Dipper can't split custom SQL by a dimension.`;
  }
  if ((dataset.measures ?? []).length === 0) {
    return `dataset ${name} has no measure to split.`;
  }
  if (dataset.timeDimension?.granularity !== undefined) {
    return `dataset ${name} is already grouped by ${dataset.timeDimension.granularity}.`;
  }
  if ((dataset.dimensions ?? []).length > 0) {
    return `dataset ${name} is already grouped by ${(dataset.dimensions ?? []).join(", ")}.`;
  }
  return undefined;
}

/** Converts literal browser slices to Cube filters without ref expansion. */
export function sliceFilters(slice: readonly DatasetSlice[] | undefined): Filter[] {
  if (slice === undefined) {
    return [];
  }
  return slice.map(({ member, value }) =>
    value === null
      ? { member, operator: "notSet" }
      : { member, operator: "equals", values: [value] },
  );
}

/**
 * Groups a scalar Cube dataset by `dimension`, sorted descending by its primary measure. The
 * dataset's own limit and order were for its one row.
 */
export function splitDataset(
  { limit: _limit, order: _order, ...dataset }: CubeDataset,
  dimension: string,
): CubeDataset {
  const primary = dataset.measures?.[0];
  return {
    ...dataset,
    dimensions: [dimension],
    ...(primary === undefined ? {} : { order: [[primary, "desc"]] }),
  };
}

function requiredDimensions(filters: readonly DatasetFilter[]): string[] {
  return filters.flatMap((filter) => {
    if ("and" in filter) {
      return requiredDimensions(filter.and);
    }
    if (
      "member" in filter &&
      filter.operator === "equals" &&
      filter.values?.length === 1 &&
      parseRef(filter.values[0]) === undefined
    ) {
      return [filter.member];
    }
    return [];
  });
}

function pinnedDimensions(dataset: CubeDataset): ReadonlySet<string> {
  return new Set(requiredDimensions(dataset.filters ?? []));
}

function isReachableCube(
  cubeName: string,
  measureCubes: ReadonlySet<string>,
  reach: ModelReach,
): boolean {
  if (measureCubes.has(cubeName)) {
    return true;
  }
  return reach.cubes.size > 0 && [...measureCubes].every((mc) => reach.canReach(mc, cubeName));
}

function viewAllowsSplit(
  cubeName: string,
  dimName: string,
  measures: readonly string[],
  reach: ModelReach,
): boolean {
  const view = reach.views.get(cubeName);
  if (view?.isMultiFact !== true) {
    return true;
  }
  const dimShort = shortName(dimName);
  return measures.every((measure) => view.canSplit(shortName(measure), dimShort));
}

interface CollectContext {
  readonly dataset: CubeDataset;
  readonly measureCubes: ReadonlySet<string>;
  readonly reach: ModelReach;
  readonly personal: ReadonlySet<string>;
  readonly pinned: ReadonlySet<string>;
}

function cubeSplitDimensions(cube: Meta["cubes"][number], ctx: CollectContext): SplitDimension[] {
  const { dataset, measureCubes, reach, personal, pinned } = ctx;
  if (!isReachableCube(cube.name, measureCubes, reach)) {
    return [];
  }
  const measures = dataset.measures ?? [];
  const cubeTitle = cube.title ?? cube.name;
  const out: SplitDimension[] = [];
  for (const dim of cube.dimensions) {
    if (
      dim.type !== "time" &&
      !personal.has(dim.name) &&
      wordingOf(dim.meta).unlisted !== true &&
      !pinned.has(dim.name) &&
      viewAllowsSplit(cube.name, dim.name, measures, reach)
    ) {
      out.push({ name: dim.name, title: titleOf(dim), cube: cube.name, cubeTitle });
    }
  }
  return out;
}

function sortDimensions(
  dimensions: readonly SplitDimension[],
  measureCubes: ReadonlySet<string>,
): SplitDimension[] {
  const deduped = new Map<string, SplitDimension>();
  for (const dim of dimensions) {
    if (!deduped.has(dim.name)) {
      deduped.set(dim.name, dim);
    }
  }
  return [...deduped.values()].toSorted((a, b) => {
    const aSame = measureCubes.has(a.cube);
    const bSame = measureCubes.has(b.cube);
    if (aSame !== bSame) {
      return aSame ? -1 : 1;
    }
    if (!aSame && a.cubeTitle !== b.cubeTitle) {
      return a.cubeTitle.localeCompare(b.cubeTitle);
    }
    return a.title.localeCompare(b.title);
  });
}

/** Lists public, non-time dimensions eligible to split `request.dataset` ad hoc. */
export async function listSplitDimensions(
  context: Context,
  request: { readonly app: App; readonly dataset: string },
): Promise<SplitDimensionsResult> {
  const dataset = findDataset(request.app, request.dataset);
  if (isDerived(dataset) || unsplittable(request.dataset, dataset) !== undefined) {
    return { dimensions: [] };
  }
  const [meta, reach] = await Promise.all([
    visibleMeta(context),
    readModelReach(context.repoDir).catch((): ModelReach => EMPTY_REACH),
  ]);
  const measureCubes = new Set((dataset.measures ?? []).map(cubeOf));
  const ctx: CollectContext = {
    dataset,
    measureCubes,
    reach,
    personal: maskedMembers(meta, context.person.scopes),
    pinned: pinnedDimensions(dataset),
  };
  const collected = meta.cubes.flatMap((cube) => cubeSplitDimensions(cube, ctx));
  return { dimensions: sortDimensions(collected, measureCubes) };
}
