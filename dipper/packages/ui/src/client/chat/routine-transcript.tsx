// Transcript building blocks for scheduled routines: horizontal date dividers, collapsible quiet
// recurring runs, and top-of-transcript history pagination.
import { ChevronRightIcon, HistoryIcon } from "lucide-react";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Link } from "../navigation/router.tsx";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import {
  displayBlocks,
  INITIAL_VISIBLE_RUNS,
  paginateBlocks,
  RUNS_PAGE_SIZE,
} from "./routine-runs.ts";
import type { TranscriptEntry } from "./rows.ts";

/** Visual horizontal separator marking the start of one scheduled run in chat history. */
export function DateDivider({
  label,
  inbox,
}: {
  readonly label: string;
  readonly inbox?: string | undefined;
}): ReactNode {
  return (
    <div role="separator" className="flex items-center gap-3 py-1">
      <span className="h-px flex-1 bg-border" />
      <span className="min-w-0 text-center text-caption font-medium wrap-anywhere text-fg-3 tabular-nums">
        {inbox !== undefined ? (
          <Link className="text-brand-strong hover:underline" href={`/inbox/${inbox}`}>
            {label}
          </Link>
        ) : (
          label
        )}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function QuietRunRow({
  label,
  inbox,
  children,
}: {
  readonly label: string;
  readonly inbox?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
          className="flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-caption text-fg-3 tabular-nums transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
          />
          <span className="wrap-anywhere">{label}</span>
        </button>
        {inbox !== undefined ? (
          <Link
            href={`/inbox/${inbox}`}
            className="shrink-0 text-caption text-brand-strong hover:underline"
          >
            View message
          </Link>
        ) : null}
        <span className="h-px flex-1 bg-border" />
      </div>
      {open ? <div className="ml-2 flex flex-col gap-3 pb-1">{children}</div> : null}
    </div>
  );
}

function EarlierRunsButton({
  count,
  onShowMore,
}: {
  readonly count: number;
  readonly onShowMore: () => void;
}): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={onShowMore}
      className="mx-auto text-fg-3 hover:text-foreground"
    >
      <HistoryIcon />
      Show earlier runs ({count} more)
    </Button>
  );
}

function useVisibleRuns(conversation: string | undefined): {
  readonly visible: number;
  readonly showMore: () => void;
} {
  const [paging, setPaging] = useState<{
    readonly conversation: string | undefined;
    readonly visible: number;
  }>({ conversation, visible: INITIAL_VISIBLE_RUNS });
  const visible = paging.conversation === conversation ? paging.visible : INITIAL_VISIBLE_RUNS;
  const showMore = (): void => {
    setPaging({ conversation, visible: visible + RUNS_PAGE_SIZE });
  };
  return { visible, showMore };
}

/** Groups quiet recurring runs into collapsible blocks and paginates earlier runs. */
export function RoutineTranscriptBlocks({
  conversation,
  entries,
  renderEntry,
}: {
  readonly conversation: string | undefined;
  readonly entries: readonly TranscriptEntry[];
  readonly renderEntry: (entry: TranscriptEntry, quiet: boolean) => ReactNode;
}): ReactNode {
  const { visible: visibleLimit, showMore } = useVisibleRuns(conversation);
  const { hiddenRuns, visible } = useMemo(
    () => paginateBlocks(displayBlocks(entries), visibleLimit),
    [entries, visibleLimit],
  );
  return (
    <>
      {hiddenRuns > 0 ? <EarlierRunsButton count={hiddenRuns} onShowMore={showMore} /> : null}
      {visible.map((block) =>
        block.kind === "quiet" ? (
          <QuietRunRow
            key={block.divider.key}
            label={block.divider.row.text}
            inbox={block.divider.row.inbox}
          >
            {block.entries.map((entry) => (
              <Fragment key={entry.key}>{renderEntry(entry, true)}</Fragment>
            ))}
          </QuietRunRow>
        ) : (
          <Fragment key={block.entry.key}>{renderEntry(block.entry, false)}</Fragment>
        ),
      )}
    </>
  );
}
