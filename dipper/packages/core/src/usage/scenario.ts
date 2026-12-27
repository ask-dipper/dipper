// One run of everything the usage store does, for tests: the unit test checks what the store in
// memory answers, and the stack test checks that Postgres answers the same.
import type { RecentApp, UsageEvent } from "./events.ts";
import type { DailyTotal } from "./events.ts";
import type { UsageStore } from "./store.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

function event(at: string, rest: Partial<UsageEvent> = {}): UsageEvent {
  return {
    at,
    command: "app.get",
    person: SAM,
    surface: "web",
    app: "weekly-sales",
    ms: 12,
    ok: true,
    ...rest,
  };
}

/** Events from 91 days before the first night's rollup, on 2026-11-18, up to that day. */
const EVENTS: readonly UsageEvent[] = [
  event("2026-08-19T08:00:00.000Z"),
  event("2026-08-20T08:00:00.000Z", { app: "margins" }),
  event("2026-11-16T09:00:00.000Z"),
  event("2026-11-16T10:00:00.000Z", { person: MAYA }),
  event("2026-11-16T11:00:00.000Z", { person: MAYA, app: "margins", surface: "mcp" }),
  event("2026-11-17T09:30:00.000Z"),
  // A failed open names no app (usage-record.ts), and doesn't count as opened.
  event("2026-11-17T10:00:00.000Z", { app: null, ok: false }),
  event("2026-11-17T11:00:00.000Z", { command: "query.run", app: null, surface: "cli", ms: 340 }),
  event("2026-11-17T12:00:00.000Z", { command: "query.run", app: null, ok: false }),
  // Run for a dataset of an app, which isn't opening it.
  event("2026-11-17T13:00:00.000Z", { command: "export.dataset", app: "margins" }),
  event("2026-11-18T07:00:00.000Z", { person: MAYA }),
  event("2026-11-18T07:30:00.000Z", { command: "hub.get", app: "operations" }),
];

/** Events written after the first night's rollup, up to the catch-up run's day, 2026-11-20. */
const LATER: readonly UsageEvent[] = [
  // A call that started before midnight and was written after the rollup totaled its day.
  event("2026-11-17T23:59:30.000Z", {
    command: "query.run",
    app: null,
    surface: "cli",
    person: MAYA,
  }),
  event("2026-11-18T15:00:00.000Z"),
  event("2026-11-19T09:00:00.000Z", { person: MAYA, app: "margins", surface: "mcp" }),
  // The catch-up run's own day, which isn't finished.
  event("2026-11-20T01:00:00.000Z"),
];

const ALL_DAYS = ["2026-08-01", "2026-12-01"] as const;

/** Reads the daily totals from one UTC day up to, but not including, another. */
type ReadTotals = (from: string, to: string) => Promise<DailyTotal[]>;

/** What the scenario reads of the daily totals: nothing of a store that keeps none. */
interface TotalAnswers {
  readonly firstNight: DailyTotal[] | undefined;
  readonly rerun: DailyTotal[] | undefined;
  readonly caughtUp: DailyTotal[] | undefined;
  readonly totalsOfOneDay: DailyTotal[] | undefined;
}

/** What the usage store answers in the scenario. */
interface ScenarioAnswers extends TotalAnswers {
  readonly openedBefore: RecentApp[];
  readonly openedAfter: RecentApp[];
  readonly openedAtEnd: RecentApp[];
  readonly openedLately: RecentApp[];
  readonly openedByMaya: RecentApp[];
  readonly hubs: RecentApp[];
}

const total = (
  day: string,
  [command, surface, app]: readonly [string, string, string],
  [calls, failures, people]: readonly [number, number, number],
): DailyTotal => ({ day, command, surface, app, calls, failures, people, requests: null });

const NOV_16 = [
  total("2026-11-16", ["app.get", "mcp", "margins"], [1, 0, 1]),
  total("2026-11-16", ["app.get", "web", "weekly-sales"], [2, 0, 2]),
];

const FIRST_NIGHT = [
  total("2026-08-19", ["app.get", "web", "weekly-sales"], [1, 0, 1]),
  total("2026-08-20", ["app.get", "web", "margins"], [1, 0, 1]),
  ...NOV_16,
  // The failed open, with no app.
  total("2026-11-17", ["app.get", "web", ""], [1, 1, 1]),
  total("2026-11-17", ["app.get", "web", "weekly-sales"], [1, 0, 1]),
  total("2026-11-17", ["export.dataset", "web", "margins"], [1, 0, 1]),
  total("2026-11-17", ["query.run", "cli", ""], [1, 0, 1]),
  total("2026-11-17", ["query.run", "web", ""], [1, 1, 1]),
];

/**
 * The daily totals the scenario leaves in a store that keeps them, which is Postgres: memory
 * keeps none, so the stack test holds Postgres to these.
 */
export const SCENARIO_TOTALS = {
  firstNight: FIRST_NIGHT,
  // Rolling up again for the same day changes nothing.
  rerun: FIRST_NIGHT,
  // The skipped night is caught up, the late call counts on its day, and the day being rolled up
  // on isn't totaled. The totals of days whose events are gone stay.
  caughtUp: [
    ...FIRST_NIGHT.filter(({ day, command }) => !(day === "2026-11-17" && command === "query.run")),
    total("2026-11-17", ["query.run", "cli", ""], [2, 0, 2]),
    total("2026-11-17", ["query.run", "web", ""], [1, 1, 1]),
    total("2026-11-18", ["app.get", "web", "weekly-sales"], [2, 0, 2]),
    total("2026-11-18", ["hub.get", "web", "operations"], [1, 0, 1]),
    total("2026-11-19", ["app.get", "mcp", "margins"], [1, 0, 1]),
  ],
  totalsOfOneDay: NOV_16,
} satisfies TotalAnswers;

/**
 * Records the events and rolls up twice for one night, as a rerun would. Then records later
 * events, among them a late one for a day already totaled, skips a night, and rolls up again, as a
 * server that was down would. It reads the daily totals through `totals`, and leaves them out for
 * a store that keeps none.
 */
export async function playScenario(
  usage: UsageStore,
  totals?: ReadTotals,
): Promise<ScenarioAnswers> {
  await usage.insert(EVENTS);
  const openedBefore = await usage.opened(SAM, "2026-08-20T00:00:00.000Z");
  await usage.rollUp("2026-11-18");
  const firstNight = await totals?.(...ALL_DAYS);
  await usage.rollUp("2026-11-18");
  const rerun = await totals?.(...ALL_DAYS);
  const openedAfter = await usage.opened(SAM, "2026-08-20T00:00:00.000Z");

  await usage.insert(LATER);
  await usage.rollUp("2026-11-20");

  return {
    openedBefore,
    firstNight,
    rerun,
    openedAfter,
    caughtUp: await totals?.(...ALL_DAYS),
    openedAtEnd: await usage.opened(SAM, "2026-08-01T00:00:00.000Z"),
    openedLately: await usage.opened(SAM, "2026-11-17T00:00:00.000Z"),
    hubs: await usage.opened(SAM, "2026-08-01T00:00:00.000Z", "hub.get"),
    openedByMaya: await usage.opened(MAYA, "2026-08-01T00:00:00.000Z"),
    totalsOfOneDay: await totals?.("2026-11-16", "2026-11-17"),
  };
}
