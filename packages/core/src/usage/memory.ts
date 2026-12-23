// Usage events and the usage ledger in memory, for a web server with no database (the picker on
// this machine) and for tests. They last as long as the process.
import { OPEN_COMMAND, type UsageEvent } from "./events.ts";
import {
  bookedAround,
  bookedFor,
  costOf,
  onHostKeys,
  type LedgerRun,
  type LedgerTotals,
  type PersonSpend,
  type UsageLedger,
} from "./ledger.ts";
import { dayOf, firstNamedDay } from "./rollup.ts";
import type { UsageStore } from "./store.ts";

/** An instant in the one form the stores answer with, so instants compare as text. */
function instant(at: string): string {
  return new Date(at).toISOString();
}

/** Orders text by its characters, as Postgres does under the C collation. */
function order(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** Usage events in memory, with no daily totals. `events` is every event it holds, for tests. */
export function memoryUsage(): UsageStore & { readonly events: () => readonly UsageEvent[] } {
  let events: UsageEvent[] = [];
  return {
    events: () => events,
    insert: async (event) => {
      events.push({ ...event, at: instant(event.at) });
      return Promise.resolve();
    },
    opened: async (person, since) => {
      const last = new Map<string, string>();
      for (const { at, app, ...event } of events) {
        const opens = event.command === OPEN_COMMAND && event.ok && event.person === person;
        if (opens && app !== null && at >= instant(since) && at > (last.get(app) ?? "")) {
          last.set(app, at);
        }
      }
      const opened = [...last].map(([id, openedAt]) => ({ id, openedAt }));
      return Promise.resolve(
        opened.toSorted((a, b) => order(b.openedAt, a.openedAt) || order(a.id, b.id)),
      );
    },
    // No totals: nothing reads them where there is no database (rollup.ts).
    rollUp: async (today) => {
      const first = firstNamedDay(today);
      events = events.filter(({ at }) => dayOf(at) >= first);
      return Promise.resolve();
    },
  };
}

/** A run's use, without who, when, or on what. */
function totalsOf(run: LedgerRun): LedgerTotals {
  const { costUsd, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = run;
  return { costUsd, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
}

function addTotals(a: LedgerTotals, b: LedgerTotals): LedgerTotals {
  return {
    costUsd: a.costUsd + b.costUsd,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/** The usage ledger in memory. `runs` is every row it holds, for tests to read. */
export function memoryLedger(): UsageLedger & { readonly runs: () => readonly LedgerRun[] } {
  const runs: LedgerRun[] = [];
  return {
    lasts: false,
    runs: () => runs,
    add: async (run) => {
      runs.push({ ...run, at: instant(run.at) });
      return Promise.resolve();
    },
    // Reading and writing with no await between them, so no other record comes in between.
    book: async (rows) => {
      const { month, person } = bookedFor(rows);
      const earlier = runs.filter((run) => run.month === month);
      const own = earlier.filter((run) => run.person === person);
      const before = {
        all: costOf(earlier),
        host: costOf(onHostKeys(earlier)),
        person: costOf(own),
      };
      const booked = bookedAround(before, rows);
      runs.push(...rows.map((row) => ({ ...row, at: instant(row.at) })));
      return Promise.resolve(booked);
    },
    spend: async (month) => {
      const people = new Map<string, PersonSpend>();
      for (const { person, costUsd } of runs.filter((run) => run.month === month)) {
        const before = people.get(person) ?? { person, costUsd: 0, runs: 0 };
        people.set(person, { person, costUsd: before.costUsd + costUsd, runs: before.runs + 1 });
      }
      return Promise.resolve(
        [...people.values()].toSorted((a, b) => b.costUsd - a.costUsd || order(a.person, b.person)),
      );
    },
    hostSpend: async (month) =>
      Promise.resolve(costOf(onHostKeys(runs.filter((run) => run.month === month)))),
    conversation: async (conversation) => {
      const models: Record<string, LedgerTotals> = {};
      for (const run of runs.filter((each) => each.conversation === conversation)) {
        const before = models[run.model];
        models[run.model] = before === undefined ? totalsOf(run) : addTotals(before, totalsOf(run));
      }
      return Promise.resolve(models);
    },
  };
}
