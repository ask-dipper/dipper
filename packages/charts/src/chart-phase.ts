/**
 * Internal visual lifecycle phase: the series draws in, then rests.
 */
export type ChartPhase = "revealing" | "ready";

export function isChartInteractionPhase(phase: ChartPhase): boolean {
  return phase === "ready";
}

export const DEFAULT_CHART_LIFECYCLE: {
  readonly chartPhase: ChartPhase;
  readonly yDomainTargetByAxis: Record<string, [number, number]>;
} = {
  chartPhase: "ready",
  yDomainTargetByAxis: { left: [0, 100] },
};
