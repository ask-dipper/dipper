// What the Metrics page lists, and in what order: every metric but targets, which show under
// their metric, in areas named after their cubes, narrowed by what the person typed.
import type { Metric } from "@dipper/core/browser";
import { matchScore } from "../../shell/search/score.ts";

/** The metrics with rows of their own. A target shows under its metric; unlisted metrics show on request. */
export function listedMetrics(metrics: readonly Metric[], includeUnlisted = false): Metric[] {
  return metrics.filter(
    (metric) => metric.targetFor === undefined && (includeUnlisted || metric.unlisted !== true),
  );
}

/** How many non-target metrics are marked unlisted. */
export function unlistedCount(metrics: readonly Metric[]): number {
  return metrics.filter((metric) => metric.targetFor === undefined && metric.unlisted === true)
    .length;
}

/** Whether a metric name (or its target's metric) points to an unlisted metric. */
export function isUnlistedMetric(metrics: readonly Metric[], name: string | undefined): boolean {
  const target = metricNamed(metrics, name);
  return (
    target !== undefined &&
    metrics.some((metric) => metric.name === target && metric.unlisted === true)
  );
}

/** Anything the page's search box looks through: a metric or a term. */
interface Searchable {
  readonly title: string;
  readonly aliases?: readonly string[] | undefined;
  readonly description?: string | undefined;
}

/** A match in the description alone ranks under every match of a title or alias. */
const DESCRIPTION_SCORE = 0.01;

function inDescription(description: string, query: string): boolean {
  const typed = query.trim().toLowerCase();
  return typed !== "" && description.toLowerCase().includes(typed);
}

/**
 * How well something matches the query: its title and aliases with search's scorer, which allows
 * one typo, or else the words of its description as typed.
 */
function scoreOf(item: Searchable, query: string): number {
  const score = matchScore(item.title, query, item.aliases);
  if (score > 0) {
    return score;
  }
  return inDescription(item.description ?? "", query) ? DESCRIPTION_SCORE : 0;
}

/** The items that match the query, best first. Items that match equally keep their order. */
export function matching<T extends Searchable>(items: readonly T[], query: string): T[] {
  if (query.trim() === "") {
    return [...items];
  }
  return items
    .map((item) => ({ item, score: scoreOf(item, query) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

/** The listed metric a name points at: the metric itself, or the one a target is for. */
export function metricNamed(
  metrics: readonly Metric[],
  name: string | undefined,
): string | undefined {
  const named = metrics.find((metric) => metric.name === name);
  return named?.targetFor ?? named?.name;
}
