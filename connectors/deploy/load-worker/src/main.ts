// The process that runs workflows, apart from Dipper's web server.
import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { Client } from "pg";
import { dispatch, Refusal } from "./commands.ts";
import { active, folderOf, queueOf, reread, settle, SOURCES, tick } from "./loads.ts";
import { dropAbandoned } from "./refresh.ts";
import { DATABASE, rows, setup } from "./store.ts";

// The shape of the workflow, not the build. An ordinary deploy keeps it, so the new process picks
// up runs the old one left. A new step goes behind DBOS.patch. Raise it only with no run open.
const SHAPE = "1";
const LOCK = 1948265441;

/** Two hosts would each recover the other's work, so the second refuses to start. */
async function holdLock(): Promise<void> {
  const client = new Client(DATABASE);
  await client.connect();
  const { rows: found } = await client.query<{ held: boolean }>(
    "select pg_try_advisory_lock($1) held",
    [LOCK],
  );
  if (found[0]?.held !== true) throw new Error("Another load worker is running");
  let lost = false;
  // A dropped connection says so more than once, and an unheard error ends the process.
  client.on("error", () => {
    if (!lost) void regainLock();
    lost = true;
  });
}

/** A moment without the database keeps the work going. A lost lock ends it. */
async function regainLock(): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await holdLock();
      return;
    } catch (error) {
      const taken = error instanceof Error && error.message.startsWith("Another");
      if (taken || Date.now() > deadline) process.exit(1);
      await sleep(500);
    }
  }
}

function serve(source: string, path: string): Server {
  return createServer((socket: Socket) => {
    socket.setTimeout(15_000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    createInterface({ input: socket }).once("line", (line) => {
      socket.setTimeout(0);
      void Promise.resolve()
        .then(async () => dispatch(source, JSON.parse(line) as Record<string, unknown>))
        .then(
          (value) => ({ value }),
          (error: unknown) => {
            if (error instanceof Refusal) return { error: error.message, refused: true };
            report("request", error);
            return { error: "The load worker failed" };
          },
        )
        .then((answer) => socket.end(`${JSON.stringify(answer)}\n`));
    });
  }).listen(path);
}

/** The kind and the place only: a driver's message can quote a row. */
function report(what: string, error: unknown): void {
  const kind = error instanceof Error ? error.name : "unknown";
  const at = error instanceof Error ? error.stack?.split("\n").find((l) => l.includes("/src/")) : "";
  console.error(`${what} failed: ${kind} ${at?.trim() ?? ""}`);
}

await setup();
await holdLock();
const { DAGSTER_POSTGRES_PASSWORD: password = "" } = process.env;
DBOS.setConfig({
  name: "loads",
  systemDatabaseUrl: `postgresql://dagster:${encodeURIComponent(password)}@postgres:5432/dagster`,
  // Beside the Python worker's own tables, which a rollback still needs.
  systemDatabaseSchemaName: "load_worker_dbos",
  applicationVersion: SHAPE,
  executorID: "host",
  logLevel: "error",
});
const refused = await reread(SOURCES);
for (const source of SOURCES) {
  const known = await rows("select 1 from load_worker.loads where source=$1", [source]);
  if (known.length === 0) throw new Error(`${source}: ${refused.get(source) ?? "unknown"}`);
}
await DBOS.launch();
for (const source of SOURCES) {
  await DBOS.registerQueue(queueOf(source), { concurrency: 1, minPollingIntervalMs: 200 });
}
const servers: Server[] = [];
for (const source of SOURCES) {
  const path = `${folderOf(source)}/worker.sock`;
  await mkdir(folderOf(source), { recursive: true });
  await rm(path, { force: true });
  servers.push(serve(source, path));
  await chmod(path, 0o660);
}
console.log("ready");

let stopping = false;
process.once("SIGTERM", () => {
  stopping = true;
  // Python ends with the container. Its run goes on from its last step in the next one.
  for (const server of servers) server.close();
  void DBOS.shutdown({ workflowCompletionTimeoutMS: 1000 }).finally(() => process.exit(0));
});
for (let round = 0; !stopping; round += 1) {
  try {
    for (const source of SOURCES) if (active(source)) await tick(source);
    await settle();
  } catch (error) {
    report("tick", error);
  }
  if (round % 300 === 0) void dropAbandoned().catch((error: unknown) => report("cleanup", error));
  await sleep(1000);
}
