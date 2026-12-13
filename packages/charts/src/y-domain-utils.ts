import { scaleLinear } from "@visx/scale";
import { groupLinesByYAxisId, type LineConfig, normalizeYAxisId } from "./y-axis-scales.ts";

export type YDomain = [number, number];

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
