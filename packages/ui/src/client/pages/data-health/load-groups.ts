// How the Loads table orders and groups the loads (concept/interface.md#data-health-page): jobs that
// load no source first, such as the dbt build, then the sources' loads by name, with a connector's
// loads in one group where it has two or more. A group's summary row says how its loads stand.
import type { LoadList } from "@dipper/core/browser";

type OneLoad = LoadList["loads"][number];
type Run = NonNullable<OneLoad["lastRun"]>;
export type Connector = NonNullable<OneLoad["connector"]>;

/** A group of one connector's (or one named connection's) loads, those with a schedule on first. */
export interface LoadGroup {
  readonly id: string;
  readonly connector: Connector;
  readonly connection?: Connector;
  readonly title: string;
  readonly loads: readonly OneLoad[];
}

/** One load's rows, or a connector's group. */
export type Entry =
  | { readonly kind: "load"; readonly load: OneLoad }
  | { readonly kind: "group"; readonly group: LoadGroup };

/** Whether any of the load's schedules starts it. */
function scheduled({ schedules }: OneLoad): boolean {
  const refresh = schedules.find((schedule) => schedule.role === "refresh");
  return schedules.some(
    (schedule) =>
      schedule.on && !(refresh?.on === false && schedule.role?.endsWith("_audit") === true),
  );
}

const titleOf = (entry: Entry): string =>
  entry.kind === "load" ? entry.load.title : entry.group.title;

/** One load's rows, or a group for the loads of a connector/connection that has more than one. */
function entryOf(loads: readonly OneLoad[]): Entry | undefined {
  const [first, second] = loads;
  const connector = first?.connector;
  if (first === undefined || second === undefined || connector === undefined) {
    return first === undefined ? undefined : { kind: "load", load: first };
  }
  const { connection } = first;
  const id = connection === undefined ? connector.name : `${connector.name}.${connection.name}`;
  const title =
    connection === undefined ? connector.title : `${connector.title} — ${connection.title}`;
  const on = loads.filter(scheduled);
  const off = loads.filter((load) => !scheduled(load));
  return {
    kind: "group",
    group: {
      id,
      connector,
      ...(connection === undefined ? {} : { connection }),
      title,
      loads: [...on, ...off],
    },
  };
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

/** The table's loads in order, a connector's or connection's loads grouped. */
export function entriesOf(loads: readonly OneLoad[]): Entry[] {
  const own = loads.filter(({ origin }) => origin === undefined);
  const bySource = Map.groupBy(
    loads.filter(({ origin }) => origin !== undefined),
    groupKeyOf,
  );
  const sources = [...bySource.values()]
    .map(entryOf)
    .filter((entry) => entry !== undefined)
    .toSorted((a, b) => titleOf(a).localeCompare(titleOf(b)));
  return [...own.map((load): Entry => ({ kind: "load", load })), ...sources];
}

/** A load's name inside its group, without the connector's (and connection's) name: "Orders". */
export function titleInGroup(
  load: OneLoad,
  group: Pick<LoadGroup, "connector" | "connection">,
): string {
  const prefix =
    group.connection === undefined
      ? `${group.connector.title} `
      : `${group.connector.title} ${group.connection.title} `;
  if (!load.title.toLowerCase().startsWith(prefix.toLowerCase())) {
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
  /** An audit with no current success to report, even after a good refresh. */
  readonly auditNote: string | undefined;
  /** The run that ended last, where none failed, runs, or waits. */
  readonly latest: Run | undefined;
  /** When the soonest of its schedules that are on next starts a load. */
  readonly nextRunAt: string | undefined;
}

const endOf = (run: Run): string => run.endedAt ?? run.startedAt ?? "";

/** Never use the job or a different schedule as evidence of an audit. */
function auditNote(group: LoadGroup): string | undefined {
  for (const load of group.loads) {
    for (const schedule of load.schedules) {
      if (schedule.role !== "daily_audit" && schedule.role !== "weekly_audit") {
        continue;
      }
      if (
        !schedule.on ||
        schedule.lastRun === undefined ||
        schedule.lastRun.status === "canceled"
      ) {
        const state = !schedule.on
          ? "off"
          : schedule.lastRun === undefined
            ? "not run yet"
            : "canceled";
        return `${titleInGroup(load, group)} · ${schedule.title} ${state}`;
      }
    }
  }
  return undefined;
}

export function summaryOf(group: LoadGroup): GroupSummary {
  const { loads } = group;
  const note = auditNote(group);
  const runs = loads.flatMap(lastRuns).filter((run) => run !== undefined);
  const [latest] = runs.toSorted((a, b) => endOf(b).localeCompare(endOf(a)));
  const [nextRunAt] = loads
    .flatMap(({ schedules }) => schedules)
    .flatMap(({ on, nextRunAt: at }) => (on && at !== undefined ? [at] : []))
    .toSorted((a, b) => Date.parse(a) - Date.parse(b));
  return {
    on: loads.filter(scheduled).length,
    failed: loadsWith(loads, "failed"),
    running: loadsWith(loads, "running"),
    queued: loadsWith(loads, "queued"),
    auditNote: note,
    latest: note === undefined ? latest : undefined,
    nextRunAt,
  };
}

/** A group starts open when one of its loads last failed, so the failure shows. */
export const startsOpen = (group: LoadGroup): boolean => summaryOf(group).failed.length > 0;
