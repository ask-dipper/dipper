// Active long-running runs on Home: a bar popover when work is open, plus an optional Home widget.
import type { WorkRunSummary } from "@dipper/core/browser";
import { ListChecksIcon, MessageSquareIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { sinceText } from "../../data/when.ts";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { BAR } from "./attention.tsx";
import { useDesk } from "./desk.ts";

/** Only show the caller's own structured long-running work, not unnamed system runs. */
function isTrackedWork(run: WorkRunSummary): boolean {
  return run.title !== undefined || run.stepsTotal !== undefined || run.summary !== undefined;
}

/** Message sent to a new chat so the agent loads the run and continues where it left off. */
function continuePrompt(run: WorkRunSummary): string {
  const label = run.title ?? run.task;
  return `Continue "${label}" (${run.id}). Load its current state and notes with run.get, then pick up where we left off.`;
}

function progressLabel(run: WorkRunSummary): string {
  if (run.stuck) {
    return "Needs attention";
  }
  if (run.stepsTotal !== undefined && run.stepsTotal > 0) {
    return `${String(run.stepsDone ?? 0)} of ${String(run.stepsTotal)} steps`;
  }
  if (run.state === "running") {
    return "Running";
  }
  return run.state === "ready" ? "Starting" : "Waiting";
}

function WorkRow({
  run,
  onContinue,
}: {
  readonly run: WorkRunSummary;
  readonly onContinue?: (() => void) | undefined;
}): ReactNode {
  const { calendar, chat, now } = useDesk();
  const label = run.title ?? run.task;
  const status = progressLabel(run);
  return (
    <li className="flex flex-col gap-1.5 rounded-chip px-2 py-2 before:pointer-events-none">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span title={label} className="block truncate text-label font-semibold text-foreground">
            {label}
          </span>
          <span className="flex items-center gap-1.5 text-caption text-fg-2">
            <span className={cn(run.stuck && "font-medium text-warning")}>{status}</span>
            {calendar.state === "loaded" ? (
              <>
                <span aria-hidden="true">·</span>
                <time dateTime={run.updatedAt} className="tabular-nums text-fg-3">
                  {sinceText(run.updatedAt, now, calendar.value.timezone)}
                </time>
              </>
            ) : null}
          </span>
        </div>
        {chat ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 shrink-0 px-2 text-caption"
            aria-label={`Continue ${label} in chat`}
            onClick={() => {
              onContinue?.();
              chat.ask({ text: continuePrompt(run) });
            }}
          >
            <MessageSquareIcon aria-hidden="true" className="size-3.5" />
            Continue in chat
          </Button>
        ) : null}
      </div>
      {run.summary !== undefined && run.summary !== "" ? (
        <p className="line-clamp-2 text-caption text-fg-2">{run.summary}</p>
      ) : null}
    </li>
  );
}

function WorkRows({
  items,
  onContinue,
  className,
}: {
  readonly items: readonly WorkRunSummary[];
  readonly onContinue?: (() => void) | undefined;
  readonly className?: string;
}): ReactNode {
  return (
    <ul className={cn("divide-y divide-line-faint", className)}>
      {items.map((run) => (
        <WorkRow key={run.id} run={run} onContinue={onContinue} />
      ))}
    </ul>
  );
}

export function InProgressBar(): ReactNode {
  const [open, set] = useState(false);
  const { work, narrow } = useDesk();
  if (work.state !== "loaded") {
    return null;
  }
  const items = work.value.work.filter(isTrackedWork);
  if (items.length === 0) {
    return null;
  }
  const label = `${items.length.toLocaleString("en-US")} in progress`;
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger className={BAR} aria-label={label} title={label}>
        <ListChecksIcon aria-hidden="true" />
        {narrow ? null : label}
      </PopoverTrigger>
      <PopoverContent
        aria-label="In progress"
        side="top"
        align="end"
        sideOffset={12}
        className="w-80 p-1.5"
      >
        <div className="max-h-80 overflow-y-auto">
          <WorkRows
            items={items}
            onContinue={() => {
              set(false);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function InProgressWidget(): ReactNode {
  const { work } = useDesk();
  return (
    <>
      <h2 className="shrink-0 text-label font-semibold text-foreground">In progress</h2>
      <Loaded load={work} tile={{ skeleton: <LoadingLine />, compact: true }}>
        {({ work: rows }) => {
          const items = rows.filter(isTrackedWork);
          if (items.length === 0) {
            return (
              <p className="my-auto text-label text-fg-2">
                Multi-step tasks you start in chat show up here.
              </p>
            );
          }
          return (
            <WorkRows
              items={items}
              className="-mx-2 -mb-3.5 min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-3.5"
            />
          );
        }}
      </Loaded>
    </>
  );
}
