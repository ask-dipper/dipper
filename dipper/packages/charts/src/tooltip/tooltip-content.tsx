"use client";

import type { ReactNode } from "react";
import { intFmt } from "../chart-formatters.ts";

export interface TooltipRow {
  readonly color: string;
  readonly label: string;
  readonly value: string | number;
}

export interface TooltipContentProps {
  readonly title?: string | undefined;
  readonly rows: readonly TooltipRow[];
  /** Optional additional content (e.g., markers) */
  readonly children?: ReactNode | undefined;
}

export function TooltipContent({ title, rows, children }: TooltipContentProps): ReactNode {
  return (
    <div className="overflow-hidden">
      <div className="px-3 py-2.5">
        {title !== undefined && title !== "" ? (
          <div className="mb-2 text-left font-chart-strong text-chart-tooltip-foreground text-chart-caption">
            {title}
          </div>
        ) : null}
        <div className="space-y-1.5">
          {rows.map((row) => (
            <div
              className="flex items-center justify-between gap-4"
              key={`${row.label}-${row.color}`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
                <span className="text-chart-tooltip-muted text-chart-body">{row.label}</span>
              </div>
              <span className="font-chart-strong text-chart-tooltip-foreground text-chart-body tabular-nums">
                {typeof row.value === "number" ? intFmt(row.value) : row.value}
              </span>
            </div>
          ))}
        </div>

        {children !== undefined && children !== null && children !== false ? (
          <div className="mt-2 transition-opacity duration-200 ease-out">{children}</div>
        ) : null}
      </div>
    </div>
  );
}

TooltipContent.displayName = "TooltipContent";
