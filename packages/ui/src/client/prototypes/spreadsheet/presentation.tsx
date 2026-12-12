// A second consumer of the same data. No separate dashboard state.
import { LockKeyhole, ArrowUpRight, SlidersHorizontal, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { PlanProps } from "./grid.tsx";
import {
  cellAt,
  display,
  drivers,
  initial,
  model,
  money,
  months,
  quarter,
  type Book,
  type Driver,
} from "./plan.ts";

const series = [
  { row: 0, name: "Net revenue" },
  { row: 4, name: "Gross profit" },
  { row: 7, name: "Contribution" },
];
function Chart({ plan, metric }: { plan: PlanProps; metric: number }) {
  const values = months.map((_, i) => cellAt(plan.book, i, metric).value);
  const max = Math.max(...values.map(Math.abs), 1);
  const negative = values.some((v) => v < 0);
  return (
    <div className="mt-8">
      <div className="grid grid-cols-2 gap-4 text-center text-xs font-medium text-fg-3">
        <div className="border-b pb-2">Actuals · Q4 2026</div>
        <div className="border-b pb-2">Plan · Q1 2027</div>
      </div>
      <div className="flex h-56 gap-1 pt-8">
        {values.map((v, i) => {
          const height = (Math.abs(v) / max) * (negative ? 40 : 83);
          const base = negative ? 50 : 0;
          const bar = (
            <>
              <div
                className="absolute right-0 left-0 border-t border-line-strong"
                style={{ bottom: `${String(base)}%` }}
              />
              <div
                className={cn(
                  "absolute left-1/2 w-1/2 max-w-20 -translate-x-1/2",
                  v < 0 ? "rounded-b-md" : "rounded-t-md",
                  i < 3 ? "bg-prior" : "bg-look-sky",
                  i >= 3 && plan.col !== i && "opacity-65 group-hover:opacity-90",
                )}
                style={{
                  bottom: `${String(base + (Math.min(0, v) / max) * (negative ? 40 : 83))}%`,
                  height: `${String(height)}%`,
                }}
              />
              <span
                className="absolute inset-x-0 text-center text-xs font-semibold"
                style={
                  v < 0
                    ? { top: `${String(50 + height)}%` }
                    : { bottom: `${String(base + height + 3)}%` }
                }
              >
                {money(v)}
              </span>
            </>
          );
          return (
            <div key={months[i]} className={cn("relative flex-1", i === 3 && "ml-3")}>
              {i < 3 ? (
                bar
              ) : (
                <button
                  className="group absolute inset-0 cursor-pointer rounded-md hover:bg-hover"
                  type="button"
                  aria-label={`Adjust ${months[i] ?? ""} plan`}
                  onClick={() => {
                    plan.select(i, metric);
                  }}
                >
                  {bar}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1 pt-3 text-center text-xs">
        {months.map((month, i) => (
          <span
            className={cn(
              "flex-1 text-fg-2",
              i === 3 && "ml-3",
              i === plan.col && "font-bold text-foreground",
            )}
            key={month}
          >
            {month}
          </span>
        ))}
      </div>
    </div>
  );
}

function Adjust({ plan }: { plan: PlanProps }) {
  const { col, book, select, change } = plan;
  const controls: { driver: Driver; row: number }[] = [
    { driver: "growth", row: 1 },
    { driver: "cost", row: 2 },
    { driver: "spend", row: 5 },
  ];
  return (
    <aside className="rounded-card bg-card p-5 shadow-card">
      <div className="flex items-center gap-2 font-semibold">
        <SlidersHorizontal size={17} />
        Assumptions
      </div>
      <div className="mt-5 flex rounded-control bg-sunken p-1">
        {months.slice(3).map((name, i) => (
          <button
            className="flex-1 rounded-chip py-1.5 text-sm font-medium text-fg-2 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card"
            type="button"
            key={name}
            aria-pressed={i + 3 === col}
            onClick={() => {
              select(i + 3, 1);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {controls.map(({ driver, row }) => {
        const { name, min, max, step } = drivers[driver];
        const value = cellAt(book, col, row).value;
        return (
          <label className="mt-6 block text-sm" key={name}>
            <span className="flex items-center justify-between gap-2 text-fg-2">
              <span className="flex items-center gap-1">
                {plan.locked(driver) && <LockKeyhole size={14} />}
                {name}
              </span>
              <b className="font-semibold text-foreground">{display(driver, value)}</b>
            </span>
            <input
              aria-label={name}
              disabled={plan.locked(driver)}
              aria-valuetext={display(driver, value)}
              type="range"
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={(e) => {
                change(col, driver, e.currentTarget.valueAsNumber);
              }}
              className="mt-3 w-full cursor-pointer accent-water-deep disabled:cursor-not-allowed disabled:opacity-50"
            />
          </label>
        );
      })}
      <div className="mt-6 border-t pt-4 text-sm text-fg-2">
        {months[col]} contribution margin
        <div className="mt-1 text-2xl font-semibold text-foreground">
          {cellAt(book, col, 8).text}
        </div>
      </div>
    </aside>
  );
}
export function Presentation({ plan, open }: { plan: PlanProps; open: () => void }): ReactNode {
  const [metric, setMetric] = useState(0);
  const baseline: Book = model(initial, false);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section className="min-w-0 rounded-card bg-card p-6 shadow-card">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="font-semibold">Q1 2027 outlook</h2>
          <Button variant="ghost" size="sm" onClick={open}>
            <Table2 />
            Open sheet
            <ArrowUpRight />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-4">
          {series.map(({ name, row }) => {
            const total = quarter(plan.book, row);
            const diff = total - quarter(baseline, row);
            return (
              <button
                type="button"
                className="border-b-2 border-transparent pb-3 text-left hover:border-line-strong aria-pressed:border-water-deep"
                key={name}
                onClick={() => {
                  setMetric(row);
                }}
                aria-pressed={row === metric}
              >
                <span className="text-sm font-medium text-fg-2">{name}</span>
                <span className="mt-1 block text-xl font-semibold tracking-tight xl:text-2xl">
                  {money(total)}
                </span>
                <span
                  className={cn(
                    "text-xs",
                    diff === 0 ? "text-fg-3" : diff > 0 ? "text-good" : "text-bad",
                  )}
                >
                  {diff === 0
                    ? "At baseline"
                    : `${(diff > 0 ? "+" : "") + money(diff)} vs baseline`}
                </span>
              </button>
            );
          })}
        </div>
        <div className="min-w-0 overflow-x-auto">
          <div className="min-w-[510px]">
            <Chart plan={plan} metric={metric} />
          </div>
        </div>
      </section>
      <Adjust plan={plan} />
    </div>
  );
}
