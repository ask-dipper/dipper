// Phone Pulse tab (concept/phone.md#pulse): collapsible 7d/30d metric list, Edit -> Chat,
// and pinned "Kick something off" skills shelf anchored above the tab bar.
import type { HomeMetric, PulsePeriod, PulseResult, SkillSummary } from "@dipper/core/browser";
import { Pencil, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { Bird } from "../brand/bird.tsx";
import { formatAsOf } from "../data/as-of.ts";
import { useClock } from "../data/clock.ts";
import { useLoad } from "../data/load.ts";
import { Problem } from "../states/problem.tsx";
import { PulseRow } from "./pulse-row.tsx";

const PERIODS: readonly { readonly key: PulsePeriod; readonly label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
];

export type PulseApi = Pick<
  Api,
  "calendar" | "pulseGet" | "pulseSet" | "runPulseMetric" | "listSkills"
>;

export interface PulseTabProps {
  readonly api: PulseApi;
  readonly chatAvailable: boolean;
  readonly period: PulsePeriod;
  readonly onPeriodChange: (period: PulsePeriod) => void;
  readonly onPulseKnown?: ((info: Pick<PulseResult, "mode" | "canChoose">) => void) | undefined;
  readonly onAskChat: (prompt: string) => void;
}

export function PeriodToggle({
  period,
  onChange,
}: {
  readonly period: PulsePeriod;
  readonly onChange: (next: PulsePeriod) => void;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label="Date range"
      className="inline-flex rounded-control bg-sunken p-0.5"
    >
      {PERIODS.map((item) => (
        <button
          key={item.key}
          type="button"
          aria-pressed={period === item.key}
          onClick={() => {
            onChange(item.key);
          }}
          className={cn(
            "rounded-md px-2.5 py-1 text-caption font-medium transition-colors",
            period === item.key
              ? "bg-card text-foreground shadow-card"
              : "text-fg-2 hover:text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function SkillsShelf({
  skills,
  onRunSkill,
}: {
  readonly skills: readonly SkillSummary[];
  readonly onRunSkill: (skill: SkillSummary) => void;
}): ReactNode {
  if (skills.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Kick something off"
      className="shrink-0 border-t border-line-faint bg-background px-4 pt-2.5 pb-2"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-caption font-semibold text-fg-2">Kick something off</span>
          <span className="text-badge text-fg-3">Skills</span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {skills.map((skill) => (
            <button
              key={skill.name}
              type="button"
              onClick={() => {
                onRunSkill(skill);
              }}
              className="flex shrink-0 items-center gap-1.5 rounded-control border border-border bg-card px-3 py-2 text-left text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Sparkles className="size-3.5 text-brand-strong" aria-hidden="true" />
              <span>{skill.name}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function PulseMetaBar({
  pulse,
  asOfText,
  chatAvailable,
  onEdit,
}: {
  readonly pulse: PulseResult;
  readonly asOfText: string | undefined;
  readonly chatAvailable: boolean;
  readonly onEdit: () => void;
}): ReactNode {
  const syncLabel = pulse.mode === "sync_home" ? "Synced with Home" : "Custom";
  return (
    <div className="flex items-center justify-between px-0.5">
      <span className="text-badge text-fg-3 tabular-nums">
        {asOfText === undefined ? syncLabel : `${syncLabel} · As of ${asOfText}`}
      </span>
      {chatAvailable && pulse.canChoose ? (
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-caption font-medium text-fg-2 hover:bg-hover hover:text-foreground"
        >
          <Pencil className="size-3" aria-hidden="true" />
          Edit
        </button>
      ) : null}
    </div>
  );
}

function EmptyPulse({ chatAvailable }: { readonly chatAvailable: boolean }): ReactNode {
  return (
    <div className="flex flex-col items-center gap-2 rounded-card bg-card p-6 text-center shadow-card">
      <Bird size={36} />
      <p className="text-body font-semibold text-foreground">No metrics on Pulse yet</p>
      <p className="text-caption text-fg-2">
        {chatAvailable
          ? "Ask Dipper to pick metrics for your phone Pulse."
          : "Add metrics to Home on a computer to see them here."}
      </p>
    </div>
  );
}

function PulseMetricList({
  api,
  metrics,
  period,
  chatAvailable,
  expandedId,
  onToggle,
  onAskWhy,
  onAsOf,
}: {
  readonly api: PulseApi;
  readonly metrics: readonly HomeMetric[];
  readonly period: PulsePeriod;
  readonly chatAvailable: boolean;
  readonly expandedId: string | null;
  readonly onToggle: (name: string) => void;
  readonly onAskWhy: (metric: HomeMetric) => void;
  readonly onAsOf: (metric: string, asOf: string | null) => void;
}): ReactNode {
  if (metrics.length === 0) {
    return <EmptyPulse chatAvailable={chatAvailable} />;
  }
  return (
    <div className="flex flex-col divide-y divide-line-faint overflow-hidden rounded-card bg-card shadow-card">
      {metrics.map((metric) => (
        <PulseRow
          key={metric.name}
          api={api}
          metric={metric}
          period={period}
          expanded={expandedId === metric.name}
          chatAvailable={chatAvailable}
          onToggle={() => {
            onToggle(metric.name);
          }}
          onAskWhy={onAskWhy}
          onAsOf={onAsOf}
        />
      ))}
    </div>
  );
}

function oldestCutoff(
  times: Readonly<Record<string, string | null>>,
  metrics: readonly HomeMetric[],
  period: PulsePeriod,
): string | undefined {
  const values = metrics
    .map(({ name }) => times[`${period}:${name}`])
    .filter((value): value is string | null => value !== undefined);
  if (values.length === 0 || values.some((value) => value === null)) {
    return undefined;
  }
  const strings = values.filter((value): value is string => value !== null);
  return strings.reduce((oldest, time) => (Date.parse(time) < Date.parse(oldest) ? time : oldest));
}

function whyMetricPrompt(title: string, period: PulsePeriod): string {
  const days = period === "7d" ? "7" : "30";
  return `Why did ${title} change over the last ${days} completed days compared with the prior ${days} days?`;
}

function usePulseAsOf(
  api: Pick<Api, "calendar">,
  metrics: readonly HomeMetric[],
  period: PulsePeriod,
) {
  const clock = useClock(api);
  const [asOfByKey, setAsOfByKey] = useState<Readonly<Record<string, string | null>>>({});
  const onAsOf = useCallback(
    (metric: string, asOf: string | null): void => {
      const key = `${period}:${metric}`;
      setAsOfByKey((prev) => (prev[key] === asOf ? prev : { ...prev, [key]: asOf }));
    },
    [period],
  );
  const cutoff = oldestCutoff(asOfByKey, metrics, period);
  const asOfText =
    cutoff === undefined || clock === undefined
      ? undefined
      : formatAsOf(cutoff, clock.timezone, clock.now);
  return { asOfText, onAsOf };
}

interface PulseBodyProps {
  readonly api: PulseApi;
  readonly pulse: PulseResult;
  readonly period: PulsePeriod;
  readonly chatAvailable: boolean;
  readonly skills: readonly SkillSummary[];
  readonly onAskChat: (prompt: string) => void;
}

function PulseBody({
  api,
  pulse,
  period,
  chatAvailable,
  skills,
  onAskChat,
}: PulseBodyProps): ReactNode {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { asOfText, onAsOf } = usePulseAsOf(api, pulse.metrics, period);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <PulseMetaBar
          pulse={pulse}
          asOfText={asOfText}
          chatAvailable={chatAvailable}
          onEdit={() => {
            onAskChat("I'd like to customize the metrics on my phone Pulse.");
          }}
        />
        <PulseMetricList
          api={api}
          metrics={pulse.metrics}
          period={period}
          chatAvailable={chatAvailable}
          expandedId={expandedId}
          onToggle={(name) => {
            setExpandedId((prev) => (prev === name ? null : name));
          }}
          onAskWhy={(metric) => {
            onAskChat(whyMetricPrompt(metric.title, period));
          }}
          onAsOf={onAsOf}
        />
      </div>
      {chatAvailable ? (
        <SkillsShelf
          skills={skills}
          onRunSkill={(skill) => {
            onAskChat(`/${skill.name}`);
          }}
        />
      ) : null}
    </div>
  );
}

export function PulseTab({
  api,
  chatAvailable,
  period,
  onPeriodChange,
  onPulseKnown,
  onAskChat,
}: PulseTabProps): ReactNode {
  const loadPulse = useCallback(async (signal: AbortSignal) => api.pulseGet(signal), [api]);
  const loadSkills = useCallback(async () => api.listSkills(), [api]);
  const pulseLoad = useLoad(loadPulse);
  const skillsLoad = useLoad(chatAvailable ? loadSkills : undefined);
  const syncedPeriod = useRef(false);

  useEffect(() => {
    if (pulseLoad.state !== "loaded") {
      return;
    }
    onPulseKnown?.({ mode: pulseLoad.value.mode, canChoose: pulseLoad.value.canChoose });
    if (!syncedPeriod.current) {
      syncedPeriod.current = true;
      if (pulseLoad.value.period !== period) {
        onPeriodChange(pulseLoad.value.period);
      }
    }
  }, [onPeriodChange, onPulseKnown, period, pulseLoad]);

  if (pulseLoad.state === "loading") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <Bird size={36} working />
        <p className="text-caption text-fg-2">Dipping into the numbers…</p>
      </div>
    );
  }
  if (pulseLoad.state === "failed") {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        <Problem text={pulseLoad.message} />
        {pulseLoad.retry === undefined ? null : (
          <button
            type="button"
            onClick={pulseLoad.retry}
            className="inline-flex h-9 items-center justify-center rounded-md border border-border bg-card px-3 text-label font-medium text-foreground hover:bg-hover"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <PulseBody
      api={api}
      pulse={pulseLoad.value}
      period={period}
      chatAvailable={chatAvailable}
      skills={skillsLoad.state === "loaded" ? skillsLoad.value : []}
      onAskChat={onAskChat}
    />
  );
}
