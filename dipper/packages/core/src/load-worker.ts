// Route an explicitly assigned load through a stack-private Unix socket.
// Dagster remains the catalog and retains all runs predating the handover.
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { DagsterPorts } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import { LoadHistory, HistoryStarted, HistoryLoad } from "./loads/history.ts";
import { LoadRun } from "./loads/run.ts";
import type { Load, LoadRunner, LoadSchedule } from "./loads/runner.ts";
import { ActiveRun, OneRun, RunHistory, RunLog } from "./loads/run-reader.ts";
import { scheduleInWords } from "./schedule/words.ts";

const Assignment = Type.Object({
  load: Type.String({ minLength: 1 }),
  schedule: Type.String({ minLength: 1 }),
  folder: Type.String({ pattern: "^[a-z][a-z0-9-]+$" }),
  runPrefix: Type.String({ minLength: 4 }),
  historyPrefix: Type.String({ minLength: 4 }),
});
const Status = Type.Object({
  on: Type.Boolean(),
  next: Type.Union([Type.String(), Type.Null()]),
  last: Type.Union([LoadRun, Type.Null()]),
  /** The time the worker read from client.yaml, which Dagster may not have read yet. */
  cron: Type.String(),
  /** Why the worker kept its time when asked to read client.yaml again. */
  refused: Type.Optional(Type.String()),
});
const Cancel = Type.Union([
  Type.Object({ canceled: Type.Literal(true) }),
  Type.Object({ canceled: Type.Literal(false), reason: Type.String() }),
]);

function unavailable(): CommandError {
  return new CommandError(
    "upstream",
    "The assigned load worker could not confirm the request. Check run.history before starting another run.",
  );
}

function transport(path: string) {
  return async function ask<T extends TSchema>(
    payload: Record<string, unknown>,
    schema: T,
    signal?: AbortSignal,
  ): Promise<Static<T>> {
    const socket = createConnection({ path, signal });
    try {
      socket.setTimeout(90000, () => socket.destroy(unavailable()));
      socket.write(`${JSON.stringify(payload)}\n`);
      let text = "";
      socket.setEncoding("utf8");
      for await (const chunk of socket) {
        text += String(chunk);
        if (text.length > 4_000_000) {
          throw unavailable();
        }
        if (text.endsWith("\n")) {
          break;
        }
      }
      const reply: unknown = JSON.parse(text);
      if (
        !Value.Check(Type.Object({ value: Type.Unknown() }), reply) ||
        !Value.Check(schema, reply.value)
      ) {
        throw unavailable();
      }
      return reply.value;
    } catch {
      signal?.throwIfAborted();
      throw unavailable();
    } finally {
      socket.destroy();
    }
  };
}

/** The worker takes one plain daily time, so any calendar Dagster shows is out of date. */
function timed(schedule: LoadSchedule, cron: string): LoadSchedule {
  const { calendar } = schedule;
  return {
    ...schedule,
    cron,
    when: scheduleInWords(cron),
    ...(calendar === undefined ? {} : { calendar: { cron, zone: calendar.zone, value: {} } }),
  };
}

function overlay(load: Load, schedule: string, state: Static<typeof Status>): Load {
  const found = load.schedules.find((s) => s.name === schedule);
  if (found === undefined || found.on) {
    throw new CommandError(
      "upstream",
      "The assigned schedule is missing or still enabled in Dagster. Check load ownership.",
    );
  }
  const next = state.next !== null ? { nextRunAt: state.next } : {};
  const schedules = load.schedules.map((s) =>
    s.name === schedule ? { ...timed(s, state.cron), on: state.on, ...next } : s,
  );
  return { ...load, schedules, ...next, ...(state.last ? { lastRun: state.last } : {}) };
}

export function assignedLoads(base: DagsterPorts, dir?: string): DagsterPorts {
  if (dir === undefined) {
    return base;
  }
  let raw: string;
  try {
    raw = readFileSync(join(dir, "load-worker.json"), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return base;
    }
    throw unavailable();
  }
  const route: unknown = JSON.parse(raw);
  if (!Value.Check(Assignment, route)) {
    throw unavailable();
  }
  const ask = transport(join(dir, route.folder, "worker.sock"));
  return {
    ...base,
    loads: workerLoads(base.loads, route, ask),
    runs: workerRuns(base.runs, route, ask),
    histories: workerHistories(base.histories, route, ask),
  };
}

type AskWorker = ReturnType<typeof transport>;
type Route = Static<typeof Assignment>;

/**
 * The worker reads a new time from client.yaml itself. Dagster's code server restarts only when
 * that reading alone doesn't show the change: the caller must see it missing before and there after.
 */
function workerReload(
  loads: LoadRunner,
  { load, schedule }: Route,
  ask: AskWorker,
): LoadRunner["reload"] {
  return async (until) => {
    const catalog = await loads.list(undefined, until.only);
    const assigned = catalog.find((l) => l.name === load);
    if (assigned?.location !== until.location) {
      return loads.reload(until);
    }
    const shown = (now: readonly Load[], state: Static<typeof Status>) =>
      now.map((l) => (l.name === load ? overlay(l, schedule, state) : l));
    const before = await ask({ op: "status" }, Status);
    const after = await ask({ op: "reread" }, Status);
    if (!until.settled(shown(catalog, before)) && until.settled(shown(catalog, after))) {
      return {
        ok: true,
        ...(until.only === load ? { load: overlay(assigned, schedule, after) } : {}),
      };
    }
    const result = await loads.reload({
      ...until,
      settled: (now) => until.settled(shown(now, after)),
    });
    if (!result.ok) {
      return after.refused === undefined ? result : { ok: false, reason: after.refused };
    }
    return result.load?.name === load
      ? { ok: true, load: overlay(result.load, schedule, after) }
      : result;
  };
}

function workerLoads(loads: LoadRunner, route: Route, ask: AskWorker): LoadRunner {
  const { load, schedule } = route;
  const status = async (signal?: AbortSignal) => ask({ op: "status" }, Status, signal);
  return {
    ...loads,
    reload: workerReload(loads, route, ask),
    async list(signal, only, failed) {
      const catalog = await loads.list(signal, only, failed);
      if (!catalog.some((l) => l.name === load)) {
        return catalog;
      }
      const state = await status(signal);
      return catalog.map((l) => (l.name === load ? overlay(l, schedule, state) : l));
    },
    async switchSchedule(change, signal) {
      if (change.load !== load) {
        return loads.switchSchedule(change, signal);
      }
      if (change.schedule !== schedule) {
        throw new CommandError("invalid_input", "Unknown worker schedule.");
      }
      const found = (await loads.list(signal, load)).find((l) => l.name === load);
      if (!found) {
        throw unavailable();
      }
      overlay(found, schedule, await status(signal));
      return overlay(found, schedule, await ask({ op: "switch", on: change.on }, Status, signal));
    },
    async start(input, signal) {
      if (input.load !== load) {
        return loads.start(input, signal);
      }
      if (
        Object.keys(input.settings).length ||
        (input.schedule !== undefined && input.schedule !== schedule)
      ) {
        throw new CommandError(
          "invalid_input",
          "This worker takes no settings and only its assigned schedule.",
        );
      }
      return ask({ op: "start", actor: input.tags["dipper/started-by"] }, LoadRun, signal);
    },
  };
}

function workerRuns(
  runs: DagsterPorts["runs"],
  { runPrefix, load }: Route,
  ask: AskWorker,
): DagsterPorts["runs"] {
  const get: typeof runs.get = async (id, signal) =>
    id.startsWith(runPrefix)
      ? ((await ask({ op: "get", id }, Type.Union([OneRun, Type.Null()]), signal)) ?? undefined)
      : runs.get(id, signal);

  return {
    get,
    peek: async (id, s) => (id.startsWith(runPrefix) ? get(id, s) : runs.peek(id, s)),
    async active(signal) {
      const [legacy, active] = await Promise.all([
        runs.active(signal),
        ask({ op: "active" }, Type.Array(ActiveRun), signal),
      ]);
      return { ...legacy, runs: [...active, ...legacy.runs] };
    },
    async history(window, signal) {
      if (window.job !== undefined && window.job !== load) {
        return runs.history(window, signal);
      }
      const [legacy, recent] = await Promise.all([
        runs.history(window, signal),
        ask({ op: "past", ...window }, RunHistory, signal),
      ]);
      return {
        runs: [...legacy.runs, ...recent.runs].sort(
          (a, b) => Date.parse(b.queuedAt) - Date.parse(a.queuedAt),
        ),
        truncated: legacy.truncated || recent.truncated,
      };
    },
    async logs(id, limit, signal) {
      if (!id.startsWith(runPrefix)) {
        return runs.logs(id, limit, signal);
      }
      return (
        (await ask({ op: "logs", id, limit }, Type.Union([RunLog, Type.Null()]), signal)) ??
        undefined
      );
    },
    cancel: async (id, s) =>
      id.startsWith(runPrefix) ? ask({ op: "cancel", id }, Cancel, s) : runs.cancel(id, s),
  };
}

function workerHistories(
  histories: DagsterPorts["histories"],
  { historyPrefix, load }: Route,
  ask: AskWorker,
): DagsterPorts["histories"] {
  const history = async (signal?: AbortSignal) => ask({ op: "history" }, LoadHistory, signal);

  return {
    read: async (name, s) => {
      if (name !== load) {
        return histories.read(name, s);
      }
      const [current, legacy] = await Promise.all([history(s), histories.read(name, s)]);
      return {
        ...current,
        historyLoads: [...current.historyLoads, ...legacy.historyLoads].slice(0, 5),
      };
    },
    async plan(name, s) {
      if (name !== load) {
        return histories.plan(name, s);
      }
      const current = await history(s);
      const blockedBy = current.historyLoads.find((h) => h.status === "running")?.id;
      return {
        ...(current.days ? { days: current.days } : {}),
        ...(blockedBy !== undefined ? { blockedBy } : {}),
      };
    },
    start: async (input, s) =>
      input.load === load
        ? ask(
            {
              op: "backfill",
              from: input.from,
              to: input.to,
              reload: input.reload,
              actor: input.tags["dipper/started-by"],
            },
            HistoryStarted,
            s,
          )
        : histories.start(input, s),
    get: async (id, s) =>
      id.startsWith(historyPrefix)
        ? ask({ op: "batch", id }, HistoryLoad, s)
        : histories.get(id, s),
    cancel: async (id, s) =>
      id.startsWith(historyPrefix)
        ? ask({ op: "cancelBatch", id }, HistoryLoad, s)
        : histories.cancel(id, s),
  };
}
