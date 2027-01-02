// Asking for runs, stopping them and keeping their records. The run row comes first: `settle`
// gives any row without a workflow its workflow, so a crash between the two loses nothing.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DBOS } from "@dbos-inc/dbos-sdk";
import type { PoolClient } from "pg";
import { following, type Span } from "./days.ts";
import { python } from "./python.ts";
import { revoke, stop, workflow } from "./refresh.ts";
import { changed, getAudit, getRun, getSettings, note, pool, type Run, rows, type State, together } from "./store.ts";

export const SOURCES = (process.env.LOADS ?? "").split(",").filter((s) => /^[a-z][a-z0-9_]*$/.test(s));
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
  readonly audit?: boolean;
  readonly builds: boolean;
}

export async function add(
  client: Pick<PoolClient, "query">,
  source: string,
  { origin, actor, batch, days, audit = false, builds }: Wanted,
): Promise<string> {
  const id = `${source}-${randomUUID().replaceAll("-", "")}`;
  await client.query(
    `insert into load_worker.runs(id,source,origin,actor,batch,first_day,last_day,audit,builds,enqueued)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp())`,
    [
      id,
      source,
      origin,
      actor ?? null,
      batch ?? null,
      days?.from ?? null,
      days?.to ?? null,
      audit,
      builds,
    ],
  );
  return id;
}

export async function addOne(source: string, wanted: Wanted): Promise<string> {
  const id = await add(pool, source, wanted);
  await settle();
  return id;
}

const ENDED: Record<string, State> = { CANCELLED: "canceled", ERROR: "failed" };

/** A refresh goes first, then an audit, then the history still waiting. */
function priorityOf({ origin, audit }: Run): number {
  if (origin === "history") return 50;
  return audit ? 25 : 1;
}

async function settleRun(run: Run): Promise<void> {
  const { id, source, builds, revoked } = run;
  const flow = await DBOS.getWorkflowStatus(id);
  if (flow === null && !revoked) {
    await DBOS.startWorkflow(workflow, {
      workflowID: id,
      queueName: queueOf(source),
      enqueueOptions: { priority: priorityOf(run) },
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
  readonly first: string | null;
  readonly budget: string | null;
  readonly cron: string;
  readonly per_run: number;
  readonly seconds: number;
  readonly audit: { readonly cron: string; readonly seconds: number } | null;
}

/**
 * Takes what client.yaml says now of each load, or says why this worker can't run one and keeps
 * what it had. A start that is already due keeps its place, and the new time follows it.
 */
export async function reread(sources: readonly string[]): Promise<Map<string, string>> {
  const found = await python<Record<string, Described | { readonly refused: string }>>(
    { op: "describe", sources },
    AbortSignal.timeout(120_000),
  );
  const refused = new Map<string, string>();
  for (const [source, now] of Object.entries(found)) {
    if ("refused" in now) refused.set(source, now.refused);
    else await keep(source, now);
  }
  return refused;
}

async function keep(source: string, now: Described): Promise<void> {
  await pool.query(
    `insert into load_worker.loads as l (source,cron,zone,first,per_run,seconds,budget)
     values($1,$2,$3,$4,$5,$6,$8)
     on conflict (source) do update set
       cron=excluded.cron, zone=excluded.zone, first=excluded.first,
       per_run=excluded.per_run, seconds=excluded.seconds, budget=excluded.budget,
       due=case when l.due > now() and (l.cron, l.zone) is distinct from (excluded.cron, excluded.zone)
         then $7 else l.due end`,
    [
      source,
      now.cron,
      now.zone,
      now.first,
      now.per_run,
      now.seconds,
      following(now.cron, now.zone),
      now.budget,
    ],
  );
  await rereadAudit(source, now);
}

async function rereadAudit(source: string, { audit, zone }: Described): Promise<void> {
  if (audit === null) {
    await pool.query("delete from load_worker.audits where source=$1", [source]);
    return;
  }
  await pool.query(
    `insert into load_worker.audits as a (source,cron,seconds,due) values($1,$2,$3,$4)
     on conflict (source) do update set
       cron=excluded.cron, seconds=excluded.seconds,
       due=case when a.due > now() then excluded.due else a.due end`,
    [source, audit.cron, audit.seconds, following(audit.cron, zone)],
  );
}

export async function turn(source: string, on: boolean): Promise<void> {
  const { cron, zone } = await getSettings(source);
  await pool.query(
    "update load_worker.loads set enabled=$2, due=$3 where source=$1 and enabled<>$2",
    [source, on, on ? following(cron, zone) : null],
  );
}

export const refreshName = (source: string): string => `${source}_refresh_schedule`;
/** Dagster's own name for it, which Dipper lists it by. */
export const auditName = (source: string): string => `${source}_weekly_audit_schedule`;

export async function turnAudit(source: string, on: boolean): Promise<void> {
  await pool.query("update load_worker.audits set enabled=$2 where source=$1", [source, on]);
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
  if (due) await reread([source]);
  await tickAudit(source);
}

/** A start that comes while the audit or its refresh is off is let go, not saved for later. */
async function tickAudit(source: string): Promise<void> {
  const audit = await getAudit(source);
  if (audit === undefined || audit.due > new Date()) return;
  const { zone } = await getSettings(source);
  await together(async (client) => {
    const { rows: found } = await client.query<{ on: boolean }>(
      `select a.enabled and l.enabled as on from load_worker.audits a
       join load_worker.loads l using(source) where source=$1 and a.due<=now() for update of a`,
      [source],
    );
    if (found[0] === undefined) return;
    if (found[0].on) await add(client, source, { origin: "schedule", audit: true, builds: true });
    await client.query("update load_worker.audits set due=$2 where source=$1", [
      source,
      following(audit.cron, zone),
    ]);
  });
}
