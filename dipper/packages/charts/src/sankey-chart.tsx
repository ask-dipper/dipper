import { BandTooltip } from "./band-tooltip.tsx";
import { ParentSize } from "@visx/responsive";
import { useId, useMemo, useState, type ReactNode } from "react";
import { sankeyLayout, type SankeyNode } from "./sankey-layout.ts";
interface Props {
  stages: readonly string[];
  links: Parameters<typeof sankeyLayout>[1];
  unit: string;
  write: (n: number) => string;
  color: (label: string) => string;
  fallback: ReactNode;
}
function NodeMark({ n, color }: { n: SankeyNode; color: Props["color"] }): ReactNode {
  return (
    <g pointerEvents="none">
      <rect x={n.x} y={n.y} height={n.height} width={6} rx={3} fill={color(n.label)} />
      <text
        x={n.stage === 0 ? n.x - 4 : n.x + 10}
        y={n.y + n.height / 2}
        dy="0.35em"
        textAnchor={n.stage === 0 ? "end" : "start"}
        className="fill-current text-caption"
        stroke="var(--theme-card)"
        strokeWidth={3}
        paintOrder="stroke"
      >
        {n.label}
      </text>
    </g>
  );
}
function StageHeadings({ stages, step }: { stages: readonly string[]; step: number }): ReactNode {
  return (
    <>
      {" "}
      {stages.map((s, i) => (
        <text
          key={s}
          x={(i + 0.5) * step}
          y={15}
          textAnchor="middle"
          className="fill-current text-caption font-semibold"
        >
          {s}
        </text>
      ))}
    </>
  );
}
type Band = NonNullable<ReturnType<typeof sankeyLayout>>["bands"][number];
interface Selection {
  key: string;
  path: SVGPathElement;
}
function FlowBand({
  band,
  color,
  description,
  active,
  dimmed,
  hover,
  focus,
}: {
  band: Band;
  color: Props["color"];
  description: string;
  active: boolean;
  dimmed: boolean;
  hover: (path?: SVGPathElement) => void;
  focus: (path?: SVGPathElement) => void;
}): ReactNode {
  const gradient = useId();
  return (
    <g>
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={band.a.x} x2={band.b.x}>
          <stop stopColor={color(band.a.label)} />
          <stop offset="1" stopColor={color(band.b.label)} />
        </linearGradient>
      </defs>
      <path
        d={band.path}
        fill="none"
        stroke={`url(#${gradient})`}
        strokeWidth={band.thickness}
        opacity={active ? 0.82 : dimmed ? 0.22 : 0.45}
        tabIndex={0}
        role="img"
        aria-label={description}
        className="motion-safe:transition-opacity"
        onFocus={(e) => {
          focus(e.currentTarget);
        }}
        onBlur={() => {
          focus();
        }}
        onPointerEnter={(e) => {
          hover(e.currentTarget);
        }}
        onPointerLeave={() => {
          hover();
        }}
      />
    </g>
  );
}
function describeBand(band: Band, stages: readonly string[], unit: string, write: Props["write"]) {
  const detail = {
    fromStage: stages[band.a.stage] ?? "",
    from: band.a.label,
    toStage: stages[band.b.stage] ?? "",
    to: band.b.label,
    unit,
    count: write(band.value),
  };
  return {
    band,
    detail,
    key: JSON.stringify([band.a.stage, detail.from, detail.to]),
    description: `${detail.fromStage}: ${detail.from} → ${detail.toStage}: ${detail.to}. ${unit}: ${detail.count}`,
  };
}
function SankeyPlot({
  stages,
  links,
  unit,
  write,
  color,
  fallback,
  width,
  height,
}: Props & { width: number; height: number }): ReactNode {
  const [hover, setHover] = useState<Selection>();
  const [focus, setFocus] = useState<Selection>();
  const active = hover ?? focus;
  const chartHeight = height;
  const layout = useMemo(
    () => sankeyLayout(stages, links, width, chartHeight),
    [stages, links, width, chartHeight],
  );
  if (!layout) {
    return fallback;
  }
  const { nodes, bands, step } = layout;
  const marks = bands.map((band) => describeBand(band, stages, unit, write));
  const selected = marks.find((mark) => mark.key === active?.key);
  return (
    <>
      <svg
        width={width}
        height={chartHeight}
        className="block"
        aria-label="Transitions between stages"
        role="group"
      >
        <StageHeadings stages={stages} step={step} />
        {marks.map(({ band, description, key }) => (
          <FlowBand
            key={key}
            band={band}
            color={color}
            description={description}
            active={key === active?.key}
            dimmed={selected !== undefined}
            hover={(on) => {
              setHover(on ? { key, path: on } : undefined);
            }}
            focus={(on) => {
              setFocus(on ? { key, path: on } : undefined);
            }}
          />
        ))}
        {nodes.map((n) => (
          <NodeMark key={JSON.stringify([n.stage, n.label])} n={n} color={color} />
        ))}
      </svg>
      {selected && active && <BandTooltip path={active.path} {...selected.detail} />}
    </>
  );
}
export function SankeyChart(props: Props): ReactNode {
  return (
    <ParentSize debounceTime={10}>
      {({ width, height }) =>
        width > 0 && height > 24 ? <SankeyPlot {...props} width={width} height={height} /> : null
      }
    </ParentSize>
  );
}
