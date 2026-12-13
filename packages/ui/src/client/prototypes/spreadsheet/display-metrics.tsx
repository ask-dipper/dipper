import { Pin, Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Block, Metric } from "./display-block.ts";

interface Props {
  block: Block;
  pins: string[];
  setPins: (pins: string[]) => void;
}
export function MetricsTable({ block, pins, setPins }: Props): ReactNode {
  const [term, filter] = useState("");
  const results = block.metrics.filter((row) =>
    row.title.toLowerCase().includes(term.trim().toLowerCase()),
  );
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <strong className="text-sm font-semibold">
          {block.metrics.length} {block.metrics.length === 1 ? "metric" : "metrics"}
        </strong>
        <span className="text-fg-2">{pins.length} of 4 pinned</span>
        {block.metrics.length > 6 && (
          <label className="ml-auto flex h-8 min-w-0 items-center gap-1.5 rounded-lg border bg-card px-2 text-fg-2 focus-within:ring-1 focus-within:ring-water-deep">
            <Search size={13} />
            <input
              type="search"
              aria-label="Find a metric"
              placeholder="Find a metric"
              className="w-28 bg-transparent text-foreground outline-none"
              value={term}
              onChange={(e) => {
                filter(e.target.value);
              }}
            />
          </label>
        )}
      </div>
      <div className="max-h-72 overflow-auto rounded-lg border">
        <table className="w-full text-right text-xs whitespace-nowrap tabular-nums">
          <thead className="sticky top-0 z-2 bg-sunken text-fg-2">
            <tr>
              <th className="sticky left-0 bg-sunken py-2 pr-2 pl-3 text-left font-medium">
                Metric
              </th>
              {block.headings.map((heading) => (
                <th key={heading} className="px-2.5 py-2 font-medium">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results.map((row) => {
              const pinned = pins.includes(row.id);
              const limit = !pinned && pins.length >= 4;
              const action = (pinned ? "Unpin " : "Pin ") + row.title;
              return (
                <tr key={row.id} className="border-t border-line-faint">
                  <th className="sticky left-0 bg-card py-1 pr-2 pl-1 text-left font-medium">
                    <button
                      type="button"
                      className={cn(
                        "mr-1 inline-flex size-7 items-center justify-center rounded-md align-middle text-fg-3 hover:bg-hover hover:text-info disabled:cursor-default disabled:opacity-45",
                        pinned && "text-info",
                      )}
                      aria-label={action}
                      aria-pressed={pinned}
                      title={limit ? "Unpin a metric first" : action}
                      disabled={limit}
                      onClick={() => {
                        setPins(pinned ? pins.filter((id) => id !== row.id) : [...pins, row.id]);
                      }}
                    >
                      <Pin size={13} className={pinned ? "fill-current" : ""} />
                    </button>
                    {row.title}
                  </th>
                  {row.values.map((p) => (
                    <td className="px-2.5" key={p.id} title={p.id}>
                      {p.text || "—"}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!results.length && <p className="p-3 text-xs text-fg-2">No matching metrics.</p>}
      </div>
    </div>
  );
}

function Sparkline({ row, headings }: { row: Metric; headings: string[] }) {
  const numbers = row.values.flatMap((p) => (p.value === undefined ? [] : [p.value]));
  const min = Math.min(...numbers);
  const span = Math.max(...numbers) - min;
  const points = row.values.map((p, i) =>
    p.value === undefined
      ? undefined
      : {
          x: 5 + (i * 210) / Math.max(row.values.length - 1, 1),
          y: span ? 43 - (36 * (p.value - min)) / span : 25,
          label: `${headings[i] ?? ""} · ${p.text}`,
          id: p.id,
        },
  );
  return (
    <svg
      className="mt-2 h-12 w-full text-info"
      viewBox="0 0 220 50"
      aria-label={`${row.title} trend`}
      role="img"
      preserveAspectRatio="none"
    >
      <path d="M5 25H215" stroke="currentColor" opacity=".22" strokeDasharray="3 4" />
      {points.map((pt, i) => {
        const last = points[i - 1];
        return pt ? (
          <g key={pt.id}>
            {last && (
              <line
                x1={last.x}
                y1={last.y}
                x2={pt.x}
                y2={pt.y}
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <circle cx={pt.x} cy={pt.y} r="3" fill="currentColor">
              <title>{pt.label}</title>
            </circle>
          </g>
        ) : null;
      })}
    </svg>
  );
}
export function Highlights({ block, pins, setPins }: Props): ReactNode {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 @min-[360px]/canvas:grid-cols-2 @min-[840px]/canvas:grid-cols-4">
      {pins.map((id) => {
        const row = block.metrics.find((r) => r.id === id);
        if (!row) {
          return null;
        }
        return (
          <figure key={id} className="min-w-0 rounded-xl border bg-card px-3.5 py-3">
            <figcaption className="flex items-center gap-1 text-xs font-medium text-fg-2">
              <span className="truncate" title={row.title}>
                {row.title}
              </span>
              <button
                type="button"
                title="Remove chart"
                aria-label={`Remove chart for ${row.title}`}
                className="ml-auto rounded p-1 text-fg-3 hover:bg-hover hover:text-foreground"
                onClick={() => {
                  setPins(pins.filter((item) => item !== id));
                }}
              >
                <X size={13} />
              </button>
            </figcaption>
            <strong className="block truncate text-xl font-semibold tabular-nums">
              {(row.values.at(-1)?.text ?? "") || "—"}
            </strong>
            <Sparkline row={row} headings={block.headings} />
            <div className="mt-1 flex justify-between gap-2 text-[11px] text-fg-3">
              <span className="truncate">{block.headings[0]}</span>
              {block.headings.length > 1 && (
                <span className="truncate">{block.headings.at(-1)}</span>
              )}
            </div>
          </figure>
        );
      })}
    </div>
  );
}
