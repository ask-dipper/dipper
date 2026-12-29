// One collapsible metric row on phone Pulse (concept/phone.md#pulse).
// Each row loads independently so one slow or failing metric never blocks the rest.
import { changeOf, type Change, type HomeMetric, type PulsePeriod } from "@dipper/core/browser";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon, RotateCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, HomeMetricAnswer } from "../api.ts";
import { Sparkline } from "../components/sparkline.tsx";
import { formatNumber } from "../data/format.ts";
import { useLoad } from "../data/load.ts";

const TONES: Readonly<Record<Change["verdict"], string>> = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-bg text-neutral",
};

const ARROWS = {
  up: ArrowUpIcon,
  down: ArrowDownIcon,
  none: ArrowRightIcon,
} as const;

export interface PulseRowProps {
  readonly api: Pick<Api, "runPulseMetric">;
  readonly metric: HomeMetric;
  readonly period: PulsePeriod;
  readonly expanded: boolean;
  readonly chatAvailable: boolean;
  readonly onToggle: () => void;
  readonly onAskWhy: (metric: HomeMetric) => void;
  readonly onAsOf: (metric: string, asOf: string | null) => void;
}

function numericOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  field: string,
): number | null {
  const raw = rows[0]?.[field];
  return typeof raw === "number" ? raw : null;
}

function readingChange(metric: string, reading: HomeMetricAnswer): Change | null {
  const column = reading.columns.find(({ name }) => name === metric);
  if (column === undefined) {
    return null;
  }
  return changeOf(
    column,
    numericOf(reading.current.rows, metric),
    numericOf(reading.comparison?.rows ?? [], metric),
  );
}

function formatMetricAmount(value: number, metric: string, reading: HomeMetricAnswer): string {
  const column = reading.columns.find(({ name }) => name === metric);
  return formatNumber(value, column?.format, {
    compact: Math.abs(value) >= 1_000_000,
  });
}

function formattedMetricValue(metric: string, reading: HomeMetricAnswer): string {
  const raw = reading.current.rows[0]?.[metric];
  if (typeof raw !== "number") {
    return raw === undefined || raw === null ? "—" : String(raw);
  }
  return formatMetricAmount(raw, metric, reading);
}

function DeltaPill({ change }: { readonly change: Change }): ReactNode {
  const Arrow = ARROWS[change.direction];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-badge font-semibold tabular-nums",
        TONES[change.verdict],
      )}
    >
      <Arrow className="size-3" aria-hidden="true" />
      {change.text}
    </span>
  );
}

function ExpandedBody({
  metric,
  period,
  reading,
  change,
  chatAvailable,
  onAskWhy,
}: {
  readonly metric: HomeMetric;
  readonly period: PulsePeriod;
  readonly reading: HomeMetricAnswer;
  readonly change: Change | null;
  readonly chatAvailable: boolean;
  readonly onAskWhy: (metric: HomeMetric) => void;
}): ReactNode {
  const days = period === "7d" ? "7" : "30";
  const previous =
    change === null ? undefined : formatMetricAmount(change.previous, metric.name, reading);

  return (
    <div className="flex flex-col gap-2.5 bg-sunken px-3.5 py-3">
      <Sparkline
        id={`pulse-expanded-${metric.name}-${period}`}
        current={reading.trend.current}
        previous={reading.trend.previous}
        className="h-11"
      />
      <div className="flex items-center justify-between text-caption text-fg-2 tabular-nums">
        <span>Last {days} completed days</span>
        {previous === undefined ? null : (
          <span>
            Prior {days}d: {previous}
          </span>
        )}
      </div>
      {chatAvailable ? (
        <button
          type="button"
          onClick={() => {
            onAskWhy(metric);
          }}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-card px-2.5 text-caption font-medium text-foreground shadow-card hover:bg-hover"
        >
          <Sparkles className="size-3.5 text-fg-2" aria-hidden="true" />
          Ask Dipper why
        </button>
      ) : null}
    </div>
  );
}

function FailedRow({
  title,
  retry,
}: {
  readonly title: string;
  readonly retry?: (() => void) | undefined;
}): ReactNode {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-3">
      <div className="min-w-0">
        <p className="truncate text-label font-semibold text-foreground">{title}</p>
        <p className="text-caption text-bad">Couldn’t load this metric.</p>
      </div>
      {retry === undefined ? null : (
        <button
          type="button"
          onClick={retry}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
        >
          <RotateCw className="size-3.5" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}

function RowButton({
  metric,
  period,
  reading,
  change,
  expanded,
  onToggle,
}: {
  readonly metric: HomeMetric;
  readonly period: PulsePeriod;
  readonly reading: HomeMetricAnswer | undefined;
  readonly change: Change | null;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const comparison = period === "7d" ? "vs prior 7d" : "vs prior 30d";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-hover"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-label font-semibold text-foreground">{metric.title}</p>
        <p className="text-badge text-fg-3">{comparison}</p>
      </div>
      <div className="w-16 shrink-0">
        {reading === undefined ? (
          <div className="h-6 rounded-mark bg-sunken" aria-hidden="true" />
        ) : (
          <Sparkline
            id={`pulse-row-${metric.name}-${period}`}
            current={reading.trend.current}
            previous={reading.trend.previous}
            className="h-6"
          />
        )}
      </div>
      <div className="flex flex-col items-end gap-0.5 tabular-nums">
        {reading === undefined ? (
          <div className="h-5 w-14 rounded-mark bg-sunken" aria-hidden="true" />
        ) : (
          <>
            <span className="text-body font-bold text-foreground">
              {formattedMetricValue(metric.name, reading)}
            </span>
            {change === null ? null : <DeltaPill change={change} />}
          </>
        )}
      </div>
    </button>
  );
}

export function PulseRow({
  api,
  metric,
  period,
  expanded,
  chatAvailable,
  onToggle,
  onAskWhy,
  onAsOf,
}: PulseRowProps): ReactNode {
  const load = useLoad(
    useCallback(async () => api.runPulseMetric(metric.name, period), [api, metric.name, period]),
  );

  useEffect(() => {
    if (load.state === "loaded") {
      onAsOf(metric.name, load.value.asOf ?? null);
    }
  }, [load, metric.name, onAsOf]);

  if (load.state === "failed") {
    return <FailedRow title={metric.title} retry={load.retry} />;
  }

  const reading = load.state === "loaded" ? load.value : undefined;
  const change = reading === undefined ? null : readingChange(metric.name, reading);

  return (
    <div className="flex flex-col">
      <RowButton
        metric={metric}
        period={period}
        reading={reading}
        change={change}
        expanded={expanded && reading !== undefined}
        onToggle={onToggle}
      />
      {expanded && reading !== undefined ? (
        <ExpandedBody
          metric={metric}
          period={period}
          reading={reading}
          change={change}
          chatAvailable={chatAvailable}
          onAskWhy={onAskWhy}
        />
      ) : null}
    </div>
  );
}
