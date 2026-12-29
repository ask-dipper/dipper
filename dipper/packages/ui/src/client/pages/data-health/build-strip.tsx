// The compact strip above the sources table for Build models, the only load shown there
// (concept/interface.md#data-health-page; placeOfLoad in core). Keeps it visually distinct from
// scheduled data sources without filling a table row with dashes.
import type { OneLoad } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import type { Clock } from "../../data/clock.ts";
import { LastRun } from "./last-run.tsx";
import type { RunActions } from "./run-details.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";
import { compactDuration, RunNow, tookMs, waysOf, type LoadEdits } from "./way-cells.tsx";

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
            <span className="text-body font-medium text-foreground" title={load.name}>
              {load.title}
            </span>
            <span className="rounded-chip bg-sunken px-2 py-0.5 text-badge font-medium text-fg-2">
              {way.title}
            </span>
          </div>
          {load.about === undefined ? null : (
            <span className="text-caption text-fg-3">{load.about}</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-5 text-label tabular-nums">
        <LastRun run={way.lastRun} clock={clock} getRun={getRun} />
        <Duration took={took} average={average} />
        {edits !== undefined && load.projectCommit !== undefined ? (
          <CheckProject
            key={load.projectCommit}
            commit={load.projectCommit}
            check={edits.checkProject}
          />
        ) : null}
        {edits === undefined ? null : <RunNow load={load} way={way} edits={edits} />}
      </div>
    </div>
  );
}

/** A new commit closes the old confirmation rather than changing what its button starts. */
function CheckProject({
  commit,
  check,
}: {
  readonly commit: string;
  readonly check: LoadEdits["checkProject"];
}): ReactNode {
  const [open, show] = useState(false);
  const { busy, problem, run } = useAction({ again: true });
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger className="text-label font-medium underline-offset-4 hover:underline">
        Check project
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-3 text-body">
        <p className="font-medium">
          Check commit <code>{commit.slice(0, 12)}</code>
        </p>
        <p>
          Build and test this project in scratch schemas using the current source settings. This
          uses warehouse compute and publishes nothing.
        </p>
        <Problem text={problem} className="text-label text-bad" />
        <Button
          disabled={busy}
          onClick={() => {
            run(async () => {
              await check(commit);
              show(false);
            });
          }}
        >
          {busy ? "Starting…" : "Start check"}
        </Button>
      </PopoverContent>
    </Popover>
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
      {took === undefined ? null : compactDuration(took)}
      {average === undefined ? null : (
        <span className="text-caption text-fg-3">
          {took === undefined ? "Avg" : " · avg"} {average}
        </span>
      )}
    </span>
  );
}
