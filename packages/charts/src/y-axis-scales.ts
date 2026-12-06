import { scaleLinear } from "@visx/scale";

/** Default axis id when `yAxisId` is omitted (Recharts-style `0` / primary left axis). */
export const DEFAULT_Y_AXIS_ID = "left";

export type YAxisOrientation = "left" | "right";

export interface LineConfig {
  readonly dataKey: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  /** Scale group id (Recharts `yAxisId`). Default: `"left"`. */
  readonly yAxisId?: string | number | undefined;
}

export function normalizeYAxisId(id?: string | number): string {
  if (id === undefined || id === "") {
    return DEFAULT_Y_AXIS_ID;
  }
  return String(id);
}

export function groupLinesByYAxisId(lines: readonly LineConfig[]): Map<string, LineConfig[]> {
  const groups = new Map<string, LineConfig[]>();
  for (const line of lines) {
    const axisId = normalizeYAxisId(line.yAxisId);
    const bucket = groups.get(axisId) ?? [];
    bucket.push(line);
    groups.set(axisId, bucket);
  }
  return groups;
}

type YScale = ReturnType<typeof scaleLinear<number>>;

export function getPrimaryYScale(yScales: Record<string, YScale>, fallback: YScale): YScale {
  return yScales[DEFAULT_Y_AXIS_ID] ?? Object.values(yScales)[0] ?? fallback;
}

export function buildYScalesForLines({
  lines,
  innerHeight,
  resolveDomain,
}: {
  readonly lines: readonly LineConfig[];
  readonly data?: readonly Record<string, unknown>[] | undefined;
  readonly innerHeight: number;
  readonly resolveDomain: (dataKeys: string[]) => [number, number];
}): Record<string, YScale> {
  const groups = groupLinesByYAxisId(lines);
  const scales: Record<string, YScale> = {};

  for (const [axisId, axisLines] of groups) {
    const dataKeys = axisLines.map((line) => line.dataKey);
    const domain = resolveDomain(dataKeys);
    scales[axisId] = scaleLinear({
      range: [innerHeight, 0],
      domain,
      nice: true,
    });
  }

  scales[DEFAULT_Y_AXIS_ID] ??= scaleLinear({
    range: [innerHeight, 0],
    domain: [0, 100],
    nice: true,
  });

  return scales;
}

/** Build y-scales from pre-computed (already nice'd) domain endpoints. */
export function buildYScalesFromDomains({
  lines,
  innerHeight,
  domainsByAxis,
}: {
  readonly lines: readonly LineConfig[];
  readonly innerHeight: number;
  readonly domainsByAxis: Record<string, [number, number]>;
}): Record<string, YScale> {
  const groups = groupLinesByYAxisId(lines);
  const scales: Record<string, YScale> = {};
  const fallbackDomain: [number, number] = [0, 100];

  for (const [axisId] of groups) {
    const domain = domainsByAxis[axisId] ?? domainsByAxis[DEFAULT_Y_AXIS_ID] ?? fallbackDomain;
    scales[axisId] = scaleLinear({
      range: [innerHeight, 0],
      domain,
    });
  }

  scales[DEFAULT_Y_AXIS_ID] ??= scaleLinear({
    range: [innerHeight, 0],
    domain: domainsByAxis[DEFAULT_Y_AXIS_ID] ?? fallbackDomain,
  });

  return scales;
}

/** Single-axis charts (bar, scatter). */
export function wrapSingleYScale(yScale: YScale): Record<string, YScale> {
  return { [DEFAULT_Y_AXIS_ID]: yScale };
}
