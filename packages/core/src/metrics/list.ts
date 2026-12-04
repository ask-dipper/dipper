// The metrics in Cube's description of a model, as metric.list and Home read them
// (concept/metrics.md).
import { datasetMembers } from "../apps/reads.ts";
import type { App } from "../apps/schema.ts";
import type { Meta } from "../cube/client.ts";
import { titleOf, wordingOf, type MetaMember } from "../cube/wording.ts";
import type { ModelReach, ViewReach } from "../model/view-reach.ts";
import { phraseOf } from "./match-names.ts";
import { DEFAULT_METRIC_ICON, type Metric } from "./result.ts";

function shortName(name: string): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(dot + 1);
}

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
    const defaultSplit = cube.dimensions.map(toSplit);
    const defaultDate = dateOf(cube, cube.dimensions);
    return cube.measures.map((measure): Metric => {
      const allowed = dimensionsForMeasure(cube.dimensions, measure.name, view);
      const splitBy = view?.isMultiFact === true ? allowed.map(toSplit) : defaultSplit;
      const date = view?.isMultiFact === true ? dateOf(cube, allowed) : defaultDate;
      const { aliases = [], icon = DEFAULT_METRIC_ICON, ...wording } = wordingOf(measure.meta);
      return {
        ...listed(measure),
        icon,
        aliases,
        ...wording,
        ...(date === undefined ? {} : { date }),
        targets: (targets.get(measure.name) ?? []).map(listed),
        apps: readers.get(measure.name) ?? [],
        splitBy,
      };
    });
  });
}

/**
 * The metrics, each listed one saying which other listed metrics have its title
 * (concept/metrics.md#metrics). An unlisted metric is never counted: nobody is offered it by name.
 */
export function withSharedTitles(metrics: readonly Metric[]): Metric[] {
  const listedOnes = metrics.filter((metric) => metric.unlisted !== true);
  const byTitle = Map.groupBy(listedOnes, (metric) => phraseOf(metric.title));
  return metrics.map((metric) => {
    const others = (byTitle.get(phraseOf(metric.title)) ?? [])
      .map(({ name }) => name)
      .filter((name) => name !== metric.name);
    return metric.unlisted === true || others.length === 0
      ? metric
      : { ...metric, sharesTitleWith: others };
  });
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

function toSplit(dimension: MetaMember): Metric["splitBy"][number] {
  const { nuance } = wordingOf(dimension.meta);
  return { ...listed(dimension), ...(nuance === undefined ? {} : { nuance }) };
}

/** The apps whose datasets name each member, in the apps' order. */
function readersOf(apps: readonly App[]): Map<string, Metric["apps"]> {
  const readers = new Map<string, Metric["apps"]>();
  for (const { id, title, datasets = {} } of apps) {
    for (const member of new Set(Object.values(datasets).flatMap(datasetMembers))) {
      readers.set(member, [...(readers.get(member) ?? []), { id, title }]);
    }
  }
  return readers;
}
