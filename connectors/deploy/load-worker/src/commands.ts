// What Dipper asks of one load, each over that load's own private socket. Dipper's commands own
// who may ask and the shape of the answers.
import { randomUUID } from "node:crypto";
import { asDay, between, spans, today } from "./days.ts";
import {
  active,
  add,
  addOne,
  auditName,
  cancel,
  refreshName,
  reread,
  settle,
  turn,
  turnAudit,
} from "./loads.ts";
import { python } from "./python.ts";
import { getAudit, getSettings, type Run, rows, staged, type StagedRun, together } from "./store.ts";

/** Words for the person who asked. Any other error reaches them as a plain refusal. */
export class Refusal extends Error {}

type Request = Readonly<Record<string, unknown>>;

const iso = (at: Date) => at.toISOString();

/** An audit someone started shows as its schedule's too: nothing else says what it read. */
function scheduleOf({ source, origin, audit }: Run): object {
  if (audit) return { schedule: auditName(source) };
  return origin === "schedule" ? { schedule: refreshName(source) } : {};
}

function shown(run: StagedRun): object {
  return {
    id: run.id,
    job: `${run.source}_load`,
    status: run.state,
    queuedAt: iso(run.enqueued),
    ...(run.started === null ? {} : { startedAt: iso(run.started) }),
    ...(run.finished === null ? {} : { endedAt: iso(run.finished) }),
    ...(run.stages.length === 0
      ? {}
      : { stages: run.stages.map(({ why, ...each }) => (why === null ? each : { ...each, why })) }),
    ...(run.committed ? { cancelable: false } : {}),
    ...(run.actor === null ? {} : { startedBy: run.actor }),
    ...scheduleOf(run),
    ...(run.batch === null ? {} : { backfill: true }),
    ...(run.build_id === null ? {} : { about: `The load and dbt_build ${run.build_id}` }),
    ...(run.state === "failed" ? { reason: run.reason ?? "The load failed. See its log." } : {}),
  };
}

async function status(source: string): Promise<object> {
  const { enabled, due, cron } = await getSettings(source);
  const audit = await getAudit(source);
  const [last] = await staged("where source=$1 order by enqueued desc limit 1", [source]);
  const schedule = async (name: string, at: Date | null, found: { enabled: boolean; cron: string }) => {
    const [ran] = await staged(
      `where source=$1 and audit=$2 and (audit or origin='schedule')
       order by enqueued desc limit 1`,
      [source, name === auditName(source)],
    );
    return {
      name,
      on: found.enabled,
      cron: found.cron,
      next: at === null ? null : iso(at),
      last: ran === undefined ? null : shown(ran),
    };
  };
  const schedules = [await schedule(refreshName(source), due, { enabled, cron })];
  if (audit !== undefined) {
    // It waits while the refresh is off.
    const next = enabled && audit.enabled ? audit.due : null;
    schedules.push(await schedule(auditName(source), next, audit));
  }
  return { last: last === undefined ? null : shown(last), schedules };
}

async function historyLoad(source: string, batch: string): Promise<object | null> {
  const runs = await rows<Run>(
    "select * from load_worker.runs where source=$1 and batch=$2 order by first_day",
    [source, batch],
  );
  const [first] = runs;
  const last = runs.at(-1);
  if (first === undefined || last === undefined) return null;
  const counts = { days: 0, loaded: 0, failed: 0, canceled: 0 };
  for (const run of runs) {
    const n = between(run.first_day ?? "", run.last_day ?? "").length;
    counts.days += n;
    if (run.recorded) counts.loaded += n;
    else if (run.state === "failed" || run.state === "canceled") counts[run.state] += n;
  }
  const ends = runs.flatMap((r) => (r.finished === null ? [] : [r.finished.getTime()]));
  const open = ends.length < runs.length;
  const failed = runs.some((r) => r.state === "failed");
  const ended = failed ? "failed" : counts.canceled > 0 ? "canceled" : "succeeded";
  return {
    id: batch,
    status: open ? "running" : ended,
    from: first.first_day,
    to: last.last_day,
    startedAt: iso(first.enqueued),
    ...counts,
    ...(open ? {} : { endedAt: iso(new Date(Math.max(...ends))) }),
    ...(first.actor === null ? {} : { startedBy: first.actor }),
  };
}

async function history(source: string) {
  const { zone, first, per_run: perRun } = await getSettings(source);
  if (first === null) return undefined;
  const last = today(zone);
  const job = { op: "loaded", source } as const;
  const loaded = new Set(await python<string[]>(job, AbortSignal.timeout(60_000)));
  const days = between(first, last);
  return { first, last, perRun, days, missing: days.filter((d) => !loaded.has(d)) };
}

async function overview(source: string): Promise<object> {
  const past = await history(source);
  if (past === undefined) return { load: `${source}_load`, historyLoads: [] };
  const { first, last, perRun, days, missing } = past;
  const batches = await rows<{ batch: string }>(
    `select batch from load_worker.runs where source=$1 and batch is not null
     group by batch order by max(enqueued) desc limit 5`,
    [source],
  );
  return {
    load: `${source}_load`,
    days: {
      first,
      last,
      perRun,
      loaded: days.length - missing.length,
      missingDays: missing.length,
      missing: spans(missing).slice(0, 20),
    },
    historyLoads: await Promise.all(batches.map(async (b) => historyLoad(source, b.batch))),
  };
}

const actorOf = (request: Request) =>
  typeof request.actor === "string" ? request.actor : undefined;

async function backfill(source: string, request: Request): Promise<object> {
  const past = await history(source);
  if (past === undefined) {
    throw new Refusal("This load reads its tables whole each time, so it has no history to load.");
  }
  const { first, last, perRun, missing } = past;
  const from = asDay(request.from ?? first);
  const to = asDay(request.to ?? last);
  if (from === undefined || to === undefined || from < first || to > last || from > to) {
    throw new Refusal("Those days are outside this load's history.");
  }
  const wanted = between(from, to);
  const gaps = new Set(missing);
  const chosen = request.reload === true ? wanted : wanted.filter((d) => gaps.has(d));
  const parts = spans(chosen, perRun);
  const batch = `history-${source}-${randomUUID().replaceAll("-", "")}`;
  await together(async (client) => {
    await client.query("select 1 from load_worker.loads where source=$1 for update", [source]);
    const open = await client.query(
      "select 1 from load_worker.runs where source=$1 and batch is not null and finished is null",
      [source],
    );
    if (open.rowCount !== 0) throw new Refusal("A history load is already running.");
    for (const [i, days] of parts.entries()) {
      const builds = i === parts.length - 1;
      await add(client, source, {
        origin: "history", actor: actorOf(request), batch, days, builds,
      });
    }
  });
  await settle();
  const answer = { alreadyLoaded: wanted.length - chosen.length, runs: parts.length };
  return parts.length === 0
    ? answer
    : { ...answer, historyLoad: await historyLoad(source, batch) };
}

async function past(source: string, request: Request): Promise<object> {
  const MOST = 500;
  const since = new Date(String(request.since));
  const until = typeof request.until === "string" ? new Date(request.until) : new Date();
  const found = await staged(
    `where source=$1 and coalesce(finished,now())>=$2 and enqueued<$3
     order by enqueued desc limit $4`,
    [source, since, until, MOST + 1],
  );
  return { runs: found.slice(0, MOST).map(shown), truncated: found.length > MOST };
}

async function logs(id: string, asked: unknown): Promise<object> {
  const limit = Math.min(500, Math.max(1, Number(asked) || 1));
  const found = await rows<{ at: Date; level: string; message: string }>(
    "select at,level,message from load_worker.logs where run=$1 order by seq desc limit $2",
    [id, limit + 1],
  );
  const events = found
    .slice(0, limit)
    .reverse()
    .map((e) => ({ at: iso(e.at), level: e.level, kind: "LogMessage", message: e.message }));
  return { events, earlier: found.length > limit };
}

async function oneRun(source: string, request: Request): Promise<object | null> {
  const id = String(request.id);
  const [run] = await staged("where id=$1 and source=$2", [id, source]);
  if (run === undefined) return null;
  if (request.op === "get") return shown(run);
  if (request.op === "logs") return logs(id, request.limit);
  if (await cancel(id)) return { canceled: true };
  return { canceled: false, reason: "The run has ended or its data is already saved." };
}

async function cancelBatch(source: string, batch: string): Promise<object | null> {
  const open = await rows<Run>(
    `select * from load_worker.runs where source=$1 and batch=$2 and finished is null
     order by enqueued desc`,
    [source, batch],
  );
  // The waiting ones first, so none starts while the one going stops.
  for (const run of open) await cancel(run.id);
  return historyLoad(source, batch);
}

/** Which of the load's schedules a request means. Without a name, its refresh. */
async function isAudit(source: string, schedule: unknown): Promise<boolean> {
  if (schedule === undefined || schedule === refreshName(source)) return false;
  if (schedule === auditName(source) && (await getAudit(source)) !== undefined) return true;
  throw new Refusal("This load has no such schedule.");
}

async function turnOne(source: string, schedule: unknown, on: boolean): Promise<void> {
  if (await isAudit(source, schedule)) await turnAudit(source, on);
  else await turn(source, on);
}

async function change(source: string, request: Request): Promise<unknown> {
  if (!active(source)) throw new Refusal("This worker isn't switched on yet.");
  switch (request.op) {
    case "switch":
      if (typeof request.on !== "boolean") throw new Refusal("Say on or off.");
      await turnOne(source, request.schedule, request.on);
      return status(source);
    case "start": {
      const audit = await isAudit(source, request.schedule);
      const actor = actorOf(request);
      const id = await addOne(source, { origin: "manual", actor, audit, builds: true });
      return oneRun(source, { op: "get", id });
    }
    case "backfill":
      return backfill(source, request);
    default:
      throw new Refusal("Unknown request.");
  }
}

export async function dispatch(source: string, request: Request): Promise<unknown> {
  switch (request.op) {
    case "status":
      return status(source);
    case "reread": {
      const refused = (await reread([source])).get(source);
      return { ...(await status(source)), ...(refused === undefined ? {} : { refused }) };
    }
    case "active": {
      const open = await staged(
        `where source=$1 and finished is null
         order by enqueued desc limit 5000`,
        [source],
      );
      return open.map(shown);
    }
    case "history":
      return overview(source);
    case "past":
      return past(source, request);
    case "get":
    case "logs":
    case "cancel":
      return oneRun(source, request);
    case "batch":
      return historyLoad(source, String(request.id));
    case "cancelBatch":
      return cancelBatch(source, String(request.id));
    default:
      return change(source, request);
  }
}
