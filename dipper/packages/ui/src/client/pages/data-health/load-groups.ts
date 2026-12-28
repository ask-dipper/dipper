// How the Loads table orders and groups the loads (concept/interface.md#data-health-page): jobs that
// load no source first, such as the dbt build, then the sources' loads by name, with a connector's
// loads in one group where it has two or more. A group's summary row says how its loads stand, and
// that of a source with several schedules how those do.
import { isAudit, isScheduled, type LoadSchedule, type OneLoad } from "@dipper/core/browser";

type Run = NonNullable<OneLoad["lastRun"]>;
type Connector = NonNullable<OneLoad["connector"]>;

/** A group of one connector's (or one named connection's) loads, those with a schedule on first. */
export interface LoadGroup {
  readonly id: string;
  readonly connector: Connector;
  readonly connection?: Connector | undefined;
  readonly title: string;
  readonly loads: readonly OneLoad[];
}

/** One load's rows, or a connector's group. */
export type Entry = OneLoad | LoadGroup;

/** One load's rows, or a group for the loads of a connector/connection that has more than one. */
function entryOf(id: string, loads: readonly OneLoad[]): readonly Entry[] {
  const { connector, connection } = loads[0] ?? {};
  if (connector === undefined || loads.length < 2) {
    return loads;
  }
  const title =
    connection === undefined ? connector.title : `${connector.title} — ${connection.title}`;
  const on = loads.filter(isScheduled);
  const off = loads.filter((load) => !isScheduled(load));
  return [{ id, connector, connection, title, loads: [...on, ...off] }];
}

/** The group key for a source load: per connection when set, else per connector, else alone. */
function groupKeyOf(load: OneLoad): string {
  if (load.connector === undefined) {
    return `load ${load.name}`;
  }
  return load.connection === undefined
    ? `group ${load.connector.name}`
    : `group ${load.connector.name}.${load.connection.name}`;
}

/** Adds the connection's own name to groups that would read the same, such as one added later. */
const toldApart = (entries: readonly Entry[]): Entry[] =>
  entries.map((entry) =>
    "loads" in entry &&
    entry.connection !== undefined &&
    entries.some((other) => other !== entry && "loads" in other && other.title === entry.title)
      ? { ...entry, title: `${entry.title} (${entry.connection.name})` }
      : entry,
  );

/** The table's loads in order, a connector's or connection's loads grouped. */
export function entriesOf(loads: readonly OneLoad[]): Entry[] {
  const own = loads.filter(({ origin }) => origin === undefined);
  const bySource = Map.groupBy(
    loads.filter(({ origin }) => origin !== undefined),
    groupKeyOf,
  );
  const sources = toldApart([...bySource].flatMap(([id, each]) => entryOf(id, each))).toSorted(
    (a, b) => a.title.localeCompare(b.title),
  );
  return [...own, ...sources];
}

/** A load's name inside its group, without the connector's (and connection's) name: "Orders". */
export function titleInGroup(
  load: OneLoad,
  group: Pick<LoadGroup, "connector" | "connection">,
): string {
  const { connector, connection } = group;
  const names = connection === undefined ? [connector.title] : [connector.title, connection.title];
  // A load whose connection someone has named has its parts set apart: "VeraCore · East Warehouse".
  const prefix = [" · ", " "]
    .map((between) => `${names.join(between)}${between}`)
    .find((each) => load.title.toLowerCase().startsWith(each.toLowerCase()));
  if (prefix === undefined) {
    return load.title;
  }
  const rest = load.title.slice(prefix.length);
  return `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
}

/** The last run of each way a load runs: each schedule's, or the load's own where it has none. */
const lastRuns = (load: OneLoad): (Run | undefined)[] =>
  load.schedules.length === 0 ? [load.lastRun] : load.schedules.map(({ lastRun }) => lastRun);

/** The loads whose last run of some way is in this state. */
const loadsWith = (loads: readonly OneLoad[], status: Run["status"]): OneLoad[] =>
  loads.filter((load) => lastRuns(load).some((run) => run?.status === status));

/** How a group's loads stand, for its summary row. */
export interface GroupSummary {
  /** How many of its loads have a schedule on. */
  readonly on: number;
  readonly failed: readonly OneLoad[];
  readonly running: readonly OneLoad[];
  readonly queued: readonly OneLoad[];
  /** An audit with no current success to report, even after a good refresh. Unset where nothing ran. */
  readonly audit: AuditNote | undefined;
  /** The run that ended last, where none failed, runs, or waits. */
  readonly latest: Run | undefined;
  /** When the soonest of its schedules that are on next starts a load. */
  readonly nextRunAt: string | undefined;
}

const endOf = (run: Run): string => run.endedAt ?? run.startedAt ?? "";

/** The load an audit belongs to, and how the audit stands: "Orders", "Weekly audit off". */
interface AuditNote {
  readonly load: string;
  readonly state: string;
}

/** Never use the job or a different schedule as evidence of an audit. */
function auditState(load: OneLoad): string | undefined {
  for (const schedule of load.schedules) {
    if (!isAudit(schedule)) {
      continue;
    }
    const state = !schedule.on
      ? "off"
      : schedule.lastRun === undefined
        ? "not run yet"
        : schedule.lastRun.status === "canceled"
          ? "canceled"
          : undefined;
    if (state !== undefined) {
      return `${schedule.title} ${state}`;
    }
  }
  return undefined;
}

function auditNote(group: LoadGroup): AuditNote | undefined {
  for (const load of group.loads) {
    const state = auditState(load);
    if (state !== undefined) {
      return { load: titleInGroup(load, group), state };
    }
  }
  return undefined;
}

/** The run that ended last. */
const latestOf = (runs: readonly Run[]): Run | undefined =>
  runs.toSorted((a, b) => endOf(b).localeCompare(endOf(a)))[0];

/** When the soonest of the schedules that are on next starts a load. */
const nextOf = (schedules: readonly LoadSchedule[]): string | undefined =>
  schedules
    .flatMap(({ on, nextRunAt }) => (on && nextRunAt !== undefined ? [nextRunAt] : []))
    .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0];

export function summaryOf(group: LoadGroup): GroupSummary {
  const { loads } = group;
  const runs = loads.flatMap(lastRuns).filter((run) => run !== undefined);
  const audit = runs.length === 0 ? undefined : auditNote(group);
  return {
    on: loads.filter(isScheduled).length,
    failed: loadsWith(loads, "failed"),
    running: loadsWith(loads, "running"),
    queued: loadsWith(loads, "queued"),
    audit,
    latest: audit === undefined ? latestOf(runs) : undefined,
    nextRunAt: nextOf(loads.flatMap(({ schedules }) => schedules)),
  };
}

/** How a source's schedules stand, for the summary row of a load with several. */
interface SourceSummary {
  /** How many of its schedules are on. */
  readonly on: number;
  /** The schedules whose last run failed, runs, or waits, in that order. */
  readonly pressing: readonly LoadSchedule[];
  readonly latest: Run | undefined;
  /** An audit with no success of its own, once anything has run: "Weekly audit off". */
  readonly auditNote: string | undefined;
  readonly nextRunAt: string | undefined;
}

export function sourceSummaryOf(load: OneLoad): SourceSummary {
  const { schedules } = load;
  const runs = lastRuns(load).filter((run) => run !== undefined);
  return {
    on: schedules.filter(({ on }) => on).length,
    pressing: (["failed", "running", "queued"] as const).flatMap((status) =>
      schedules.filter(({ lastRun }) => lastRun?.status === status),
    ),
    latest: latestOf(runs),
    auditNote: runs.length === 0 ? undefined : auditState(load),
    nextRunAt: nextOf(schedules),
  };
}

/** Whether a load outside any group closes to a summary row: it has a row for each schedule. */
export const closes = (load: OneLoad): boolean => load.schedules.length > 1;

/** What tells an entry apart from the others while the page is open. */
export const entryId = (entry: Entry): string =>
  "loads" in entry ? entry.id : `load ${entry.name}`;

/**
 * A group starts open when one of its loads last failed, so the failure shows. A source's own
 * summary row shows its failure with the reason, so it starts closed.
 */
export const startsOpen = (entry: Entry): boolean =>
  "loads" in entry && summaryOf(entry).failed.length > 0;
