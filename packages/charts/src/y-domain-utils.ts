import { scaleLinear } from "@visx/scale";
import type { ReferenceAreaConfig } from "./reference-area-config.ts";
import { groupLinesByYAxisId, type LineConfig, normalizeYAxisId } from "./y-axis-scales.ts";

export type YDomain = [number, number];

/** Keep horizontal reference bands (including single-bound reference lines) on scale. */
export function includeReferenceAreas(
  domains: Record<string, YDomain>,
  areas: readonly ReferenceAreaConfig[],
): Record<string, YDomain> {
  const result = { ...domains };
  for (const { yAxisId, y1, y2 } of areas) {
    const bounds = [y1, y2].filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value),
    );
    if (bounds.length === 0) {
      continue;
    }
    const current = result[yAxisId] ?? [0, 100];
    result[yAxisId] = niceYDomain([
      Math.min(current[0], ...bounds),
      Math.max(current[1], ...bounds),
    ]);
  }
  return result;
}

/** Apply visx `nice()` to raw domain endpoints for stable grid ticks. */
export function niceYDomain(domain: YDomain): YDomain {
  const scale = scaleLinear({ domain, range: [0, 1], nice: true });
  const niceDomain = scale.domain();
  return [niceDomain[0] ?? domain[0], niceDomain[1] ?? domain[1]];
}

export function computeYDomainsByAxis({
  lines,
  resolveDomain,
}: {
  readonly lines: readonly LineConfig[];
  readonly resolveDomain: (dataKeys: string[]) => YDomain;
}): Record<string, YDomain> {
  const groups = groupLinesByYAxisId(lines);
  const domains: Record<string, YDomain> = {};

  for (const [axisId, axisLines] of groups) {
    const dataKeys = axisLines.map((line) => line.dataKey);
    domains[normalizeYAxisId(axisId)] = niceYDomain(resolveDomain(dataKeys));
  }

  domains["left"] ??= niceYDomain([0, 100]);

  return domains;
}
