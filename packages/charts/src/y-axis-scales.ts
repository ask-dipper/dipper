import type { scaleLinear } from "@visx/scale";

/** Default axis id when `yAxisId` is omitted (Recharts-style `0` / primary left axis). */
const DEFAULT_Y_AXIS_ID = "left";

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

export type YScale = ReturnType<typeof scaleLinear<number>>;

export interface YScales {
  /** The left axis, also used by marks without an explicit axis. */
  readonly yScale: YScale;
  readonly yScales: Record<string, YScale>;
}

export type YDomain = [number, number];
export interface YDomains extends Record<string, YDomain> {
  readonly left: YDomain;
}

/** Build only the axes in the plot. Marks without an axis use the same scale as the left axis. */
export function buildYScales(
  { left, ...others }: YDomains,
  scaleFor: (domain: YDomain, axis: string) => YScale,
): YScales {
  const yScale = scaleFor(left, DEFAULT_Y_AXIS_ID);
  const yScales: Record<string, YScale> = { left: yScale };
  for (const [axis, domain] of Object.entries(others)) {
    yScales[axis] = scaleFor(domain, axis);
  }
  return { yScale, yScales };
}
