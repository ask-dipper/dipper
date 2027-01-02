// Route explicitly assigned loads to their own worker, each over a stack-private Unix socket.
// Dagster remains the catalog and retains all runs predating the handover.
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { DagsterPorts } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import { nextRunOf } from "./dagster/schedules.ts";
import { LoadHistory, HistoryStarted, HistoryLoad } from "./loads/history.ts";
import { LoadRun } from "./loads/run.ts";
import type { Load, LoadRunner, LoadSchedule } from "./loads/runner.ts";
import { ActiveRun, OneRun, RunHistory, RunLog } from "./loads/run-reader.ts";
import { scheduleInWords } from "./schedule/words.ts";

/** load-worker.json: the sources whose loads the worker owns. */
const Assignments = Type.Object({
  loads: Type.Array(Type.String({ pattern: "^[a-z][a-z0-9_]*$" }), { uniqueItems: true }),
});
const Status = Type.Object({
  last: Type.Union([LoadRun, Type.Null()]),
  /** The refresh, and the weekly audit of a load that has one. */
  schedules: Type.Array(
    Type.Object({
      name: Type.String(),
      on: Type.Boolean(),
      next: Type.Union([Type.String(), Type.Null()]),
      last: Type.Union([LoadRun, Type.Null()]),
      /** The time the worker read from client.yaml, which Dagster may not have read yet. */
      cron: Type.String(),
    }),
  ),
  /** Why the worker kept its time when asked to read client.yaml again. */
  refused: Type.Optional(Type.String()),
});
const Cancel = Type.Union([
  Type.Object({ canceled: Type.Literal(true) }),
  Type.Object({ canceled: Type.Literal(false), reason: Type.String() }),
]);

/** The worker's own reason not to do what was asked. Nothing started. */
const Refused = Type.Object({ error: Type.String(), refused: Type.Literal(true) });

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
      if (Value.Check(Refused, reply)) {
        throw new CommandError("conflict", reply.error);
      }
      if (
        !Value.Check(Type.Object({ value: Type.Unknown() }), reply) ||
        !Value.Check(schema, reply.value)
      ) {
        throw unavailable();
      }
      return reply.value;
    } catch (error) {
      signal?.throwIfAborted();
      throw error instanceof CommandError ? error : unavailable();
    } finally {
      socket.destroy();
    }
  };
}

type Status = Static<typeof Status>;

/** The worker takes plain times, so any calendar Dagster shows is out of date. */
function timed(schedule: LoadSchedule, cron: string): LoadSchedule {
  const { calendar } = schedule;
  return {
    ...schedule,
    cron,
    when: scheduleInWords(cron),
    ...(calendar === undefined ? {} : { calendar: { cron, zone: calendar.zone, value: {} } }),
  };
}

function overlay(load: Load, state: Status): Load {
  // Dagster's own audit waits while its refresh is off, so only the refresh could start a second writer.
  const listed = new Set(load.schedules.map(({ name }) => name));
  const owned = state.schedules.every(({ name }) => listed.has(name));
  if (!owned || load.schedules.some(({ role, on }) => on && role?.endsWith("_audit") !== true)) {
    throw new CommandError(
      "upstream",
      "An assigned schedule is missing or still enabled in Dagster. Check load ownership.",
    );
  }
  const schedules = load.schedules.map((shown) => {
    const now = state.schedules.find(({ name }) => name === shown.name);
    if (now === undefined) {
      return shown;
    }
    const { nextRunAt: _, ...schedule } = timed(shown, now.cron);
    return {
      ...schedule,
      on: now.on,
      ...(now.next === null ? {} : { nextRunAt: now.next }),
      ...(now.last === null ? {} : { lastRun: now.last }),
    };
  });
  const { nextRunAt: _, ...rest } = load;
  const next = nextRunOf(schedules);
  return {
    ...rest,
    schedules,
    ...(next === undefined ? {} : { nextRunAt: next }),
    ...(state.last ? { lastRun: state.last } : {}),
  };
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
  const assigned: unknown = JSON.parse(raw);
  if (!Value.Check(Assignments, assigned)) {
    throw unavailable();
  }
  // Each load wraps the ports before it, and passes on whatever isn't its own.
  return assigned.loads.reduce((ports, source) => {
    const ask = transport(join(dir, "load-worker", source, "worker.sock"));
    const route = {
      load: `${source}_load`,
      runPrefix: `${source}-`,
      historyPrefix: `history-${source}-`,
    };
    return {
      ...ports,
      loads: workerLoads(ports.loads, route, ask),
      runs: workerRuns(ports.runs, route, ask),
      histories: workerHistories(ports.histories, route, ask),
    };
  }, base);
}

type AskWorker = ReturnType<typeof transport>;
interface Route {
  readonly load: string;
  readonly runPrefix: string;
  readonly historyPrefix: string;
}

/**
 * The worker reads a new time from client.yaml itself. Dagster's code server restarts only when
 * that reading alone doesn't show the change: the caller must see it missing before and there after.
 */
function workerReload(loads: LoadRunner, { load }: Route, ask: AskWorker): LoadRunner["reload"] {
  return async (until) => {
    const catalog = await loads.list(undefined, until.only);
    const assigned = catalog.find((l) => l.name === load);
    if (assigned?.location !== until.location) {
      return loads.reload(until);
    }
    const shown = (now: readonly Load[], state: Status) =>
      now.map((l) => (l.name === load ? overlay(l, state) : l));
    const before = await ask({ op: "status" }, Status);
    const after = await ask({ op: "reread" }, Status);
    if (!until.settled(shown(catalog, before)) && until.settled(shown(catalog, after))) {
      return {
        ok: true,
        ...(until.only === load ? { load: overlay(assigned, after) } : {}),
      };
    }
    const result = await loads.reload({
      ...until,
      settled: (now) => until.settled(shown(now, after)),
    });
    if (!result.ok) {
      return after.refused === undefined ? result : { ok: false, reason: after.refused };
    }
    return result.load?.name === load ? { ok: true, load: overlay(result.load, after) } : result;
  };
}

function workerLoads(loads: LoadRunner, route: Route, ask: AskWorker): LoadRunner {
  const { load } = route;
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
      return catalog.map((l) => (l.name === load ? overlay(l, state) : l));
    },
    async switchSchedule(change, signal) {
      if (change.load !== load) {
        return loads.switchSchedule(change, signal);
      }
      const found = (await loads.list(signal, load)).find((l) => l.name === load);
      if (!found) {
        throw unavailable();
      }
      const state = await status(signal);
      overlay(found, state);
      const { schedule, on } = change;
      if (!state.schedules.some(({ name }) => name === schedule)) {
        throw new CommandError("invalid_input", "Unknown worker schedule.");
      }
      return overlay(found, await ask({ op: "switch", schedule, on }, Status, signal));
    },
    async start(input, signal) {
      if (input.load !== load) {
        return loads.start(input, signal);
      }
      const { schedule } = input;
      const known = async () => (await status(signal)).schedules.some((s) => s.name === schedule);
      if (Object.keys(input.settings).length || (schedule !== undefined && !(await known()))) {
        throw new CommandError(
          "invalid_input",
          "This worker takes no settings and only its load's own schedules.",
        );
      }
      const actor = input.tags["dipper/started-by"];
      return ask({ op: "start", schedule, actor }, LoadRun, signal);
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
