// A connector's group in the Loads table, closed to one summary row: the connector's icon and name,
// how many of its loads have a schedule on, how their last runs went, and when the soonest next
// runs. Its button opens the group to each load's own rows (concept/interface.md#data-health-page).
// Also the mark a load from Pipelines' standard library carries.
import { isAudit } from "@dipper/core/browser";
import { BadgeCheckIcon, ChevronDownIcon, CircleCheckIcon, CircleXIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { CELL, type Column, type ColumnName } from "./load-columns.ts";
import { summaryOf, titleInGroup, type LoadGroup } from "./load-groups.ts";
import type { Clock } from "../../data/clock.ts";
import { When } from "../../components/as-of-time.tsx";
import { SourceIcon } from "../../components/source-icon.tsx";

const LIBRARY = "From Dipper’s library: tested, and updated with each toolkit version.";

/** The check mark after the name of a group, or a load alone, from Pipelines' standard library. */
function LibraryMark(): ReactNode {
  return (
    <span role="img" aria-label={LIBRARY} title={LIBRARY} className="inline-flex align-[-2px]">
      <BadgeCheckIcon aria-hidden className="size-3.5 text-info" />
    </span>
  );
}

/**
 * Renders a title whose words wrap naturally while keeping the library verification mark glued to
 * the final word so the check mark never wraps onto its own line.
 */
export function TitleWithMark({
  title,
  mark,
}: {
  readonly title: string;
  readonly mark: boolean;
}): ReactNode {
  if (!mark) {
    return title;
  }
  const cut = title.lastIndexOf(" ");
  const head = cut < 0 ? "" : title.slice(0, cut + 1);
  const tail = cut < 0 ? title : title.slice(cut + 1);
  return (
    <>
      {head}
      <span className="whitespace-nowrap">
        {tail} <LibraryMark />
      </span>
    </>
  );
}

interface GroupRowProps {
  readonly group: LoadGroup;
  readonly open: boolean;
  readonly toggle: () => void;
  readonly clock: Clock;
  /** The table's columns, each of which the row fills, the load's with the connector's name. */
  readonly columns: readonly Column[];
}

export function GroupRow({ group, open, toggle, clock, columns }: GroupRowProps): ReactNode {
  const { connector, title, loads } = group;
  const cells = open ? {} : summaryCells(group, clock);
  return (
    <tr className="border-t transition-colors first:border-t-0 hover:bg-hover/40">
      <th scope="row" className="py-2.5 pr-6 text-left align-top leading-7 font-normal">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className={cn(
            "-ml-1.5 inline-flex max-w-full items-start gap-2.5 rounded-md px-1.5 py-0.5 text-left align-top font-medium text-foreground transition-colors duration-150",
            "hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
          )}
        >
          <SourceIcon kind="library" name={connector.name} />
          <span className="min-w-0">
            <TitleWithMark title={title} mark />
            <span className="ml-2 inline-flex items-center gap-0.5 text-[12.5px] font-normal whitespace-nowrap text-fg-3">
              {loads.length} loads
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 motion-safe:transition-transform motion-safe:duration-150",
                  open ? "rotate-180" : "",
                )}
              />
            </span>
          </span>
        </button>
      </th>
      {columns.slice(1).map(({ name }) => (
        <td key={name} className={CELL}>
          {cells[name]}
        </td>
      ))}
    </tr>
  );
}

/** What the closed group says in each column it fills. The others stay empty. */
function summaryCells(group: LoadGroup, clock: Clock): Partial<Record<ColumnName, ReactNode>> {
  const summary = summaryOf(group);
  return {
    "How often": (
      <span className="text-fg-2">
        {summary.on} of {group.loads.length} on
      </span>
    ),
    "Last run": <GroupLastRun group={group} clock={clock} />,
    "Next run":
      summary.nextRunAt === undefined ? (
        <span className="text-fg-3">–</span>
      ) : (
        <span className="text-foreground">
          <When at={summary.nextRunAt} clock={clock} />
        </span>
      ),
  };
}

/** The loads in a state, by name where one is, or how many where more are: "Orders failed". */
function inWords(
  group: LoadGroup,
  loads: readonly LoadGroup["loads"][number][],
  word: string,
): string | undefined {
  const [only, second] = loads;
  if (only === undefined) {
    return undefined;
  }
  if (second !== undefined) {
    return `${String(loads.length)} ${word}`;
  }
  const title = titleInGroup(only, group);
  const failed = only.schedules.filter((s) => s.lastRun?.status === "failed");
  if (word === "failed" && failed.some(isAudit)) {
    return `${title} · ${failed.map((s) => s.title).join(", ")} failed`;
  }
  return `${title} ${word}`;
}

/** Names the loads whose last run failed, runs, or waits, or else when the latest run ended. */
function GroupLastRun({ group, clock }: { group: LoadGroup; clock: Clock }): ReactNode {
  const { failed, running, queued, latest, auditNote } = summaryOf(group);
  const lines = [
    { words: inWords(group, failed, "failed"), tone: "text-bad" },
    { words: inWords(group, running, "running"), tone: "text-info" },
    { words: inWords(group, queued, "queued"), tone: "text-info" },
  ].filter(({ words }) => words !== undefined);
  if (lines.length > 0) {
    return (
      <span className="inline-flex items-start gap-1.5 text-[12.5px] font-medium">
        {failed.length > 0 ? (
          <CircleXIcon aria-hidden className="mt-[7px] size-3.5 shrink-0 text-bad" />
        ) : null}
        <span>
          {lines.map(({ words, tone }, at) => (
            <span key={words} className={cn("block", tone, at === 0 ? "" : "leading-5")}>
              {words}
            </span>
          ))}
        </span>
      </span>
    );
  }
  if (auditNote !== undefined) {
    return <span className="text-fg-3">{auditNote}</span>;
  }
  const at = latest?.endedAt ?? latest?.startedAt;
  if (latest === undefined || at === undefined) {
    return <span className="text-fg-3">Not run yet</span>;
  }
  if (latest.status !== "succeeded") {
    return <span className="text-[12.5px] font-medium text-neutral">Canceled</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-foreground">
      <CircleCheckIcon aria-label="Succeeded" className="size-3.5 shrink-0 text-good" />
      <When at={at} clock={clock} />
    </span>
  );
}
