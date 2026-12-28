// The Loads card's body: one compact strip above the table for Build models, and never any other
// job (build-strip.tsx; placeOfLoad in core decides), then a sources table with a row for each way each source runs
// (way-cells.tsx). A load kept by day carries an inline History button beside its name
// (history-button.tsx). A connector's loads sit in a group that opens from its summary row
// (load-group-row.tsx) onto a subtly recessed band with a left guide rail, and so do the schedules
// of a source that has several (source-row.tsx).
import { placeOfLoad, type OneLoad } from "@dipper/core/browser";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { EASE_CSS, MOVE_MS, isReduced } from "../../motion.ts";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { BuildStrip } from "./build-strip.tsx";
import { HistoryButton } from "./history-button.tsx";
import { columnsOf, type Column } from "./load-columns.ts";
import { GroupRow, TitleWithMark } from "./load-group-row.tsx";
import { closes, entriesOf, titleInGroup, type Entry, type LoadGroup } from "./load-groups.ts";
import { iconKindOf, ScheduleHeading, SourceRow, type HistoryOpener } from "./source-row.tsx";
import type { Clock } from "../../data/clock.ts";
import type { RunActions } from "./run-details.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";
import { rowKey, waysOf, WayCells, type LoadEdits } from "./way-cells.tsx";

/** Which groups and sources are open, and how the person opens or closes one. */
export interface GroupToggles {
  readonly isOpen: (entry: Entry) => boolean;
  readonly toggle: (entry: Entry) => void;
}

interface LoadsTableProps {
  readonly loads: readonly OneLoad[];
  readonly clock: Clock;
  /** Unset for someone who may not change schedules or start loads. */
  readonly edits: LoadEdits | undefined;
  readonly history: HistoryOpener;
  /** Reads one run, for why a failed last run failed. */
  readonly getRun: RunActions["getRun"];
  readonly groups: GroupToggles;
  /**
   * Rows above the sources, such as pipes' drafts, given how many columns follow the source's.
   * When set, the table shows even with no published sources yet.
   */
  readonly drafts?: ((span: number) => ReactNode) | undefined;
}

export function LoadsTable(props: LoadsTableProps): ReactNode {
  const { loads, clock, edits, getRun, drafts } = props;
  // Only Build models sits above the table. A job that is neither it nor a source's load shows
  // nowhere, even if a server that lists it is older than this page.
  const strips = loads.filter((load) => placeOfLoad(load) === "build");
  const tableLoads = loads.filter((load) => placeOfLoad(load) === "source");
  return (
    <div className="flex flex-col gap-5">
      {strips.map((load) => (
        <BuildStrip key={load.name} load={load} clock={clock} edits={edits} getRun={getRun} />
      ))}
      {tableLoads.length > 0 || drafts !== undefined ? (
        <SourcesTable {...props} loads={tableLoads} />
      ) : null}
    </div>
  );
}

// Keep native table rows and column spans. On a toggle, ease the table's height and move
// the rows below the group from their previous positions, without stretching their text.
function useDisclosure() {
  const frame = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);
  const before = useRef<{ height: number; tops: Map<HTMLTableRowElement, number> } | undefined>(
    undefined,
  );
  const remember = () => {
    const box = frame.current;
    if (!box || !("animate" in Element.prototype) || isReduced()) {
      return;
    }
    const tops = new Map(
      Array.from(
        box.querySelectorAll("tr"),
        (row) => [row, row.getBoundingClientRect().top] as const,
      ),
    );
    before.current = { height: box.getBoundingClientRect().height, tops };
    // Measure the visible positions before canceling, then compare with untransformed rows.
    for (const animation of running.current) {
      animation.cancel();
    }
    running.current = [];
  };
  useLayoutEffect(() => {
    const box = frame.current;
    const old = before.current;
    before.current = undefined;
    if (!box || !old || old.height === 0) {
      return;
    }
    const timing = { duration: MOVE_MS, easing: EASE_CSS };
    const height = box.querySelector("table")?.offsetHeight ?? box.scrollHeight;
    running.current.push(
      box.animate(
        [{ height: `${String(old.height)}px` }, { height: `${String(height)}px` }],
        timing,
      ),
    );
    for (const [row, top] of old.tops) {
      const delta = top - row.getBoundingClientRect().top;
      if (row.isConnected && delta !== 0) {
        running.current.push(
          row.animate(
            [{ transform: `translateY(${String(delta)}px)` }, { transform: "none" }],
            timing,
          ),
        );
      }
    }
  });
  return { frame, remember };
}

function TableHead({ columns }: { readonly columns: readonly Column[] }): ReactNode {
  return (
    <thead>
      <tr className="border-b text-caption text-fg-3">
        {columns.map((column) => (
          <th
            key={column.name}
            scope="col"
            className={cn(
              "pb-2 font-medium whitespace-nowrap",
              "hidden" in column ? "" : "pr-4",
              "right" in column ? "text-right" : "",
            )}
          >
            <span className={"hidden" in column ? "sr-only" : undefined}>{column.name}</span>
          </th>
        ))}
      </tr>
    </thead>
  );
}

function SourcesTable(props: LoadsTableProps): ReactNode {
  const { frame, remember } = useDisclosure();
  const { loads, clock, edits, history, getRun, groups, drafts } = props;
  const rows = { clock, edits, history, getRun };
  const columns = columnsOf(edits !== undefined);
  return (
    <div ref={frame} className="overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[1000px] table-fixed border-collapse text-left text-body">
        <colgroup>
          {columns.map(({ name, width }) => (
            <col key={name} style={{ width }} />
          ))}
        </colgroup>
        <TableHead columns={columns} />
        <tbody>
          {drafts?.(columns.length - 1)}
          {entriesOf(loads).flatMap((entry) => {
            if (!("loads" in entry) && !closes(entry)) {
              return <LoadRows key={entry.name} load={entry} {...rows} />;
            }
            const open = groups.isOpen(entry);
            const toggle = () => {
              remember();
              groups.toggle(entry);
            };
            if (!("loads" in entry)) {
              return [
                <SourceRow
                  key={entry.name}
                  load={entry}
                  {...{ open, toggle, clock, columns, history, getRun }}
                />,
                ...(open
                  ? [<ScheduleRows key={`${entry.name} ways`} load={entry} {...rows} />]
                  : []),
              ];
            }
            return [
              <GroupRow key={entry.id} group={entry} {...{ open, toggle, clock, columns }} />,
              ...(open
                ? entry.loads.map((load) => (
                    <LoadRows key={load.name} load={load} inGroup={entry} {...rows} />
                  ))
                : []),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

interface LoadRowsProps {
  readonly load: OneLoad;
  /** The open group the load is in, if it is in one. */
  readonly inGroup?: LoadGroup | undefined;
  readonly clock: Clock;
  readonly edits: LoadEdits | undefined;
  readonly history: HistoryOpener;
  readonly getRun: RunActions["getRun"];
}

const NESTED_ROW =
  "animate-row-in border-t border-line-faint bg-background/55 transition-colors hover:bg-hover/60 motion-reduce:animate-none";

/** An open source's rows, one for each of its schedules by name. */
function ScheduleRows({ load, clock, edits, getRun }: LoadRowsProps): ReactNode {
  return waysOf(load).map((way) =>
    way.schedule === undefined ? null : (
      <tr key={way.schedule.name} className={NESTED_ROW}>
        <ScheduleHeading schedule={way.schedule} />
        <WayCells {...{ load, way, clock, edits, getRun }} showSchedule={false} nested />
      </tr>
    ),
  );
}

/** A row for each way a load runs, its name spanning them. */
function LoadRows({ load, inGroup, clock, edits, history, getRun }: LoadRowsProps): ReactNode {
  const ways = waysOf(load);
  const nested = inGroup !== undefined;
  const showSchedule = ways.length > 1;
  return ways.map((way, at) => (
    <tr
      key={rowKey(load.name, way.schedule?.name)}
      className={cn(
        "transition-colors",
        nested
          ? "animate-row-in bg-background/55 hover:bg-hover/60 motion-reduce:animate-none"
          : "first:border-t-0 hover:bg-hover/40",
        at === 0
          ? nested
            ? "border-t border-line-faint"
            : "border-t"
          : "border-t border-line-faint/70",
      )}
    >
      {at === 0 ? (
        <LoadCell load={load} rows={ways.length} history={history} inGroup={inGroup} />
      ) : null}
      <WayCells {...{ load, way, showSchedule, nested, clock, edits, getRun }} />
    </tr>
  ));
}

interface LoadCellProps {
  readonly load: OneLoad;
  readonly rows: number;
  readonly history: HistoryOpener;
  readonly inGroup: LoadGroup | undefined;
}

function LoadHeading({
  load,
  nested,
  inGroup,
  history,
}: {
  readonly load: OneLoad;
  readonly nested: boolean;
  readonly inGroup: LoadGroup | undefined;
  readonly history: HistoryOpener;
}): ReactNode {
  const title = inGroup === undefined ? load.title : titleInGroup(load, inGroup);
  return (
    <div className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="font-medium text-foreground" title={load.name}>
          <TitleWithMark title={title} mark={!nested && load.origin === "library"} />
        </span>
        {load.byDay === true ? (
          <HistoryButton
            load={load}
            reads={history.reads}
            onClick={() => {
              history.open(load);
            }}
          />
        ) : null}
      </span>
      {load.about === undefined ? null : (
        <span className="-mt-0.5 block text-caption leading-[18px] text-fg-3">{load.about}</span>
      )}
    </div>
  );
}

function LoadCell({ load, rows, history, inGroup }: LoadCellProps): ReactNode {
  const nested = inGroup !== undefined;
  return (
    <th
      scope="rowgroup"
      rowSpan={rows}
      className={cn(
        "relative text-left align-top leading-7 font-normal",
        nested ? "py-2 pr-6 pl-9.5" : "py-2.5 pr-6",
      )}
    >
      {nested ? (
        <span aria-hidden className="absolute top-0 bottom-0 left-[13px] w-px bg-line-strong/60" />
      ) : null}
      <div className={cn("flex items-start", nested ? "" : "gap-2.5")}>
        {nested ? null : (
          <SourceIcon kind={iconKindOf(load.origin)} name={load.connector?.name ?? load.name} />
        )}
        <LoadHeading load={load} nested={nested} inGroup={inGroup} history={history} />
      </div>
    </th>
  );
}
