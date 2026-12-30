// What a proposed refresh rule would change, as lineage.refresh.preview gives it: what stops it,
// what it does to everything after the model, and what Dipper can't see.
import type {
  RefreshEffect,
  RefreshFinding,
  RefreshPreview,
  LineageLayer,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { StatusChip } from "../../../components/status-chip.tsx";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { zoneWords } from "./build-words.ts";
import { isTechnicalName, LayerIcon } from "./lineage-labels.tsx";

const LEVEL: Readonly<Record<RefreshFinding["level"], { word: string; tone: string }>> = {
  blocker: { word: "Can’t be used", tone: "bg-bad-bg text-bad" },
  conflict: { word: "Breaks a limit", tone: "bg-bad-bg text-bad" },
  warning: { word: "Check this", tone: "bg-warning-bg text-warning" },
  gap: { word: "Not known", tone: "bg-sunken text-fg-2" },
};

const CHANGE: Readonly<Record<RefreshEffect["change"], { word: string; tone: string }>> = {
  mixed: { word: "Two ages", tone: "bg-warning-bg text-warning" },
  less_often: { word: "Less often", tone: "bg-sunken text-fg-2" },
  older: { word: "Older", tone: "bg-sunken text-fg-2" },
  newer: { word: "Newer", tone: "bg-good-bg text-good" },
  more_often: { word: "More often", tone: "bg-good-bg text-good" },
  unknown: { word: "Not known", tone: "bg-sunken text-fg-2" },
};

const HEADING = "text-label font-medium";

function Findings({ findings }: Pick<RefreshPreview, "findings">): ReactNode {
  return (
    <ul aria-label="What to know first" className="flex flex-col gap-2">
      {findings.map(({ level, code, node, text }) => (
        <li key={`${code}-${node ?? ""}-${text}`} className="flex items-start gap-2 text-caption">
          <StatusChip tone={LEVEL[level].tone}>{LEVEL[level].word}</StatusChip>
          <span className="pt-0.5 text-foreground">{text}</span>
        </li>
      ))}
    </ul>
  );
}

function ItemName({
  layer,
  title,
  consumerKind,
}: Pick<RefreshEffect, "title" | "consumerKind"> & { readonly layer: LineageLayer }): ReactNode {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-label">
      <LayerIcon layer={layer} consumerKind={consumerKind} className="text-fg-3" />
      <span className={cn("truncate", isTechnicalName(layer) ? "font-mono" : "")}>{title}</span>
    </span>
  );
}

function Effect({ effect }: { readonly effect: RefreshEffect }): ReactNode {
  const { title, change, reason, path, loads } = effect;
  return (
    <li className="flex flex-col gap-1 border-t border-line-faint py-2.5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <ItemName {...effect} />
        <StatusChip tone={CHANGE[change].tone}>{CHANGE[change].word}</StatusChip>
      </div>
      <p className="text-caption text-fg-2">{reason}</p>
      <ul className="text-caption text-foreground tabular-nums">
        {loads.map((load) => (
          <li key={load.load}>
            {load.title}: {load.before} now, {load.after} then
          </li>
        ))}
      </ul>
      {path.length < 2 ? null : (
        <p aria-label={`How ${title} is reached`} className="text-caption text-fg-3">
          {path.join(" → ")}
        </p>
      )}
    </li>
  );
}

/** How many are listed at first. */
const LISTED = 6;

function Effects({ effects }: Pick<RefreshPreview, "effects">): ReactNode {
  const [all, setAll] = useState(false);
  const shown = all ? effects : effects.slice(0, LISTED);
  return (
    <section aria-label="What would change" className="flex flex-col gap-2.5">
      <h4 className={HEADING}>What would change</h4>
      {effects.length === 0 ? (
        <p className="text-caption text-fg-2">Nothing you can open.</p>
      ) : (
        <ul>
          {shown.map((effect) => (
            <Effect key={effect.node} effect={effect} />
          ))}
        </ul>
      )}
      {shown.length === effects.length ? null : (
        <button
          type="button"
          className="self-start text-caption font-medium text-fg-2 underline hover:text-foreground"
          onClick={() => {
            setAll(true);
          }}
        >
          Show {String(effects.length - shown.length)} more
        </button>
      )}
    </section>
  );
}

function Unchanged({ unchanged }: Pick<RefreshPreview, "unchanged">): ReactNode {
  return unchanged.length === 0 ? null : (
    <details className="text-caption">
      <summary className="cursor-pointer text-label font-medium">
        {counted(unchanged.length, "item")} on the same loads would stay as fresh as now
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5">
        {unchanged.map(({ node, title, layer, reason }) => (
          <li key={node} className="flex flex-wrap items-baseline gap-x-2">
            <ItemName layer={layer} title={title} />
            <span className="text-fg-3">{reason}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function nextWords({ next, timezone }: RefreshPreview, clock: Clock | undefined): string {
  const times = next.map((at) => formatAsOf(at, timezone, clock?.now ?? new Date(next[0] ?? at)));
  return `Next due from ${times.join(", then ")}, ${zoneWords(timezone)}.`;
}

export function RefreshResult({
  preview,
  clock,
}: {
  readonly preview: RefreshPreview;
  readonly clock: Clock | undefined;
}): ReactNode {
  const { before, after, changes, timing, next, findings, effects, unchanged, ok, setting } =
    preview;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h4 className={HEADING}>{changes ? after : "This is how it works now"}</h4>
        <p className="text-caption text-fg-2">
          {changes ? `Now: ${before}.` : `${before}.`}
          {next.length === 0 ? "" : ` ${nextWords(preview, clock)}`}
        </p>
      </div>
      <Findings findings={findings} />
      {ok ? (
        <ul className="flex list-disc flex-col gap-1 pl-4 text-caption text-fg-2">
          {timing.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {effects.length === 0 && !ok ? null : <Effects effects={effects} />}
      <Unchanged unchanged={unchanged} />
      <details className="text-caption">
        <summary className="cursor-pointer text-label font-medium">
          What client.yaml would say
        </summary>
        {setting.yaml === undefined ? (
          <p className="mt-2 text-fg-2">Nothing. The setting at {setting.path} is taken out.</p>
        ) : (
          <pre className="mt-2 overflow-x-auto rounded-control bg-sunken px-3 py-2 font-mono text-foreground">
            {setting.yaml}
          </pre>
        )}
      </details>
    </div>
  );
}
