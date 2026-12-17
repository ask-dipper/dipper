// The metrics in Cube's description of a model, as metric.list and Home read them
// (concept/metrics.md).
import { datasetMembers, type App } from "@dipper/contracts";
import type { Meta } from "../cube/client.ts";
import { titleOf, wordingOf, type MetaMember } from "../cube/wording.ts";
import { shortName, type ViewReach } from "../cube/view-reach.ts";
import type { ModelReach } from "../model/view-reach.ts";
import { catalogKeys } from "../model/match-names.ts";
import { DEFAULT_METRIC_ICON, type Metric } from "./result.ts";

function dimensionsForMeasure(
  dimensions: readonly MetaMember[],
  measureName: string,
  view: ViewReach | undefined,
): readonly MetaMember[] {
  if (view?.isMultiFact !== true) {
    return dimensions;
  }
  const shortMeasure = shortName(measureName);
  return dimensions.filter((dimension) => view.canSplit(shortMeasure, shortName(dimension.name)));
}

/**
 * Each measure in Cube's description of what the person's groups can query, with the apps among
 * these that read it. A target the groups can't query isn't in the description, so it isn't listed.
 */
export function metricsOf(meta: Meta, apps: readonly App[], reach?: ModelReach): Metric[] {
  const measures = meta.cubes.flatMap((cube) => cube.measures);
  const targets = Map.groupBy(measures, (measure) => wordingOf(measure.meta).targetFor);
  const readers = readersOf(apps);
  return meta.cubes.flatMap((cube) => {
    const view = reach?.views.get(cube.name);
    const defaultSplit = splitsOf(cube.dimensions);
    const defaultDate = dateOf(cube, cube.dimensions);
    return cube.measures.map((measure): Metric => {
      const allowed = dimensionsForMeasure(cube.dimensions, measure.name, view);
      const splitBy = view?.isMultiFact === true ? splitsOf(allowed) : defaultSplit;
      const date = view?.isMultiFact === true ? dateOf(cube, allowed) : defaultDate;
      return {
        ...describe(measure, date),
        targets: (targets.get(measure.name) ?? []).map(listed),
        apps: readers.get(measure.name) ?? [],
        splitBy,
      };
    });
  });
}

type Description = Omit<Metric, "targets" | "apps" | "splitBy">;

function describe(measure: MetaMember, date: string | undefined): Description {
  const { aliases = [], icon = DEFAULT_METRIC_ICON, ...wording } = wordingOf(measure.meta);
  return {
    ...listed(measure),
    icon,
    aliases,
    ...wording,
    ...(date === undefined ? {} : { date }),
  };
}

/** Home needs only the named measures and their dates, without the catalog's breakdowns. */
export function metricDescriptions(meta: Meta, names?: readonly string[]): Description[] {
  const only = names === undefined ? undefined : new Set(names);
  if (only?.size === 0) {
    return [];
  }
  return meta.cubes.flatMap((cube) => {
    const measures =
      only === undefined ? cube.measures : cube.measures.filter(({ name }) => only.has(name));
    if (measures.length === 0) {
      return [];
    }
    const date = dateOf(cube, cube.dimensions);
    return measures.map((measure) => describe(measure, date));
  });
}

/**
 * The metrics, each listed one saying which other listed metrics have its title
 * (concept/metrics.md#metrics). An unlisted metric is never counted: nobody is offered it by name.
 */
export function withSharedTitles(metrics: readonly Metric[]): Metric[] {
  const listedOnes = metrics.filter((metric) => metric.unlisted !== true);
  const keys = catalogKeys();
  const byTitle = Map.groupBy(listedOnes, (metric) => keys(metric.title).join(" "));
  const shared = new Map<Metric, Metric>();
  for (const group of byTitle.values()) {
    if (group.length > 1) {
      const names = group.map(({ name }) => name);
      for (const metric of group) {
        const others = names.filter((name) => name !== metric.name);
        if (others.length > 0) {
          shared.set(metric, { ...metric, sharesTitleWith: others });
        }
      }
    }
  }
  return metrics.map((metric) => shared.get(metric) ?? metric);
}

/** The time dimension the cube's meta names as its date, when among the given dimensions. */
function dateOf(
  cube: Meta["cubes"][number],
  dimensions: readonly MetaMember[],
): string | undefined {
  const name = `${cube.name}.${cube.meta?.date ?? ""}`;
  return dimensions.some((dimension) => dimension.name === name && dimension.type === "time")
    ? name
    : undefined;
}

function listed(member: MetaMember): Pick<Metric, "name" | "title" | "description"> {
  const { name, description } = member;
  return { name, title: titleOf(member), ...(description === undefined ? {} : { description }) };
}

/** The dimensions a metric is offered to split by: every one that isn't unlisted. */
function splitsOf(dimensions: readonly MetaMember[]): Metric["splitBy"] {
  return dimensions.filter((dimension) => wordingOf(dimension.meta).unlisted !== true).map(toSplit);
}

function toSplit(dimension: MetaMember): Metric["splitBy"][number] {
  const { nuance } = wordingOf(dimension.meta);
  return { ...listed(dimension), ...(nuance === undefined ? {} : { nuance }) };
}

/** The apps whose datasets name each member, in the apps' order. */
function readersOf(apps: readonly App[]): Map<string, Metric["apps"]> {
  const readers = new Map<string, Metric["apps"]>();
  for (const { id, title, datasets = {} } of apps) {
    for (const member of new Set(Object.values(datasets).flatMap(datasetMembers))) {
      const list = readers.get(member) ?? [];
      list.push({ id, title });
      readers.set(member, list);
    }
  }
  return readers;
}
