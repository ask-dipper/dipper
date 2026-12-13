// A monthly chart and the data behind it share the same draft and published series.
import type { ReactNode } from "react";
import { ChartNoAxesCombined, Table2 } from "lucide-react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Series } from "./display-series.ts";

export function DataToggle({
  data,
  change,
}: {
  data: boolean;
  change: (next: boolean) => void;
}): ReactNode {
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-lg bg-sunken p-1 text-xs font-medium">
      {[
        { text: "Chart", Icon: ChartNoAxesCombined },
        { text: "Data", Icon: Table2 },
      ].map(({ text, Icon }) => (
        <button
          key={text}
          type="button"
          aria-pressed={data === (text === "Data")}
          onClick={() => {
            change(text === "Data");
          }}
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-fg-2 hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          <Icon size={14} />
          {text}
        </button>
      ))}
    </div>
  );
}
export function difference(series: Series, value: number): string {
  if (series.rate) {
    return (
      (value > 0 ? "+" : "") +
      String(Math.round(value * 100) / 100) +
      (series.format(1).endsWith("%") ? " pp" : "×")
    );
  }
  return (value > 0 ? "+" : "") + series.format(value);
}
interface ChartProps {
  series: Series;
  prior?: Series | undefined;
  compact?: boolean;
}
export function Values({ series, prior }: ChartProps): ReactNode {
  return (
    <table className="w-full text-right text-sm tabular-nums">
      <thead className="text-xs text-fg-2">
        <tr className="border-b">
          <th className="pb-2 text-left font-medium">Month</th>
          {prior && <th className="pb-2 font-medium">Published</th>}
          <th className="pb-2 font-medium">{prior ? "Draft" : series.title}</th>
          {prior && <th className="pb-2 font-medium">Change</th>}
        </tr>
      </thead>
      <tbody>
        {series.points.map((point, i) => {
          const previous = prior?.points[i];
          return (
            <tr key={point.id} className="border-b border-line-faint">
              <td className="py-3 text-left text-fg-2">{point.label}</td>
              {previous && <td className="text-fg-2">{previous.text}</td>}
              <td className="font-medium">{point.text}</td>
              {previous && (
                <td className="text-info">{difference(series, point.value - previous.value)}</td>
              )}
            </tr>
          );
        })}
      </tbody>
      {!series.rate && (
        <tfoot>
          <tr className="font-semibold">
            <td className="pt-3 text-left">Total</td>
            {prior && <td className="pt-3">{prior.format(prior.amount)}</td>}
            <td className="pt-3">{series.format(series.amount)}</td>
            {prior && (
              <td className="pt-3 text-info">{difference(series, series.amount - prior.amount)}</td>
            )}
          </tr>
        </tfoot>
      )}
    </table>
  );
}
export function Trend({ series, prior, compact = false }: ChartProps): ReactNode {
  const { points } = series;
  const values = [...points, ...(prior?.points ?? [])].map((p) => p.value);
  const min = Math.min(...values),
    max = Math.max(...values);
  const mid = (min + max) / 2;
  const span = Math.max(max - min, Math.abs(mid) * 0.05, 0.01);
  const x = (i: number) => ((i + 0.5) * 100) / points.length;
  const y = (value: number) => 50 - ((value - mid) * 60) / span;
  const line = (row: Series) => row.points.map((p, i) => [x(i), y(p.value)].join(",")).join(" ");
  return (
    <figure className="w-full overflow-x-auto" aria-label={`${series.title} by month`}>
      <div style={{ minWidth: points.length * 90 }}>
        <div
          className={cn(
            "relative mt-3",
            compact ? "h-[clamp(84px,13dvh,128px)]" : "h-[clamp(168px,29dvh,320px)]",
          )}
        >
          {[20, 40, 60, 80, 100].map((level) => (
            <div
              key={level}
              className="absolute inset-x-0 border-t border-line-faint"
              style={{ top: `${String(level)}%` }}
            />
          ))}
          <svg
            className="absolute inset-0 size-full overflow-visible"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <polygon
              points={[
                `${String(x(0))},100`,
                line(series),
                `${String(x(points.length - 1))},100`,
              ].join(" ")}
              className="fill-look-sky/10"
            />
            {prior && (
              <polyline
                points={line(prior)}
                fill="none"
                className="stroke-fg-3"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <polyline
              points={line(series)}
              fill="none"
              className="stroke-look-sky"
              strokeWidth="2.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {points.map((p, i) => (
            <div
              key={p.id}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${String(x(i))}%`, top: `${String(y(p.value))}%` }}
            >
              <div className="size-2 rounded-full bg-look-sky ring-2 ring-card" />
              <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded bg-card/95 px-1 text-xs font-semibold whitespace-nowrap">
                {p.text}
              </span>
            </div>
          ))}
        </div>
        <div className={cn("mt-3 flex text-center text-xs text-fg-2", compact && "mt-1")}>
          {points.map((p, i) => {
            const published = prior?.points[i];
            return (
              <div key={p.id} className="flex-1">
                {p.label}
                {published && (
                  <div className="mt-1 font-medium text-info">
                    {difference(series, p.value - published.value)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {prior && (
        <figcaption
          className={cn(
            "mt-4 flex items-center justify-center gap-4 text-xs text-fg-2",
            compact && "mt-2 justify-end",
          )}
        >
          <span className="flex items-center gap-2">
            <span className="w-5 border-t-2 border-look-sky" />
            Draft
          </span>
          <span className="flex items-center gap-2">
            <span className="w-5 border-t-2 border-dashed border-fg-3" />
            Published
          </span>
        </figcaption>
      )}
    </figure>
  );
}
