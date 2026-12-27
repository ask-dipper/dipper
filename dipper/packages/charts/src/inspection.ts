import type { SVGAttributes } from "react";
import type { TooltipData, TooltipState } from "./chart-context.tsx";

/** One tab stop per chart. Arrow keys show the same tooltip as hovering a row. */
export function inspectionProps(
  kind: string,
  count: number,
  { tooltipData, setTooltipData }: TooltipState,
  at: (index: number) => TooltipData | null,
): SVGAttributes<SVGSVGElement> {
  return {
    "aria-hidden": undefined,
    "aria-label": `${kind} chart. Use arrow keys to inspect values.`,
    role: "group",
    tabIndex: 0,
    className: "overflow-visible -outline-offset-3",
    onBlur: () => {
      setTooltipData(null);
    },
    onKeyDown(event) {
      if (event.target !== event.currentTarget || count === 0) {
        return;
      }
      const index = tooltipData?.index;
      const previous = Math.max(0, (index ?? count) - 1);
      const following = Math.min(count - 1, (index ?? -1) + 1);
      const positions: Record<string, number> = {
        Home: 0,
        End: count - 1,
        ArrowLeft: previous,
        ArrowUp: previous,
        ArrowRight: following,
        ArrowDown: following,
        Escape: -1,
      };
      const next = positions[event.key];
      if (typeof next === "number") {
        event.preventDefault();
        setTooltipData(next < 0 ? null : at(next));
      }
    },
  };
}
