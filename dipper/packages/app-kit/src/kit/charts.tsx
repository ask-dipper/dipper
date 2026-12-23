import { line, scaleBand, scalePoint } from "d3";
import type { ReactNode } from "react";
import { ChartFrame, usePlot, type Plot } from "./chart-frame.tsx";
import { numberIn, type ChartProps, type ChartRow } from "./chart-props.ts";

/** Lines over time. A missing value breaks the line instead of reading as zero. */
export function LineChart(props: ChartProps): ReactNode {
  const { rows, series } = props;
  const plot = usePlot(props, false);
  const position = scalePoint<number>()
    .domain(rows.map((_, index) => index))
    .range([0, plot.width]);
  const center = (index: number): number => position(index) ?? 0;
  return (
    <ChartFrame chart={props} plot={plot} center={center}>
      {(hovered) => (
        <>
          {hovered === undefined ? null : (
            <line
              x1={center(hovered)}
              x2={center(hovered)}
              y2={plot.height}
              stroke="var(--theme-border-strong)"
            />
          )}
          {series.map(({ key, color, dashed = false }) => (
            <path
              key={key}
              d={
                line<ChartRow>()
                  .defined((row) => numberIn(row, key) !== undefined)
                  .x((_, index) => center(index))
                  .y((row) => plot.y(numberIn(row, key) ?? 0))(rows) ?? undefined
              }
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={dashed ? "4 4" : undefined}
            />
          ))}
          <Dots chart={props} plot={plot} index={rows.length === 1 ? 0 : hovered} center={center} />
        </>
      )}
    </ChartFrame>
  );
}

interface DotsProps {
  readonly chart: ChartProps;
  readonly plot: Plot;
  readonly index: number | undefined;
  readonly center: (index: number) => number;
}

/** A dot on each line at the hovered row, or at the only one, which has no line to show it. */
function Dots({ chart: { rows, series }, plot, index = -1, center }: DotsProps): ReactNode {
  const row = rows[index] ?? {};
  return series.map(({ key, color }) => {
    const value = numberIn(row, key);
    return value === undefined ? null : (
      <circle
        key={key}
        cx={center(index)}
        cy={plot.y(value)}
        r={5}
        fill={color}
        stroke="var(--theme-card)"
        strokeWidth={2}
      />
    );
  });
}

const WIDEST_BAR = 64;

/** Bars from zero, side by side when there are several series. */
export function BarChart(props: ChartProps): ReactNode {
  const { rows } = props;
  // A bar has no dashes, so neither does its name.
  const series = props.series.map((each) => ({ ...each, dashed: false }));
  const chart = { ...props, series };
  const plot = usePlot(chart, true);
  const groups = scaleBand<number>()
    .domain(rows.map((_, index) => index))
    .range([0, plot.width])
    .padding(0.28);
  const group = Math.min(groups.bandwidth(), WIDEST_BAR * series.length);
  const bars = scaleBand()
    .domain(series.map(({ key }) => key))
    .range([-group / 2, group / 2])
    .paddingInner(0.08);
  const zero = plot.y(0);
  const center = (index: number): number => (groups(index) ?? 0) + groups.bandwidth() / 2;
  return (
    <ChartFrame chart={chart} plot={plot} center={center}>
      {(hovered) =>
        rows.map((row, index) => (
          <g
            key={index}
            transform={`translate(${String(center(index))},0)`}
            fillOpacity={hovered === undefined || hovered === index ? 1 : 0.3}
          >
            {series.map(({ key, color }) => {
              const value = numberIn(row, key);
              const y = value === undefined ? zero : plot.y(value);
              return (
                <rect
                  key={key}
                  x={bars(key)}
                  y={Math.min(y, zero)}
                  width={bars.bandwidth()}
                  height={Math.abs(zero - y)}
                  rx={3}
                  fill={color}
                />
              );
            })}
          </g>
        ))
      }
    </ChartFrame>
  );
}
