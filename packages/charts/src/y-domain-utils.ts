import { scaleLinear } from "@visx/scale";
import { type LineConfig, normalizeYAxisId, type YDomain, type YDomains } from "./y-axis-scales.ts";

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
}): YDomains {
  const groups = Map.groupBy(lines, (line) => normalizeYAxisId(line.yAxisId));
  const domains: YDomains = { left: [0, 100] };

  for (const [axisId, axisLines] of groups) {
    const dataKeys = axisLines.map((line) => line.dataKey);
    domains[axisId] = niceYDomain(resolveDomain(dataKeys));
  }

  return domains;
}
