// A source of one load with several schedules in the Loads table, closed to one summary row: its
// name and History button, how many schedules are on, how their last runs went, and when the
// soonest next runs. Opening it shows a row for each schedule, led by the schedule's name
// (concept/interface.md#data-health-page). A failure shows on the closed row, so none starts open.
import type { LoadSchedule, OneLoad } from "@dipper/core/browser";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { When } from "../../components/as-of-time.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";
import type { Clock } from "../../data/clock.ts";
import { HistoryButton } from "./history-button.tsx";
import { LastRun } from "./last-run.tsx";
import { CELL, type Column, type ColumnName } from "./load-columns.ts";
import { OPENS_ROW, TitleWithMark } from "./load-group-row.tsx";
import { sourceSummaryOf } from "./load-groups.ts";
import type { HistoryReads } from "./open-history.ts";
import type { RunActions } from "./run-details.tsx";
import { doesOf } from "./way-cells.tsx";

/** What a load's History button reads, and the dialog it opens. */
export interface HistoryOpener {
  readonly reads: HistoryReads;
  readonly open: (load: OneLoad) => void;
}

export const iconKindOf = (origin: OneLoad["origin"]): "build" | "library" | "pipe" =>
  origin === undefined ? "build" : origin === "library" ? "library" : "pipe";

interface SourceRowProps {
  readonly load: OneLoad;
  readonly open: boolean;
  readonly toggle: () => void;
  readonly clock: Clock;
  readonly columns: readonly Column[];
  readonly history: HistoryOpener;
  readonly getRun: RunActions["getRun"];
}

export function SourceRow(props: SourceRowProps): ReactNode {
  const { load, open, toggle, columns, history } = props;
  const cells = open ? {} : summaryCells(props);
  return (
    <tr className="relative border-t transition-colors first:border-t-0 hover:bg-hover/40">
      <th scope="row" className="py-2.5 pr-6 text-left align-top leading-7 font-normal">
        <div className="flex items-start gap-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className={cn(OPENS_ROW, "min-w-0 flex-1")}
          >
            <SourceIcon kind={iconKindOf(load.origin)} name={load.connector?.name ?? load.name} />
            <span className="min-w-0" title={load.name}>
              <TitleWithMark title={load.title} mark={load.origin === "library"} />
              <span className="sr-only">, {load.schedules.length} schedules</span>
            </span>
          </button>
          {load.byDay === true ? (
            // Above the row's own hit area.
            <span className="relative z-1 px-1.5">
              <HistoryButton
                load={load}
                reads={history.reads}
                onClick={() => {
                  history.open(load);
                }}
              />
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "h-7 w-3.5 shrink-0 text-fg-3 motion-safe:transition-transform",
              open ? "rotate-180" : "",
            )}
          />
        </div>
        {load.about === undefined ? null : (
          <span className="-mt-0.5 block pl-9.5 text-caption leading-[18px] text-fg-3">
            {load.about}
          </span>
        )}
      </th>
      {columns.slice(1).map(({ name }) => (
        <td key={name} className={CELL}>
          {cells[name]}
        </td>
      ))}
    </tr>
  );
}

/** What the closed row says in each column it fills. The others stay empty. */
function summaryCells({
  load,
  clock,
  getRun,
}: SourceRowProps): Partial<Record<ColumnName, ReactNode>> {
  const { on, nextRunAt } = sourceSummaryOf(load);
  return {
    "How often": (
      <span className="text-fg-2">
        {on} of {load.schedules.length} schedules on
      </span>
    ),
    "Last run": <SourceLastRun load={load} clock={clock} getRun={getRun} />,
    "Next run":
      nextRunAt === undefined ? (
        <span className="text-fg-3">–</span>
      ) : (
        <span className="text-foreground">
          <When at={nextRunAt} clock={clock} />
        </span>
      ),
  };
}

const NOTE = "block text-caption leading-snug whitespace-normal text-fg-3";

/**
 * Each schedule whose last run failed, runs, or waits, by name, or else the run that ended last,
 * with any audit that has no success of its own to show for it.
 */
function SourceLastRun({
  load,
  clock,
  getRun,
}: Pick<SourceRowProps, "load" | "clock" | "getRun">): ReactNode {
  const { pressing, latest, auditNote } = sourceSummaryOf(load);
  if (pressing.length > 0) {
    return pressing.map(({ name, title, lastRun }) => (
      <span key={name} className="block">
        {/* Above the row's own hit area, so a failed run still says why. */}
        <span className="relative z-1">
          <LastRun run={lastRun} clock={clock} getRun={getRun} />
        </span>
        <span className={NOTE}>{title}</span>
      </span>
    ));
  }
  return (
    <>
      <LastRun run={latest} clock={clock} getRun={getRun} />
      {auditNote === undefined ? null : <span className={NOTE}>{auditNote}</span>}
    </>
  );
}

/** The first cell of an open source's row: which schedule it is, and what that one does. */
export function ScheduleHeading({ schedule }: { readonly schedule: LoadSchedule }): ReactNode {
  const does = doesOf(schedule);
  return (
    <th scope="row" className="relative py-2 pr-6 pl-9.5 text-left align-top leading-7 font-normal">
      <span aria-hidden className="absolute top-0 bottom-0 left-[13px] w-px bg-line-strong/60" />
      <span className="font-medium text-foreground">{schedule.title}</span>
      {does === "" ? null : (
        <span className="block text-caption leading-snug text-pretty wrap-anywhere text-fg-3">
          {does}
        </span>
      )}
    </th>
  );
}
