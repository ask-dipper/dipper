// The Runs card's summary above the timeline. One history load can queue hundreds of batches.
import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { StatusChip } from "../../components/status-chip.tsx";
import { formatCount } from "../../data/format.ts";
import { stageOf } from "../../data/run-status.ts";
import { chipOf, runPartition } from "./run-details.tsx";
import { durationInWords, type PastRun } from "./timeline-model.ts";

interface HistoryGroup {
  readonly id: string;
  readonly job: string;
  readonly batches: PastRun[];
}

/** Keep the timeline's oldest-first order, placing each history load where its first batch waits. */
function activeGroups(runs: readonly PastRun[]): readonly (PastRun | HistoryGroup)[] {
  const ordered: (PastRun | HistoryGroup)[] = [];
  const histories = new Map<string, HistoryGroup>();
  for (const run of [...runs].reverse()) {
    if (run.status !== "running" && run.status !== "queued") {
      continue;
    }
    if (run.backfillId === undefined) {
      ordered.push(run);
      continue;
    }
    const group = histories.get(run.backfillId);
    if (group === undefined) {
      const first = { id: run.backfillId, job: run.job, batches: [run] };
      histories.set(run.backfillId, first);
      ordered.push(first);
    } else {
      group.batches.push(run);
    }
  }
  return ordered;
}

function summaryOf(batches: readonly PastRun[]): string {
  const running = batches.filter(({ status }) => status === "running").length;
  const queued = batches.length - running;
  return [
    running === 0 ? "" : `${formatCount(running)} running`,
    queued === 0 ? "" : `${formatCount(queued)} queued`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Running, and not waiting its turn partway. */
const isWorking = (run: PastRun): boolean =>
  run.status === "running" && stageOf(run)?.stage !== "waiting";

function statusLine(run: PastRun, now: number): string {
  const stage = stageOf(run);
  if (stage !== undefined) {
    const so = durationInWords(now - Date.parse(stage.at));
    return {
      waiting: ` is waiting, ${so} so far. ${stage.why ?? ""}`,
      loading: ` is loading, ${so} so far.`,
      building: ` has loaded. Its models are building, ${so} so far.`,
    }[stage.stage];
  }
  if (run.status === "running") {
    return run.startedAt === undefined
      ? " is starting."
      : ` is running, ${durationInWords(now - Date.parse(run.startedAt))} so far.`;
  }
  return ` is queued. ${run.waiting?.why ?? "It starts as soon as there’s room."}`;
}

type SelectBatch = (run: PastRun, anchor: HTMLElement) => void;

function BatchButton({
  run,
  index,
  select,
}: {
  readonly run: PastRun;
  readonly index: number;
  readonly select: SelectBatch;
}): ReactNode {
  const { tone, word } = chipOf(run);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="flex min-h-8 w-full flex-wrap items-center justify-between gap-x-3 rounded-md px-2 text-left hover:bg-hover -outline-offset-3"
      onClick={(event) => {
        select(run, event.currentTarget);
      }}
    >
      <span className="min-w-0 break-words tabular-nums">
        {runPartition(run) ?? `Batch ${formatCount(index + 1)}`}
      </span>
      <StatusChip tone={tone}>{word}</StatusChip>
    </button>
  );
}

function HistoryBatches({
  batches,
  title,
  select,
}: {
  readonly batches: readonly PastRun[];
  readonly title: string;
  readonly select: SelectBatch;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const name = title.endsWith(" history") ? title : `${title} history`;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="flex min-h-8 w-full flex-wrap items-center gap-x-2 rounded-md px-1 text-left hover:bg-hover"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn("size-3.5 shrink-0 text-fg-2", open && "rotate-90")}
        />
        <span className="font-semibold text-foreground">{name}</span>
        <span className="text-fg-2 tabular-nums">{summaryOf(batches)}</span>
      </button>
      {open ? (
        <ul
          id={listId}
          aria-label={`${name} batches`}
          className="ml-6 max-h-48 overflow-y-auto overscroll-contain border-l border-line-strong py-1 pl-2"
        >
          {batches.map((run, index) => (
            <li key={run.id}>
              <BatchButton run={run} index={index} select={select} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function InFlight({
  runs,
  titleOf,
  now,
  select,
}: {
  readonly runs: readonly PastRun[];
  readonly titleOf: (job: string) => string;
  readonly now: number;
  readonly select: SelectBatch;
}): ReactNode {
  const groups = activeGroups(runs);
  if (groups.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="In flight now"
      className="flex flex-col gap-1.5 rounded-control bg-sunken px-3 py-2.5 text-label"
    >
      {groups.map((entry) =>
        "batches" in entry ? (
          <HistoryBatches
            key={`history:${entry.id}`}
            batches={entry.batches}
            title={titleOf(entry.job)}
            select={select}
          />
        ) : (
          <li key={entry.id} className="flex items-baseline gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 translate-y-[-1px] rounded-full",
                isWorking(entry) ? "bg-info" : "border-[1.5px] border-dashed border-fg-3",
              )}
            />
            <span>
              <span className="font-semibold text-foreground">{titleOf(entry.job)}</span>
              {statusLine(entry, now)}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}
