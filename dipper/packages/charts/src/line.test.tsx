import { describe, expect, it } from "bun:test";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Area } from "./area.tsx";
import { Line } from "./line.tsx";
import { TimeSeriesChartInner } from "./time-series-chart-shell.tsx";
import type { XKind } from "./x-model.ts";

/** The dots of a chart whose days have these values, as where each sits. */
function dotsOf(values: readonly (number | null)[], xKind: XKind = "time", area = false) {
  const html = renderToStaticMarkup(
    <TimeSeriesChartInner
      animationDuration={0}
      containerRef={createRef()}
      data={values.map((sales, day) => ({
        date: xKind === "number" ? day : `2026-11-0${String(day + 1)}T00:00:00.000`,
        sales,
      }))}
      height={120}
      includeZero={area}
      lines={[{ dataKey: "sales", stroke: "red", strokeWidth: 2 }]}
      margin={{ top: 10, right: 10, bottom: 10, left: 10 }}
      width={320}
      xDataKey="date"
      xKind={xKind}
    >
      {area ? <Area dataKey="sales" fill="pink" /> : null}
      <Line dataKey="sales" stroke="red" strokeWidth={2} />
    </TimeSeriesChartInner>,
  );
  const dots = [...html.matchAll(/<circle[^>]*cx="(?<x>[^"]+)"[^>]*cy="(?<y>[^"]+)"/gu)];
  return dots.map(({ groups }) => ({ x: Number(groups?.["x"]), y: Number(groups?.["y"]) }));
}

describe("a line's points with nothing to join", () => {
  it.each(["time", "number", "category"] as const)(
    "draws a dot for the only point on a %s axis",
    (xKind) => {
      const dots = dotsOf([50], xKind);
      expect(dots).toHaveLength(1);
      expect(dots[0]?.x).toBeCloseTo(150);
      expect(dots[0]?.y).toBeGreaterThan(0);
      expect(dots[0]?.y).toBeLessThan(100);
    },
  );

  it("draws one for a point with gaps on both sides, or a gap and the chart's edge", () => {
    expect(dotsOf([10, 20, null, 30, null, 40])).toHaveLength(2);
    expect(dotsOf([10, null, null])).toHaveLength(1);
  });

  it("draws none for points that a line joins, or where there are no values", () => {
    expect(dotsOf([10, 20, null, 30, 40])).toEqual([]);
    expect(dotsOf([null, null])).toEqual([]);
    expect(dotsOf([])).toEqual([]);
  });

  it("draws one on an area chart, whose edge is a line", () => {
    expect(dotsOf([50], "time", true)).toHaveLength(1);
  });
});
