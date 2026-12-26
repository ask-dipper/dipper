// Measures text in the chart's own font, for labels a chart places clear of each other.
import { useChartStable, usePortalContainer } from "./chart-context.tsx";
import { labelWidth, useFontRevision } from "./label-measure.ts";

/** The width in px of a caption in the chart's font, measured again once a theme font loads. */
export function useLabelWidth(): (label: string) => number {
  const container = usePortalContainer(useChartStable().containerRef);
  useFontRevision();
  return (label) => labelWidth(label, container);
}
