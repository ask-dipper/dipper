// A worker thread that answers reads for the web server (read-pool.ts), so they don't hold up the
// chat, sign-in, and other requests on the main thread. It builds each caller's context as the
// main thread does, reading access.yaml again every time, and runs the command as any surface
// does. It keeps nothing about anyone between jobs, never opens DuckDB, and never prints.
import { parentPort, workerData } from "node:worker_threads";
import {
  configureCubeGate,
  contextFor,
  cubeShare,
  failure,
  CommandError,
  markReadWorker,
  NeedsMain,
  newSharedReads,
  postgresStores,
  simClock,
  runCommand,
  type Envelope,
  type OpenStores,
  type UsageEvent,
} from "@dipper/core";
import { Value } from "typebox/value";
import { mainOnly, mainOnlyContext, mainOnlyMirror } from "./main-only.ts";
import { ReaderStart, ToReader, type FromReader, type ReadJob } from "./read-protocol.ts";
import { errorFields, errorName } from "./telemetry/log.ts";

/** Few, since the workers share the database's connections with the main thread. */
const CONNECTIONS = 2;

type LoggedEvent = Extract<FromReader, { type: "log" }>["event"];

if (parentPort === null) {
  throw new Error("read-worker.ts runs only as a worker of the web server.");
}
const port = parentPort;
markReadWorker();
const start = Value.Parse(ReaderStart, workerData);
configureCubeGate(
  cubeShare({
    warehouse: start.config.cube.warehouse,
    workers: start.workers,
    thread: "worker",
  }),
);

function send(message: FromReader, moved: ArrayBuffer[] = []): void {
  port.postMessage(message, moved);
}

function report(event: LoggedEvent, error: unknown, requestId?: string): void {
  send({
    type: "log",
    event,
    error: errorName(error),
    ...(requestId === undefined ? {} : { requestId }),
  });
}

/** Runs the job's command as the person. Someone access.yaml no longer lists is refused. */
async function answer(
  { name, input, email, surface, requestId }: ReadJob,
  { stores, usage, signal }: { stores: OpenStores; usage: UsageEvent[]; signal: AbortSignal },
): Promise<Envelope> {
  const services = {
    ...mainOnly(),
    report: (error: unknown) => {
      report("draft_unreadable", error, requestId);
    },
    stores: {
      ...stores,
      homeMirror: start.homeMirror ? mainOnlyMirror() : undefined,
      usage: {
        opened: stores.usage.opened,
        totals: stores.usage.totals,
        record: (event: UsageEvent) => {
          usage.push(event);
        },
      },
    },
  };
  let context;
  try {
    context = await contextFor(start.config, email, surface, services);
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return failure("forbidden", error.message);
    }
    throw error;
  }
  return runCommand(name, input, { ...context, ...mainOnlyContext(start.config), signal });
}

const running = new Map<number, AbortController>();

async function run(id: number, job: ReadJob, stores: OpenStores): Promise<void> {
  const stop = new AbortController();
  running.set(id, stop);
  const usage: UsageEvent[] = [];
  try {
    const envelope = await answer(job, { stores, usage, signal: stop.signal });
    // Its own memory, not Buffer's shared pool, so moving it takes nothing else along.
    const body = new TextEncoder().encode(JSON.stringify(envelope));
    send({ type: "answered", id, ok: envelope.ok, body, usage }, [body.buffer]);
  } catch (error) {
    if (error instanceof NeedsMain) {
      // The main thread records the call, so the event of this attempt goes nowhere.
      send({ type: "needs-main", id });
    } else {
      send({ type: "crashed", id, error: errorFields(error), usage });
    }
  } finally {
    running.delete(id);
    // What a failed command left under way, such as its other queries to Cube, has nobody to read it.
    stop.abort();
  }
}

async function close(stores: OpenStores): Promise<void> {
  for (const stop of running.values()) {
    stop.abort();
  }
  await stores.close();
  port.close();
}

const now = simClock(start.config);
const stores = await postgresStores(
  start.databaseUrl,
  (error) => {
    report("usage_store_failed", error);
  },
  { connections: CONNECTIONS, ...(now === undefined ? {} : { now }) },
);

port.on("message", (raw: unknown) => {
  const message = Value.Parse(ToReader, raw);
  switch (message.type) {
    case "run":
      void run(message.id, message.job, stores);
      break;
    case "abort":
      running.get(message.id)?.abort();
      break;
    case "repo-changed":
      newSharedReads();
      break;
    case "ping":
      send({ type: "pong" });
      break;
    case "close":
      void close(stores);
      break;
  }
});
send({ type: "ready" });
