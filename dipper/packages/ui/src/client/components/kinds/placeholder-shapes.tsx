// The shapes a placeholder draws, one for each kind it stands in for (concept/apps.md#sketches).
// Every shape is filled with the faintest hatch (sketch-hatch in styles.css), lists only the labels
// the component names, and draws no axis values, so nothing on it could pass for a real number.
import type { Component } from "@dipper/core/browser";
import { StateOutlines } from "./metro-plot.tsx";
import type { ReactNode } from "react";
import { memberLabel } from "../../data/member-label.ts";

type PlaceholderComponent = Extract<Component, { placeholder: unknown }>;

/** The most bars or points a placeholder draws when it lists no categories. */
const UNNAMED = 6;

/** Heights between 0.25 and 1, the same for the same id each time the page opens. */
function shapeOf(id: string, count: number): number[] {
  let seed = Array.from({ length: id.length }, (_, i) => id.charCodeAt(i)).reduce(
    (hash, code) => (hash * 31 + code) >>> 0,
    7,
  );
  return Array.from({ length: count }, () => {
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    return 0.25 + ((seed >>> 8) % 1000) / 1333;
  });
}

const HATCH = "sketch-hatch rounded-md";
const LABEL = "truncate text-caption text-fg-2";

function Kpi(): ReactNode {
  return (
    <div className="flex h-full flex-col justify-center gap-3">
      <div className={`${HATCH} h-7 w-28`} />
      <div className={`${HATCH} h-2 w-16`} />
    </div>
  );
}

function Labels({ names }: { names: readonly string[] }): ReactNode {
  return (
    <div className="flex justify-between gap-2">
      {names.map((name) => (
        <span key={name} className={LABEL}>
          {name}
        </span>
      ))}
    </div>
  );
}

/** The heights, each averaged with its neighbors, so a line rises and falls gently. */
const smoothed = (heights: readonly number[]): number[] =>
  heights.map((_, i) => {
    const near = heights.slice(Math.max(0, i - 1), i + 2);
    return near.reduce((sum, h) => sum + h, 0) / near.length;
  });

function Line({ id, names }: { id: string; names: readonly string[] }): ReactNode {
  const raw = smoothed(shapeOf(id, 10));
  const low = Math.min(...raw);
  const span = Math.max(...raw) - low || 1;
  // Spread over most of the card's height, so the line reads as a trend and not a flat band.
  const heights = raw.map((h) => 0.2 + ((h - low) / span) * 0.65);
  const step = 100 / (heights.length - 1);
  const at = heights.map((h, i) => [i * step, 100 - h * 100] as const);
  const points = at.map(([x, y]) => `${String(x)},${String(y)}`).join(" ");
  const area = at.map(([x, y]) => `${String(x)}% ${String(y)}%`).join(", ");
  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)_auto] gap-2">
      <div className="relative min-h-0">
        <div
          className="sketch-hatch absolute inset-0"
          style={{ clipPath: `polygon(0% 100%, ${area}, 100% 100%)` }}
        />
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden
        >
          <polyline
            points={points}
            fill="none"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            className="stroke-line-strong"
          />
        </svg>
      </div>
      <Labels names={names} />
    </div>
  );
}

function Bars({ id, names }: { id: string; names: readonly string[] }): ReactNode {
  const heights = shapeOf(id, names.length === 0 ? UNNAMED : names.length);
  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)_auto] gap-2">
      <div className="flex items-end gap-3">
        {heights.map((h, i) => (
          <div key={i} className={`${HATCH} flex-1`} style={{ height: `${String(h * 100)}%` }} />
        ))}
      </div>
      {names.length > 0 && (
        <div className="flex gap-3">
          {names.map((name) => (
            <span key={name} className={`${LABEL} flex-1 text-center`}>
              {name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function SidewaysBars({ id, names }: { id: string; names: readonly string[] }): ReactNode {
  const widths = shapeOf(id, names.length === 0 ? UNNAMED : names.length).sort((a, b) => b - a);
  return (
    <div className="grid h-full auto-rows-fr grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3">
      {widths.map((w, i) => (
        <div key={i} className="contents">
          <span className={`${LABEL} self-center`}>{names[i] ?? ""}</span>
          <div className={`${HATCH} h-full max-h-8`} style={{ width: `${String(w * 100)}%` }} />
        </div>
      ))}
    </div>
  );
}

function Scatter({ id }: { id: string }): ReactNode {
  const xs = shapeOf(id, 24);
  const ys = shapeOf(`${id}.y`, 24);
  return (
    <svg viewBox="0 0 100 50" className="h-full w-full" aria-hidden>
      {xs.map((x, i) => (
        <circle
          key={i}
          cx={(x - 0.25) * 130 + 2}
          cy={48 - ((ys[i] ?? 0.5) - 0.25) * 60}
          r="1.6"
          className="fill-sunken stroke-line-strong"
          strokeWidth="0.3"
        />
      ))}
    </svg>
  );
}

function Table({ wants, rows }: { wants: readonly string[]; rows: readonly string[] }): ReactNode {
  const columns = wants.length === 0 ? ["", "", ""] : wants.map(memberLabel);
  const shown = rows.length === 0 ? Array.from({ length: 5 }, () => "") : rows;
  return (
    <table className="w-full text-body">
      <thead>
        <tr>
          {columns.map((name, i) => (
            <th key={i} className="border-b px-2 py-1.5 text-left font-medium text-fg-3">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((row, r) => (
          <tr key={r}>
            {columns.map((_, c) => (
              <td key={c} className="border-b border-line-faint px-2 py-2">
                {c === 0 && row !== "" ? row : <div className={`${HATCH} h-2.5 w-16`} />}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const LINES = new Set(["line", "area", "stacked_area"]);

/** The placeholder's shape, by the kind it stands in for. */
export function PlaceholderChart({ component }: { component: PlaceholderComponent }): ReactNode {
  const { id, type, horizontal, placeholder } = component;
  const names = placeholder.categories ?? [];
  if (type === "kpi") {
    return <Kpi />;
  }
  if (type === "table") {
    return <Table wants={placeholder.wants ?? []} rows={names} />;
  }
  if (type === "map") {
    return (
      <svg viewBox="0 0 1000 630" className="h-full w-full" aria-hidden>
        <StateOutlines />
      </svg>
    );
  }
  if (type === "sankey") {
    return (
      <svg viewBox="0 0 100 50" className="h-full w-full" aria-hidden>
        <path
          d="M4 9 C28 9 24 22 48 22 S72 10 96 10 M4 40 C28 40 24 28 48 28 S72 40 96 40"
          fill="none"
          className="stroke-line-strong"
          strokeWidth="5"
        />
      </svg>
    );
  }
  if (type === "scatter") {
    return <Scatter id={id} />;
  }
  if (LINES.has(type)) {
    return <Line id={id} names={names} />;
  }
  return horizontal === true ? (
    <SidewaysBars id={id} names={names} />
  ) : (
    <Bars id={id} names={names} />
  );
}
