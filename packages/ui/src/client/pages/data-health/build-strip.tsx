// The compact strip above the sources table for Build models, the only load shown there
// (concept/interface.md#data-health-page; placeOfLoad in core). Keeps it visually distinct from
// scheduled data sources without filling a table row with dashes.
import type { LoadList } from "@dipper/core/browser";
import type { ReactNode } from "react";
import type { Clock } from "../../data/clock.ts";
import { LastRun } from "./last-run.tsx";
import type { RunActions } from "./run-details.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";
import { compactDuration, RunNow, tookMs, waysOf, type LoadEdits } from "./way-cells.tsx";

type OneLoad = LoadList["loads"][number];

interface BuildStripProps {
  readonly load: OneLoad;
  readonly clock: Clock;
  readonly edits: LoadEdits | undefined;
  readonly getRun: RunActions["getRun"];
}

export function BuildStrip({ load, clock, edits, getRun }: BuildStripProps): ReactNode {
  const [way] = waysOf(load);
  if (way === undefined) {
    return null;
  }
  const took = tookMs(way.lastRun);
  const average =
    way.usualSeconds === undefined ? undefined : compactDuration(way.usualSeconds * 1000);
  return (
    <div
      data-build-load={load.name}
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-control bg-background/70 px-4 py-3"
    >
      <div className="flex items-center gap-3">
        <SourceIcon kind="build" />
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-medium text-foreground" title={load.name}>
              {load.title}
            </span>
            <span className="rounded-chip bg-sunken px-2 py-0.5 text-[11.5px] font-medium text-fg-2">
              {way.title}
            </span>
          </div>
          {load.about === undefined ? null : (
            <span className="text-[12.5px] text-fg-3">{load.about}</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-5 text-[13px] tabular-nums">
        {way.lastRun === undefined ? (
          <span className="text-fg-3">Not run yet</span>
        ) : (
          <LastRun run={way.lastRun} clock={clock} getRun={getRun} />
        )}
        <Duration took={took} average={average} />
        {edits === undefined ? null : <RunNow load={load} way={way} edits={edits} />}
      </div>
    </div>
  );
}

function Duration({
  took,
  average,
}: {
  readonly took: number | undefined;
  readonly average: string | undefined;
}): ReactNode {
  if (took === undefined && average === undefined) {
    return null;
  }
  return (
    <span className="whitespace-nowrap text-foreground">
      {took === undefined ? "–" : compactDuration(took)}
      {average === undefined ? null : (
        <span className="text-[12.5px] text-fg-3"> · avg {average}</span>
      )}
    </span>
  );
}
