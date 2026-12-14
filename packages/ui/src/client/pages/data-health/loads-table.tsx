// The Loads card's body: one compact strip above the table for Build models, and never any other
// job (build-strip.tsx; placeOfLoad in core decides), then a sources table with a row for each way each source runs
// (way-cells.tsx). A load kept by day carries an inline History button beside its name
// (history-button.tsx). A connector's loads sit in a group that opens from its summary row
// (load-group-row.tsx) onto a subtly recessed band with a left guide rail.
import { placeOfLoad, type LoadList } from "@dipper/core/browser";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { EASE_CSS, MOVE_MS, isReduced } from "../../motion.ts";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { BuildStrip } from "./build-strip.tsx";
import { HistoryButton } from "./history-button.tsx";
import { columnsOf } from "./load-columns.ts";
import type { HistoryReads } from "./open-history.ts";
import { GroupRow, TitleWithMark } from "./load-group-row.tsx";
import { entriesOf, titleInGroup, type LoadGroup } from "./load-groups.ts";
import type { Clock } from "../../data/clock.ts";
import type { RunActions } from "./run-details.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";
import { rowKey, waysOf, WayCells, type LoadEdits } from "./way-cells.tsx";

type OneLoad = LoadList["loads"][number];

/** Which groups are open, and how the person opens or closes one. */
export interface GroupToggles {
  readonly isOpen: (group: LoadGroup) => boolean;
  readonly toggle: (group: LoadGroup) => void;
}

/** What a load's History button reads, and the dialog it opens. */
interface HistoryOpener {
  readonly reads: HistoryReads;
  readonly open: (load: OneLoad) => void;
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
  /** Rows above the sources, such as pipes' drafts, given how many columns follow the source's. */
  readonly drafts?: ((span: number) => ReactNode) | undefined;
  /** Whether any pipe drafts are present, so the table renders even with no published sources yet. */
  readonly hasDrafts?: boolean | undefined;
}

export function LoadsTable(props: LoadsTableProps): ReactNode {
  const { loads, clock, edits, getRun, hasDrafts = false } = props;
  // Only Build models sits above the table. A job that is neither it nor a source's load shows
  // nowhere, even if a server that lists it is older than this page.
  const strips = loads.filter((load) => placeOfLoad(load) === "build");
  const tableLoads = loads.filter((load) => placeOfLoad(load) === "source");
  return (
    <div className="flex flex-col gap-5">
      {strips.map((load) => (
        <BuildStrip key={load.name} load={load} clock={clock} edits={edits} getRun={getRun} />
      ))}
      {tableLoads.length > 0 || hasDrafts ? <SourcesTable {...props} loads={tableLoads} /> : null}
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

function SourcesTable(props: LoadsTableProps): ReactNode {
  const { frame, remember } = useDisclosure();
  const { loads, clock, edits, history, getRun, groups, drafts } = props;
  const rows = { clock, edits, history, getRun };
  const columns = columnsOf(edits !== undefined);
  return (
    <div ref={frame} className="overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[920px] table-fixed border-collapse text-left text-[13.5px]">
        <colgroup>
          {columns.map(({ name, width }) => (
            <col key={name} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b text-[12px] text-fg-3">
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
        <tbody>
          {drafts?.(columns.length - 1)}
          {entriesOf(loads).flatMap((entry) => {
            if (entry.kind === "load") {
              return <LoadRows key={entry.load.name} load={entry.load} {...rows} />;
            }
            const { group } = entry;
            const open = groups.isOpen(group);
            const toggle = () => {
              remember();
              groups.toggle(group);
            };
            return [
              <GroupRow key={group.id} {...{ group, open, toggle, clock, columns }} />,
              ...(open
                ? group.loads.map((load) => (
                    <LoadRows key={load.name} load={load} inGroup={group} {...rows} />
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

/** A row for each way a load runs, its name spanning them. */
function LoadRows({ load, inGroup, clock, edits, history, getRun }: LoadRowsProps): ReactNode {
  const ways = waysOf(load);
  const nested = inGroup !== undefined;
  const showSchedule = ways.length > 1;
  return ways.map((way, at) => (
    <tr
      key={rowKey(load.name, way.schedule?.name)}
      className={cn(
        "transition-colors duration-150",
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

const iconKindOf = (origin: OneLoad["origin"]): "build" | "library" | "pipe" =>
  origin === undefined ? "build" : origin === "library" ? "library" : "pipe";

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
    <div className="min-w-0">
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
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
        <span className="-mt-0.5 block text-[12.5px] leading-[18px] text-fg-3">{load.about}</span>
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
        nested ? "py-2 pr-6 pl-[38px]" : "py-2.5 pr-6",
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
