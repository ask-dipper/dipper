// Shared SVG primitives for docs diagrams: canvas, arrowheads, cards, badges, and mini-charts.
import { useId, type ReactNode } from "react";

export type Tone = "neutral" | "info" | "warn" | "good" | "accent" | "primary";

const TONES: Record<Tone, { fill: string; text: string; border: string }> = {
  neutral: { fill: "var(--theme-sunken)", text: "svg-badge", border: "var(--theme-border)" },
  info: {
    fill: "var(--theme-info-bg)",
    text: "svg-badge svg-badge-info",
    border: "var(--theme-series-1)",
  },
  warn: {
    fill: "var(--theme-warning-bg)",
    text: "svg-badge svg-badge-warn",
    border: "var(--theme-warning)",
  },
  good: {
    fill: "var(--theme-good-bg)",
    text: "svg-badge svg-badge-good",
    border: "var(--theme-good)",
  },
  accent: {
    fill: "var(--theme-accent-tint)",
    text: "svg-badge svg-badge-accent",
    border: "var(--theme-accent-strong)",
  },
  primary: {
    fill: "var(--theme-primary)",
    text: "svg-pill-active",
    border: "var(--theme-primary)",
  },
};

export interface Connector {
  readonly d: string;
  readonly stroke?: string;
  readonly dashed?: boolean;
}

export function DiagramCanvas({
  height,
  label,
  connectors = [],
  children,
}: {
  height: number;
  label: string;
  connectors?: readonly Connector[];
  children: ReactNode;
}): ReactNode {
  const arrowId = useId();
  const arrow = `url(#${arrowId})`;
  return (
    <svg
      viewBox={`0 0 640 ${String(height)}`}
      role="img"
      aria-label={label}
      className="diagram-svg"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <marker
          id={arrowId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path
            d="M 1 2 L 8 5 L 1 8"
            fill="none"
            stroke="var(--theme-border-strong)"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
      {connectors.map(({ d, stroke = "var(--theme-border-strong)", dashed = false }) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={dashed ? "1.4" : "1.6"}
          strokeDasharray={dashed ? "5 4" : undefined}
          markerEnd={arrow}
        />
      ))}
      {children}
    </svg>
  );
}

/** A badge wide enough for its text. */
const badgeWidthOf = (text: string): number => Math.round(text.length * 6.8 + 16);

export function Badge({
  x,
  y,
  text,
  width,
  tone = "neutral",
  pill = false,
}: {
  x: number;
  y: number;
  text: string;
  width?: number;
  tone?: Tone;
  pill?: boolean;
}): ReactNode {
  const w = width ?? badgeWidthOf(text);
  const style = TONES[tone];
  const textClass =
    pill && tone !== "primary"
      ? `svg-pill ${style.text.replace("svg-badge", "").trim()}`
      : style.text;
  return (
    <g>
      <rect x={x} y={y} width={w} height={pill ? 22 : 20} rx={pill ? 11 : 6} fill={style.fill} />
      <text x={x + w / 2} y={y + (pill ? 15 : 14)} textAnchor="middle" className={textClass}>
        {text}
      </text>
    </g>
  );
}

export function Card({
  x,
  y,
  w,
  h,
  accent,
  dashed = false,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  accent?: Tone | undefined;
  dashed?: boolean;
  children: ReactNode;
}): ReactNode {
  const stroke = accent === undefined ? "var(--theme-border)" : TONES[accent].border;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="14"
        fill="var(--theme-card)"
        stroke={dashed ? "var(--theme-border-strong)" : stroke}
        strokeWidth={accent === undefined ? "1.25" : "1.5"}
        strokeDasharray={dashed ? "5 4" : undefined}
      />
      {children}
    </g>
  );
}

export function Lines({
  x,
  y,
  lines,
  step = 17,
  className = "svg-sub",
}: {
  x: number;
  y: number;
  lines: readonly string[];
  step?: number;
  className?: string;
}): ReactNode {
  return (
    <>
      {lines.map((line, i) => (
        <text key={line} x={x} y={y + i * step} className={className}>
          {line}
        </text>
      ))}
    </>
  );
}

function cardLinesY(y: number, note: string | undefined, inlineTitle: boolean): number {
  if (note !== undefined) {
    return y + 108;
  }
  return inlineTitle ? y + 56 : y + 74;
}

export interface InfoCardProps {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly badge: string;
  readonly badgeWidth?: number;
  readonly tone?: Tone;
  readonly accent?: Tone;
  readonly title: string;
  readonly inlineTitle?: boolean;
  readonly lines?: readonly string[];
  readonly lineStep?: number;
  readonly lineClass?: string;
  readonly note?: string;
  readonly children?: ReactNode;
}

export function InfoCard({
  x,
  y,
  w,
  h,
  badge,
  badgeWidth,
  tone = "neutral",
  accent,
  title,
  inlineTitle = false,
  lines = [],
  lineStep = 17,
  lineClass = "svg-sub",
  note,
  children,
}: InfoCardProps): ReactNode {
  const bw = badgeWidth ?? badgeWidthOf(badge);
  const titleX = inlineTitle ? x + 22 + bw : x + 14;
  const titleY = inlineTitle ? y + 28 : y + 56;
  return (
    <Card x={x} y={y} w={w} h={h} accent={accent}>
      <Badge x={x + 14} y={y + 14} text={badge} width={bw} tone={tone} />
      <text x={titleX} y={titleY} className="svg-title-sm">
        {title}
      </text>
      {note !== undefined && (
        <g>
          <rect x={x + 14} y={y + 68} width={w - 28} height="20" rx="5" fill="var(--theme-page)" />
          <text x={x + 22} y={y + 82} className="svg-sub-sm">
            {note}
          </text>
        </g>
      )}
      <Lines
        x={x + 14}
        y={cardLinesY(y, note, inlineTitle)}
        step={lineStep}
        lines={lines}
        className={lineClass}
      />
      {children}
    </Card>
  );
}

export function MiniLinePlot({
  x = 0,
  y = 0,
  w,
  h,
  gridYs,
  series,
}: {
  x?: number;
  y?: number;
  w: number;
  h: number;
  gridYs: readonly number[];
  series: readonly {
    readonly d: string;
    readonly color: string;
    readonly dot?: readonly [number, number];
  }[];
}): ReactNode {
  return (
    <g transform={`translate(${String(x)}, ${String(y)})`}>
      <rect
        width={w}
        height={h}
        rx="8"
        fill="var(--theme-page)"
        stroke="var(--theme-border-faint)"
      />
      {gridYs.map((gy) => (
        <line
          key={gy}
          x1="12"
          y1={gy}
          x2={w - 12}
          y2={gy}
          stroke="var(--theme-chart-grid)"
          strokeWidth="1"
        />
      ))}
      {series.map(({ d, color, dot }) => (
        <g key={d}>
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {dot !== undefined && <circle cx={dot[0]} cy={dot[1]} r="3" fill={color} />}
        </g>
      ))}
    </g>
  );
}
