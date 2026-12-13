// Storybook only. These numbers illustrate the layout; the template does not copy them.
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { CARD } from "../components/card-style.ts";
import { Segmented } from "../components/segmented.tsx";
import { Sparkline } from "../components/sparkline.tsx";
import { muted } from "./marketplace-browse.tsx";

import { dashboard, days, prior } from "./marketplace-sample.ts";

export function TemplatePreview({
  id,
  options,
  value,
  change,
}: {
  id: string;
  options: [string, string, string];
  value: string;
  change: (value: string) => void;
}): ReactNode {
  const alternate = value === options[2];
  const sample = dashboard(id, alternate);
  return (
    <section className="min-w-0 space-y-4 rounded-card bg-sunken/50 p-4 tabular-nums sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Preview · sample data</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-2">
          {sample.filter}
          <Segmented
            look="range"
            label={sample.filter}
            value={value}
            onChange={change}
            choices={options.slice(1).map((label) => ({ value: label, label }))}
          />
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 sm:gap-4">
        {sample.metrics.map(([label, amount]) => (
          <div className={cn(CARD, "p-3 sm:p-4")} key={label}>
            <dt className="text-xs text-fg-2">{label}</dt>
            <dd className="mt-2 text-base font-semibold tracking-tight sm:text-xl">{amount}</dd>
          </div>
        ))}
      </dl>
      {id === "sales" && (
        <div className={cn(CARD, "p-4")}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">Daily net revenue</h4>
            <span className="flex items-center gap-2 text-xs text-fg-2">
              <span className="w-5 border-t-2 border-look-sky" /> This week{" "}
              <span className="w-5 border-t-2 border-dashed border-fg-3" />
              {value}
            </span>
          </div>
          <Sparkline className="h-20" current={days} previous={prior(alternate)} />
          <div className="flex justify-between text-xs text-fg-2">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
        </div>
      )}
      <div className={cn(CARD, "overflow-x-auto p-4")}>
        <table className="w-full whitespace-nowrap text-right text-sm">
          <caption className="mb-3 text-left font-semibold">{sample.title}</caption>
          <thead>
            <tr>
              {sample.columns.map((col) => (
                <th
                  className="pb-2 pl-4 text-xs font-medium text-fg-2 first:pl-0 first:text-left"
                  key={col}
                  scope="col"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sample.rows.map((row) => (
              <tr key={row[0]} className="border-t border-line-faint">
                {row.map((cell, i) => (
                  <td
                    key={sample.columns[i]}
                    className={cn(
                      "py-3 pl-4 align-top first:pl-0 first:text-left",
                      i === row.length - 1 && "font-semibold",
                      id === "cover" && i === 4 && Number(cell) < 7 && "text-warning",
                    )}
                  >
                    {id === "repeat" && i === 3 ? (
                      <span className="flex items-center justify-end gap-3">
                        <span className="h-2 w-20 rounded-full bg-sunken">
                          <span
                            className="block h-2 rounded-full bg-look-sky"
                            style={{ width: cell }}
                          />
                        </span>
                        <span className="w-9">{cell}</span>
                      </span>
                    ) : (
                      cell
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p aria-live="polite" className={muted}>
        {sample.note}
      </p>
    </section>
  );
}
