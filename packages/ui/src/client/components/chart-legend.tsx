// The names above a chart, under its title, each beside its color: a square, a short line for
// a series drawn as a line beside bars, or short dashes or dots for a line drawn that way. Above the plot, so cards side by side keep their x-axes
// level however many lines their legends wrap to. A chart with one item needs no legend. Each
// name is a button: pointing at it fades the chart's other series, a click leaves its series out
// of the chart or puts it back, and a double-click shows it alone (legend-toggle.ts).
import type { ReactNode } from "react";
import type { LegendToggle } from "./legend-toggle.ts";

export interface LegendItem {
  readonly key: string;
  /** The series' identity across data changes. Defaults to `key`. */
  readonly id?: string | undefined;
  readonly label: string;
  readonly color: string;
  /**
   * How the series is drawn, when not as its chart draws the rest: a line beside bars, or a line
   * the chart draws dashed or dotted.
   */
  readonly mark?: "line" | "dashed" | "dotted" | undefined;
}

/** A mark's shape. Dashes and dots are a border, which takes the color as the others' fill does. */
const MARKS = {
  square: "size-2.5 rounded-sm bg-current",
  line: "h-0.5 w-3.5 rounded-full bg-current",
  dashed: "w-4 border-t-2 border-dashed border-current",
  dotted: "w-4 border-t-2 border-dotted border-current",
};

const HINT = "Click to hide or show. Double-click to show only this.";

interface Props {
  readonly items: readonly LegendItem[];
  readonly toggle: LegendToggle;
}

export function ChartLegend({ items, toggle }: Props): ReactNode {
  if (items.length < 2) {
    return null;
  }
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
      {items.map((item) => {
        const shown = !toggle.hidden.has(item.key);
        const point = () => {
          toggle.point(item.key);
        };
        const leave = () => {
          toggle.point(undefined);
        };
        return (
          <li key={item.key}>
            <button
              type="button"
              aria-pressed={shown}
              title={HINT}
              className={`flex cursor-pointer items-center gap-1.5 rounded-sm select-none outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring ${shown ? "" : "line-through opacity-45"}`}
              onClick={() => {
                toggle.toggle(item.key);
              }}
              onDoubleClick={() => {
                toggle.isolate(item.key);
              }}
              onPointerEnter={point}
              onPointerLeave={leave}
              onFocus={point}
              onBlur={leave}
            >
              <span
                data-mark={item.mark ?? "square"}
                className={MARKS[item.mark ?? "square"]}
                style={{ color: item.color }}
              />
              {item.label}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
