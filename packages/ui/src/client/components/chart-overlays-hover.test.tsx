// @vitest-environment happy-dom
// The overlays a chart draws over its marks read only what holds still while the pointer moves,
// so hovering a chart doesn't redraw them.
import { scaleBand, scaleLinear, scaleTime } from "@visx/scale";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  ChartProvider,
  type ChartContextValue,
  type TooltipData,
} from "../charts/chart-context.tsx";
import { DEFAULT_CHART_LIFECYCLE } from "../charts/chart-phase.ts";
import { BarCategoryAxis } from "../charts/horizontal-bar-axes.tsx";
import { categoryX, numberX, timeX, type XModel } from "../charts/x-model.ts";
import { EventMarkers } from "./event-markers.tsx";
import { ReferenceLabels } from "./reference-lines.tsx";
import { overlayLabels } from "./scatter-overlays.tsx";

/** How many times a component has read the chart's context: once each time it draws. */
const reads = vi.hoisted(() => ({ count: 0 }));

vi.mock(import("../charts/chart-context.tsx"), async (importOriginal) => {
  const actual = await importOriginal();
  const counted =
    <T,>(read: () => T) =>
    (): T => {
      reads.count += 1;
      return read();
    };
  return {
    ...actual,
    useChart: counted(actual.useChart),
    useChartStable: counted(actual.useChartStable),
    useChartHover: counted(actual.useChartHover),
  };
});

const day = new Date("2026-03-02T00:00:00.000");
const rows = [{ date: day, label: "North", value: 10 }];
const mark = { key: "target", value: 5, text: "Target 5", hint: "Target", color: "red" };

type Still = Omit<ChartContextValue, "tooltipData" | "setTooltipData">;

/** What a 400 × 200 chart over `x` gives its children that holds still while the pointer moves. */
function stillContext(x: XModel): Still {
  const yScale = scaleLinear({ domain: [0, 10], range: [160, 0] });
  return {
    ...DEFAULT_CHART_LIFECYCLE,
    containerRef: { current: document.createElement("div") },
    x,
    yScale,
    yScales: { left: yScale },
    data: rows,
    renderData: rows,
    width: 400,
    height: 200,
    innerWidth: 360,
    innerHeight: 160,
    margin: { top: 20, right: 20, bottom: 20, left: 20 },
    columnWidth: 360,
    lines: [],
    referenceAreas: [],
    isLoaded: true,
    animationDuration: 0,
    xLabels: ["Mar 2"],
  };
}

const POINT = { point: rows[0] ?? {}, index: 0, x: 10, yPositions: {} };

/** A chart's provider, around children made once, with a button that moves its pointer. */
function Hovered({ children, x }: { readonly children: ReactNode; readonly x: XModel }): ReactNode {
  const [tooltipData, setTooltipData] = useState<TooltipData | null>(null);
  const [still] = useState(() => stillContext(x));
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTooltipData((at) => (at === null ? POINT : null));
        }}
      >
        Move
      </button>
      <ChartProvider value={{ ...still, tooltipData, setTooltipData }}>{children}</ChartProvider>
    </>
  );
}

const time = timeX(
  scaleTime({ domain: [day, new Date("2026-03-09T00:00:00.000")], range: [0, 360] }),
  (row) => (row["date"] instanceof Date ? row["date"] : day),
);
const bandsDown = categoryX(scaleBand({ domain: ["North"], range: [0, 160] }), (row) =>
  String(row["label"]),
);

const numbers = numberX(scaleLinear({ domain: [0, 10], range: [0, 360] }), (row) =>
  Number(row["value"]),
);

const OVERLAYS: Record<string, ReactNode> = {
  "event markers": (
    <svg>
      <EventMarkers marks={[{ date: day, label: "Mar 2", events: [] }]} />
    </svg>
  ),
  "reference line labels": (
    <svg>
      <ReferenceLabels marks={[mark]} />
    </svg>
  ),
  "a scatter plot's x line labels": <svg>{overlayLabels({ x: [mark], y: [] })}</svg>,
  "a horizontal bar chart's category names": <BarCategoryAxis />,
};

describe("chart overlays while the pointer moves", () => {
  it.each(Object.keys(OVERLAYS))("don't redraw %s", (name) => {
    const x = name.includes("bar chart") ? bandsDown : name.includes("scatter") ? numbers : time;
    render(<Hovered x={x}>{OVERLAYS[name]}</Hovered>);
    const settled = reads.count;
    const move = screen.getByRole("button", { name: "Move" });
    fireEvent.click(move);
    fireEvent.click(move);
    expect(reads.count).toBe(settled);
  });
});
