"use client";

// Local addition, not from Bklit: a line over a bar chart's bands, for a chart that draws bars
// and lines together. Bklit's own Line places points on a time scale, which a bar chart has
// none of, so this one places each point at the middle of its row's band.
import { LinePath } from "@visx/shape";
import { motion, type Transition } from "motion/react";
import { type ReactNode, useId } from "react";
import { chartCssVars, useChartHover, useChartStable, useYScale } from "./chart-context.tsx";
import { useSeriesFade } from "./series-fade.tsx";
import type { CategoryX } from "./x-model.ts";

type Row = Record<string, unknown>;
type Curve = Parameters<typeof LinePath<Row>>[0]["curve"];

export interface BandLineProps {
  /**
   * Key in data to use for y values. Not named `dataKey`: the bar chart counts every child with
   * a `dataKey` as a bar series, and would narrow its bars to leave room for this one.
   */
  readonly valueKey: string;
  /** Y-scale group id. Name the line in the chart's `domainLines` so the scale exists. */
  readonly yAxisId?: string | number | undefined;
  /** Stroke color. Default: var(--chart-line-primary) */
  readonly stroke?: string | undefined;
  /** Stroke width in pixels. Default: 2 */
  readonly strokeWidth?: number | undefined;
  readonly curve?: Curve | undefined;
  /** Dash pattern for the whole line, such as "7 6". Without it the line is solid. */
  readonly dashArray?: string | undefined;
  /** A dot on every point, for categories, which have nothing between them. Default: false */
  readonly dots?: boolean | undefined;
  /**
   * How the line is uncovered from the left while the chart's bars grow. Without it the line is
   * drawn whole.
   */
  readonly reveal?: Transition | undefined;
}

/** Room around the plot for a dot or a round line end on its edge. */
const COVER_PAD = 8;

function BandLineDots({
  data,
  defined,
  x,
  y,
  dots,
  hovered,
  stroke,
  strokeWidth,
}: {
  readonly data: readonly Row[];
  readonly defined: (d: Row) => boolean;
  readonly x: (d: Row) => number;
  readonly y: (d: Row) => number;
  readonly dots: boolean;
  readonly hovered: number | undefined;
  readonly stroke: string;
  readonly strokeWidth: number;
}): ReactNode {
  const alone = (index: number): boolean => {
    const before = data[index - 1];
    const after = data[index + 1];
    return !(before !== undefined && defined(before)) && !(after !== undefined && defined(after));
  };
  return data.map((d, index) =>
    defined(d) && (dots || index === hovered || alone(index)) ? (
      <circle
        cx={x(d)}
        cy={y(d)}
        fill={stroke}
        // Two rows can share a label, so a dot is known by its row.
        key={index}
        r={index === hovered ? 5 : strokeWidth + 2}
        stroke={chartCssVars.background}
        strokeWidth={2}
      />
    ) : null,
  );
}

function BandLineRevealClip({
  coverId,
  innerWidth,
  innerHeight,
  reveal,
}: {
  readonly coverId: string;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly reveal: Transition;
}): ReactNode {
  return (
    <clipPath id={coverId}>
      <motion.rect
        animate={{ width: innerWidth + COVER_PAD * 2 }}
        height={innerHeight + COVER_PAD * 2}
        initial={{ width: 0 }}
        transition={reveal}
        x={-COVER_PAD}
        y={-COVER_PAD}
      />
    </clipPath>
  );
}

interface BandLineContentProps {
  readonly props: BandLineProps;
  readonly x: CategoryX;
}

function BandLineStrokes({
  data,
  defined,
  x,
  y,
  curve,
  stroke,
  strokeWidth,
  dashArray,
}: {
  readonly data: Row[];
  readonly defined: (d: Row) => boolean;
  readonly x: (d: Row) => number;
  readonly y: (d: Row) => number;
  readonly curve: BandLineProps["curve"];
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashArray: string | undefined;
}): ReactNode {
  const curveProp = curve === undefined ? {} : { curve };
  const strokes = [
    { key: "halo", color: chartCssVars.background, width: strokeWidth + 3, dashes: undefined },
    { key: "line", color: stroke, width: strokeWidth, dashes: dashArray },
  ];
  return strokes.map(({ key, color, width, dashes }) => (
    <LinePath
      {...curveProp}
      data={data}
      defined={defined}
      fill="none"
      key={key}
      stroke={color}
      strokeDasharray={dashes}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={width}
      x={x}
      y={y}
    />
  ));
}

function BandLineContent({ props, x: model }: BandLineContentProps): ReactNode {
  const { valueKey, yAxisId, stroke = chartCssVars.linePrimary, strokeWidth = 2, curve } = props;
  const { data, innerWidth, innerHeight, isLoaded } = useChartStable();
  const coverId = `band-line-${useId().replaceAll(":", "")}`;
  const fade = useSeriesFade(valueKey);
  const { tooltipData } = useChartHover();
  const yScale = useYScale(yAxisId);
  const defined = (d: Row): boolean => typeof d[valueKey] === "number";
  const x = model.at;
  const y = (d: Row): number => (typeof d[valueKey] === "number" ? yScale(d[valueKey]) : 0);
  const revealing = props.reveal !== undefined && !isLoaded;

  return (
    <g
      className="band-line"
      clipPath={revealing ? `url(#${coverId})` : undefined}
      opacity={fade.opacity}
      style={{ ...fade.style, pointerEvents: "none" }}
    >
      {revealing ? (
        <BandLineRevealClip
          coverId={coverId}
          innerHeight={innerHeight}
          innerWidth={innerWidth}
          reveal={props.reveal}
        />
      ) : null}
      <BandLineStrokes
        curve={curve}
        dashArray={props.dashArray}
        data={data}
        defined={defined}
        stroke={stroke}
        strokeWidth={strokeWidth}
        x={x}
        y={y}
      />
      <BandLineDots
        data={data}
        defined={defined}
        dots={props.dots === true}
        hovered={tooltipData?.index}
        stroke={stroke}
        strokeWidth={strokeWidth}
        x={x}
        y={y}
      />
    </g>
  );
}

export function BandLine(props: BandLineProps): ReactNode {
  const { x } = useChartStable();
  if (x.kind !== "category" || x.scale.bandwidth() <= 0) {
    return null;
  }
  return <BandLineContent props={props} x={x} />;
}

BandLine.displayName = "BandLine";
