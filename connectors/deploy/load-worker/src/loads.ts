// Asking for runs, stopping them and keeping their records. The run row comes first: `settle`
// gives any row without a workflow its workflow, so a crash between the two loses nothing.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DBOS } from "@dbos-inc/dbos-sdk";
import type { PoolClient } from "pg";
import { following, type Span } from "./days.ts";
import { Failed, python } from "./python.ts";
import { revoke, stop, workflow } from "./refresh.ts";
import { changed, getRun, getSettings, note, pool, type Run, rows, type State, together } from "./store.ts";

export const SOURCES = (process.env.LOADS ?? "").split(",").filter((s) => /^[a-z_]+$/.test(s));
const CONTROL = process.env.LOAD_CONTROL ?? "/control";
/** Each load's own folder: its socket, and the file that switches it on. */
export const folderOf = (source: string): string => `${CONTROL}/${source}`;
export const active = (source: string): boolean => existsSync(`${folderOf(source)}/active`);
export const queueOf = (source: string): string => `loads-${source}`;

interface Wanted {
  readonly origin: Run["origin"];
  readonly actor?: string | undefined;
  readonly batch?: string;
  readonly days?: Span;
  readonly builds: boolean;
}

export async function add(
  client: Pick<PoolClient, "query">,
  source: string,
  { origin, actor, batch, days, builds }: Wanted,
): Promise<string> {
  const id = `${source}-${randomUUID().replaceAll("-", "")}`;
  await client.query(
    `insert into load_worker.runs(id,source,origin,actor,batch,first_day,last_day,builds,enqueued)
     values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())`,
    [id, source, origin, actor ?? null, batch ?? null, days?.from ?? null, days?.to ?? null, builds],
  );
  return id;
}

export async function addOne(source: string, wanted: Wanted): Promise<string> {
  const id = await add(pool, source, wanted);
  await settle();
  return id;
}

const ENDED: Record<string, State> = { CANCELLED: "canceled", ERROR: "failed" };

async function settleRun({ id, source, builds, origin, revoked }: Run): Promise<void> {
  const flow = await DBOS.getWorkflowStatus(id);
  if (flow === null && !revoked) {
    await DBOS.startWorkflow(workflow, {
      workflowID: id,
      queueName: queueOf(source),
      // A refresh goes before the history still waiting.
      enqueueOptions: { priority: origin === "history" ? 50 : 1 },
    })(id, source, builds);
    return;
  }
  const open = ["ENQUEUED", "PENDING", "DELAYED"].includes(flow?.status ?? "");
  if (open && revoked) await DBOS.cancelWorkflow(id);
  if (open && !revoked) return;
  const state =
    flow?.status === "SUCCESS" ? (flow.output as State) : (ENDED[flow?.status ?? ""] ?? "failed");
  const ended = revoked ? "canceled" : state;
  if (
    await changed(
      "update load_worker.runs set finished=now(), state=$2 where id=$1 and finished is null",
      [id, ended],
    )
  ) {
    note(id, ended);
  }
}

let settling: Promise<void> = Promise.resolve();

/** Brings every unfinished run's row in line with its workflow. */
export async function settle(): Promise<void> {
  const mine = settling.then(async () => {
    const open = await rows<Run>(
      "select * from load_worker.runs where finished is null order by enqueued",
    );
    for (const run of open) await settleRun(run);
  });
  settling = mine.catch(() => undefined);
  return mine;
}

export async function cancel(id: string): Promise<boolean> {
  const run = await getRun(id);
  if (run === undefined || run.finished !== null || run.committed) return false;
  if (!(await revoke(id, run.source))) return false;
  stop(id);
  await settle();
  return true;
}

interface Described {
  readonly zone: string;
  readonly first: string;
  readonly cron: string;
  readonly per_run: number;
  readonly seconds: number;
}

/**
 * Takes what client.yaml says now, or says why this worker can't run it and keeps what it had.
 * A start that is already due keeps its place, and the new time follows it.
 */
export async function reread(source: string): Promise<string | undefined> {
  let now: Described;
  try {
    now = await python<Described>({ op: "describe", source }, AbortSignal.timeout(60_000));
  } catch (error) {
    if (error instanceof Failed && error.words !== undefined) return error.words;
    throw error;
  }
  await pool.query(
    `insert into load_worker.loads as l (source,cron,zone,first,per_run,seconds)
     values($1,$2,$3,$4,$5,$6)
     on conflict (source) do update set
       cron=excluded.cron, zone=excluded.zone, first=excluded.first,
       per_run=excluded.per_run, seconds=excluded.seconds,
       due=case when l.due > now() and (l.cron, l.zone) is distinct from (excluded.cron, excluded.zone)
         then $7 else l.due end`,
    [source, now.cron, now.zone, now.first, now.per_run, now.seconds, following(now.cron, now.zone)],
  );
  return undefined;
}

export async function turn(source: string, on: boolean): Promise<void> {
  const { cron, zone } = await getSettings(source);
  await pool.query(
    "update load_worker.loads set enabled=$2, due=$3 where source=$1 and enabled<>$2",
    [source, on, on ? following(cron, zone) : null],
  );
}

/** One run for however many starts were missed: the load record says which days still need it. */
export async function tick(source: string): Promise<void> {
  const due = await together(async (client) => {
    const { rowCount } = await client.query(
      "select 1 from load_worker.loads where source=$1 and enabled and due<=now() for update",
      [source],
    );
    if (rowCount === 0) return false;
    const { cron, zone } = await getSettings(source);
    await add(client, source, { origin: "schedule", builds: true });
    await client.query("update load_worker.loads set due=$2 where source=$1", [
      source,
      following(cron, zone),
    ]);
    return true;
  });
  // For a file edited outside Dipper, which asks for this itself.
  if (due) await reread(source);
}

