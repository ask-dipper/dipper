// One run's order of work. DBOS saves each step, so a new process goes on where the last stopped.
import { randomInt } from "node:crypto";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { build, checkIdle } from "./build.ts";
import { type Ask, Failed, python } from "./python.ts";
import { inTurn } from "./turns.ts";
import { changed, getAudit, getRun, getSettings, mark, note, rows, type State } from "./store.ts";

/** Roster publishes a private copy whole. Every other source writes its tables as it goes. */
const STAGED = new Set(["roster"]);
const MINUTE = 60_000;
const RETRY_SECONDS = Number(process.env.RETRY_SECONDS ?? 30);
const BUILDS = process.env.LOAD_BUILDS !== "off";

/** Every run this process is working on, so a cancel stops its step at once. */
const stops = new Map<string, AbortController>();
/** The last job of each source. The next waits for it to be gone, even after a cancel. */
const last = new Map<string, Promise<unknown>>();

export function stop(run: string): void {
  stops.get(run)?.abort();
}

async function alone<T>(source: string, work: () => Promise<T>): Promise<T> {
  const before = last.get(source) ?? Promise.resolve();
  const mine = before.then(work, work);
  last.set(
    source,
    mine.catch(() => undefined),
  );
  return mine;
}

const PHASES = {
  claim: "Planning",
  read: "Reading",
  publish: "Publishing",
  cleanup: "Cleaning up",
  build: "The build",
} as const;
type Phase = keyof typeof PHASES;

async function step<T>(run: string, phase: Phase, work: (s: AbortSignal) => Promise<T>) {
  const attempts = phase === "build" ? 1 : 3;
  let attempt = 0;
  return DBOS.runStep(
    async () => {
      attempt += 1;
      const mine = stops.get(run) ?? new AbortController();
      stops.set(run, mine);
      try {
        return await work(mine.signal);
      } catch (error) {
        if (mine.signal.aborted) {
          note(run, `${PHASES[phase]} stopped by the cancel`);
          throw new Error("stopped");
        }
        const kind = error instanceof Error ? error.message : "unknown";
        const words = error instanceof Failed ? error.words : undefined;
        note(run, `${PHASES[phase]} failed (${words ?? kind})`, "ERROR");
        if (attempt === attempts || (error instanceof Failed && error.final)) {
          const reason = words ?? `${PHASES[phase]} failed. See the run's log.`;
          await changed("update load_worker.runs set reason=$2 where id=$1", [run, reason]);
        }
        throw error;
      }
    },
    {
      name: phase,
      retriesAllowed: attempts > 1,
      maxAttempts: attempts,
      intervalSeconds: RETRY_SECONDS,
      shouldRetry: (error) =>
        !stops.get(run)?.signal.aborted && !(error instanceof Failed && error.final),
    },
  );
}

interface Part {
  readonly start: string;
  readonly end: string;
  readonly tables?: readonly string[];
}
interface Staged {
  readonly stage?: string;
  readonly staged: { readonly counts?: object; readonly facts?: Record<string, unknown> };
}
interface Published {
  readonly state: "published" | "revoked";
  readonly incomplete?: string | null;
  readonly complete_until?: string | null;
}

async function ask<T>(job: Ask & { readonly source: string }, run: string, signal: AbortSignal, ms: number): Promise<T> {
  return alone(job.source, async () => {
    const late = AbortSignal.timeout(ms);
    try {
      return await python<T>(job, AbortSignal.any([signal, late]), (line) => note(run, line));
    } catch (error) {
      if (late.aborted && !signal.aborted) {
        throw new Failed({
          error: "TimedOut",
          message: `Stopped after its limit of ${String(Math.round(ms / MINUTE))} minutes.`,
          final: true,
        });
      }
      throw error;
    }
  });
}

/** The warehouse's receipts and the load record know a run by this, without its source. */
export const tokenOf = (run: string): string => run.slice(run.lastIndexOf("-") + 1);

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const freshStage = (source: string): string =>
  `${source}batch${Array.from({ length: 20 }, () => LETTERS[randomInt(26)]).join("")}`;

async function dropStage(source: string, name: string, run: string, signal: AbortSignal) {
  await ask({ op: "cleanup", source, stage: name }, run, signal, 3 * MINUTE);
  await changed("delete from load_worker.stages where name=$1", [name]);
}

/** Private copies of runs that have ended: a cancel or a failure left them. */
export async function dropAbandoned(): Promise<void> {
  const found = await rows<{ name: string; source: string; run: string }>(
    `select name, s.source, run from load_worker.stages s join load_worker.runs r on r.id=s.run
     where finished < now() - interval '30 minutes' limit 5`,
  );
  for (const { name, source, run } of found) {
    await dropStage(source, name, run, new AbortController().signal).catch(() => undefined);
  }
}

const counts = ({ counts: staged, facts }: Staged["staged"]): string =>
  Object.entries(
    staged ?? Object.fromEntries(Object.entries(facts ?? {}).filter(([k]) => k.endsWith("_rows"))),
  )
    .map(([name, n]) => `${name.replace(/_rows$/, "")}: ${String(n)}`)
    .join(", ");

async function claim(run: string, source: string, signal: AbortSignal): Promise<Part[] | null> {
  const row = await getRun(run);
  if (row === undefined || row.revoked || row.finished !== null) return null;
  if (BUILDS) await checkIdle(source);
  await changed(
    "update load_worker.runs set started=coalesce(started,now()), state='running' where id=$1",
    [run],
  );
  const { origin, audit, first_day: first, last_day: end } = row;
  const days = first === null ? {} : { first, last: end };
  const found = await ask<{ parts: Part[] } | null>(
    { op: "claim", source, token: tokenOf(run), origin, audit, ...days },
    run,
    signal,
    10 * MINUTE,
  );
  return found?.parts ?? null;
}

async function read(run: string, source: string, part: Part, signal: AbortSignal): Promise<Staged> {
  // Each attempt has a private copy of its own, known before it exists so it is always dropped.
  const stage = STAGED.has(source) ? freshStage(source) : undefined;
  if (stage !== undefined) {
    await changed("insert into load_worker.stages(name,source,run) values($1,$2,$3)", [
      stage,
      source,
      run,
    ]);
  }
  const row = await getRun(run);
  const audit = row?.audit === true ? await getAudit(source) : undefined;
  const { seconds: usual, budget } = await getSettings(source);
  const seconds = audit?.seconds ?? usual;
  const turn = {
    budget,
    urgent: row?.origin !== "history",
    signal,
    waits: (reason: string) => {
      note(run, reason);
      mark(run, "waiting", `${reason}.`);
    },
  };
  const job = { op: "read", source, token: tokenOf(run), part, stage } as const;
  const staged = await inTurn(turn, async () => {
    mark(run, "loading");
    note(run, `Reading ${part.start} to ${part.end}`);
    return ask<Staged["staged"]>(job, run, signal, seconds * 1000);
  });
  note(run, `Read ${counts(staged)}`);
  return stage === undefined ? { staged } : { stage, staged };
}

async function publish(
  run: string,
  source: string,
  work: Staged & { readonly part: Part; readonly last: boolean },
  signal: AbortSignal,
): Promise<Published> {
  // Until the last part starts to publish, a cancel needs no warehouse: parts already published
  // stay, and the next refresh reads the rest. After it, Roster's receipt settles the two. Other
  // sources have none: here is already too late.
  const begun = await changed(
    `update load_worker.runs set publishing=$2, committed=$2 and $3
     where id=$1 and not revoked`,
    [run, work.last, !STAGED.has(source)],
  );
  if (!begun) return { state: "revoked" };
  const { part, stage, staged } = work;
  const done = await ask<Published>(
    { op: "publish", source, token: tokenOf(run), part, stage, staged },
    run,
    signal,
    20 * MINUTE,
  );
  if (done.state === "published") {
    await changed(
      "update load_worker.runs set committed=$2, recorded=$2 where id=$1",
      [run, work.last],
    );
    const until = done.complete_until;
    note(run, `Published and recorded${until == null ? "" : `, complete until ${until}`}`);
  }
  return done;
}

async function refresh(run: string, source: string, builds: boolean): Promise<State> {
  const parts = await step(run, "claim", async (s) => claim(run, source, s));
  if (parts === null) return "canceled";
  for (const [i, part] of parts.entries()) {
    const staged = await step(run, "read", async (s) => read(run, source, part, s));
    const work = { ...staged, part, last: i === parts.length - 1 };
    const done = await step(run, "publish", async (s) => publish(run, source, work, s));
    const { stage } = staged;
    if (stage !== undefined) {
      // A copy that can't be dropped now is dropped later, and the load still worked.
      await step(run, "cleanup", async (s) =>
        dropStage(source, stage, run, s).catch(() => note(run, "Private copy dropped later")),
      );
    }
    if (done.state !== "published") return "canceled";
    if (done.incomplete != null) {
      const reason = done.incomplete;
      await DBOS.runStep(
        async () => changed("update load_worker.runs set reason=$2 where id=$1", [run, reason]),
        { name: "explain" },
      );
      return "failed";
    }
  }
  if (builds && BUILDS) await step(run, "build", async () => build(run, `${source}_load`));
  return "succeeded";
}

export const workflow = DBOS.registerWorkflow(
  async (run: string, source: string, builds: boolean) => {
    try {
      return await refresh(run, source, builds);
    } finally {
      stops.delete(run);
    }
  },
  { name: "refresh" },
);

/** Whether the cancel won. Once it has, nothing this run read is published. */
export async function revoke(run: string, source: string): Promise<boolean> {
  const sql = "update load_worker.runs set revoked=true where id=$1 and finished is null";
  if (await changed(`${sql} and not publishing`, [run])) return true;
  if (!STAGED.has(source)) return false;
  const job = { op: "revoke", source, token: tokenOf(run) } as const;
  const { state } = await python<{ state: string }>(job, AbortSignal.timeout(MINUTE));
  return state === "revoked" && (await changed(sql, [run]));
}
