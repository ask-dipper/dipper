import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { cubeForRequest } from "../cube/request.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { mayRaiseWorkspace } from "../ai/host-key.ts";
import { readClientConfig } from "../context.ts";
import { callerStopped } from "../in-turn.ts";
import { changeLibrary, records } from "../library/db.ts";
import { needsWebServer } from "../kept.ts";
import { maskContacts, seesContacts } from "../privacy/mask.ts";
import { reportCoverage } from "../query/coverage.ts";
import { credentialAllowsWrite } from "../surface.ts";
import { within } from "../upstream.ts";
import { atLimit, bookGeneration, withWriter } from "../usage/generation.ts";
import type { LimitReached } from "../usage/caps.ts";
import type { UsageLedger } from "../usage/ledger.ts";
import { summaryData, summaryImages } from "./summary-evidence.ts";
import { DynamicSummaryResult } from "./summary-result.ts";
import { summaryDue } from "./summary-schedule.ts";
import {
  checkSummaryView,
  summaryView,
  type SummaryTarget,
  type SummaryView,
} from "./summary-view.ts";
import type { SummaryWriter } from "./summary-writer.ts";
import { hashOf } from "../drafts/text-edit.ts";

// Keep only the last few filter combinations for each audience. Neither data rows nor images
// go into the library, the draft, or the app's Git history.
const Entry = Type.Object({
  ...DynamicSummaryResult.properties,
  key: Type.String(),
  attempt: Type.Integer(),
  checkedAt: Type.String(),
  revision: Type.Union([Type.String(), Type.Null()]),
  fingerprint: Type.Optional(Type.String()),
});
type Entry = Static<typeof Entry>;
const summaries = records("app-summary", Type.Array(Entry));
const RETRY_MS = 5 * 60_000;
const NO_FAST_MODEL = "A fast AI model isn't available for this summary.";
const ONLY_READS = "This sign-in to Dipper only reads, so it can't write a summary.";
const FAILED = "The summary couldn't refresh. Try again.";
// Leave room for the 30s model call, booking, and the final access check before a web request times out.
const PREPARE_MS = 105_000;

function saved(ctx: Context, { slot, key }: SummaryView) {
  return summaries.find(ctx, slot)?.find((row) => row.key === key);
}

function display(row?: DynamicSummaryResult, problem = row?.problem): DynamicSummaryResult {
  return {
    text: row?.text ?? null,
    updatedAt: row?.updatedAt ?? null,
    ...(problem === undefined ? {} : { problem }),
  };
}

function save(ctx: Context, view: SummaryView, entry: Entry) {
  changeLibrary(ctx, (db) => {
    const others = summaries.get(db, view.slot)?.filter((item) => item.key !== entry.key) ?? [];
    summaries.put(db, view.slot, [entry, ...others.slice(0, 31)]);
  });
  return display(entry);
}

interface Generation {
  ctx: Context;
  target: SummaryTarget;
  view: SummaryView;
  ledger: UsageLedger;
  writer: SummaryWriter;
}

async function compose(job: Generation, data: string): Promise<string> {
  const { ctx, view, target, writer, ledger } = job;
  const images = writer.supportsImages ? await summaryImages(ctx, view) : [];
  await checkSummaryView(ctx, target, view);
  // Chat may have used up the remaining budget while the browser drew the charts.
  await checkBudget(job);
  if (ctx.signal?.aborted === true) {
    throw callerStopped(ctx.signal.reason);
  }
  const contacts = seesContacts(ctx.person.scopes);
  const prompt = contacts ? view.summary.prompt : maskContacts(view.summary.prompt);
  const answer = await writer.generate({ prompt, data, images });
  await bookGeneration({ ctx, ledger, writer, model: writer.model }, "summary", answer);
  return (contacts ? answer.text : maskContacts(answer.text)).trim().slice(0, 6000);
}

function due(ctx: Context, view: SummaryView, previous: Entry) {
  const { refresh } = view.summary;
  const now = ctx.now();
  const elapsed = now.getTime() - Date.parse(previous.checkedAt);
  if (refresh?.kind === "manual") {
    return false;
  }
  if (previous.problem !== undefined) {
    return elapsed >= RETRY_MS;
  }
  if (!refresh || refresh.kind === "freshness") {
    // Without Cube coverage we compare the actual query results, at most every five minutes.
    return previous.revision !== null || elapsed >= RETRY_MS;
  }
  return previous.updatedAt === null || summaryDue(refresh, previous.updatedAt, ctx.timezone, now);
}

async function freshness(job: Generation, previous: Entry | undefined, force: boolean) {
  const { ctx, view } = job;
  if ((view.summary.refresh?.kind ?? "freshness") !== "freshness") {
    return { asOf: null, revision: null };
  }
  const coverage = await reportCoverage(ctx, view.members);
  const revision = coverage && hashOf(JSON.stringify(coverage.publications));
  const prior = force || previous?.problem !== undefined ? undefined : previous;
  return { asOf: coverage?.asOf ?? null, revision, prior };
}

function currentCoverage(ctx: Context, prior: Entry, revision: string | null) {
  return (
    revision !== null &&
    prior.revision === revision &&
    todayIn(ctx.timezone, new Date(prior.checkedAt)) === todayIn(ctx.timezone, ctx.now())
  );
}

const LIMITS: Readonly<Record<LimitReached, string>> = {
  workspace:
    "This workspace has reached its AI limit for this month. An admin can raise it in Settings.",
  host: "This workspace has used up the AI its host pays for this month. An admin can add the workspace's own key in Settings.",
  person: "You've reached your AI limit for this month. An admin can raise it in Settings.",
};

const ONLY_HOST_RAISES =
  "This workspace has reached its AI limit for this month. An admin can add the workspace's own AI key in Settings to raise it.";

/** A refusal at a limit, which a shared summary keeps only when it stops everyone. */
class LimitRefusal extends CommandError {
  readonly reached: LimitReached;
  constructor(reached: LimitReached, canRaise: boolean) {
    super("not_set_up", reached === "workspace" && !canRaise ? ONLY_HOST_RAISES : LIMITS[reached]);
    this.reached = reached;
  }
}

async function checkBudget({ ctx, ledger, writer }: Generation) {
  const reached = await atLimit(ctx, ledger, writer.model);
  if (reached !== undefined) {
    const canRaise = await mayRaiseWorkspace(ctx, await readClientConfig(ctx.repoDir));
    throw new LimitRefusal(reached, canRaise);
  }
}

/** Whether it is one person's limit, which says nothing of the summary everyone else sees. */
function isPersonal(error: unknown): error is LimitRefusal {
  return error instanceof LimitRefusal && error.reached === "person";
}

/** Whether the caller hears of the failure and the saved summary doesn't. */
function passesUp(error: unknown): boolean {
  return (
    isPersonal(error) ||
    (error instanceof CommandError &&
      !["upstream", "not_set_up", "invalid_input"].includes(error.code))
  );
}

/** A failure can incur usage too. Only a new attempt, not a freshness check, advances this. */
function nextAttempt(previous: Entry | undefined) {
  return (previous?.attempt ?? 0) + 1;
}

async function update(
  job: Generation,
  previous: Entry | undefined,
  force: boolean,
): Promise<Entry> {
  const { ctx, view } = job;
  const checkedAt = ctx.now().toISOString();
  const { key } = view;
  const { asOf, revision, prior } = await freshness(job, previous, force);
  if (prior && currentCoverage(ctx, prior, revision)) {
    return prior;
  }
  const evidence = await summaryData(ctx, view, asOf);
  const { data, fingerprint } = evidence;
  // A rollup can lag behind publication. In that case compare actual rows again next time.
  const observed = evidence.covered ? revision : null;
  if (prior?.fingerprint === fingerprint && prior.revision === observed) {
    return { ...prior, checkedAt };
  }
  await checkBudget(job);
  const text = await compose(job, data);
  if (!text) {
    throw new CommandError("upstream", FAILED);
  }
  return {
    key,
    text,
    attempt: nextAttempt(previous),
    revision: observed,
    fingerprint,
    checkedAt,
    updatedAt: ctx.now().toISOString(),
  };
}

async function generate(
  job: Generation,
  previous: Entry | undefined,
  force: boolean,
): Promise<DynamicSummaryResult> {
  const { ctx, view, target } = job;
  let next: Entry;
  try {
    next = await update(job, previous, force);
  } catch (error) {
    if (ctx.signal?.aborted === true) {
      throw callerStopped(ctx.signal.reason);
    }
    if (passesUp(error)) {
      throw error;
    }
    const problem =
      error instanceof CommandError && error.code !== "upstream" ? error.message : FAILED;
    next = {
      key: view.key,
      text: null,
      updatedAt: null,
      revision: null,
      ...previous,
      attempt: nextAttempt(previous),
      checkedAt: ctx.now().toISOString(),
      problem,
    };
  }
  // Once the call is paid, save its result even if the viewer left in the meantime.
  const { signal: _signal, ...finish } = ctx;
  await checkSummaryView(finish, target, view);
  return next === previous ? display(next) : save(ctx, view, next);
}

/** A refresh that finished while we waited already satisfies a retry, even a forced one. */
async function whenReady(job: Generation, seen: Entry | undefined, force: boolean) {
  const { ctx, view, target } = job;
  const latest = saved(ctx, view);
  if (latest && (latest.attempt !== seen?.attempt || (!force && !due(ctx, view, latest)))) {
    await checkSummaryView(ctx, target, view);
    return display(latest);
  }
  try {
    return await generate(job, latest, force);
  } catch (error) {
    if (!isPersonal(error)) {
      throw error;
    }
    // The next person to open the app may still refresh it, so this isn't saved.
    await checkSummaryView(ctx, target, view);
    return display(latest, error.message);
  }
}

/** What an app shows where nothing writes summaries for this caller. Asking for a new one is refused. */
function withoutWriter(context: Context, mode: "open" | "refresh" | "saved", previous?: Entry) {
  if (!credentialAllowsWrite(context.surface)) {
    if (mode === "refresh") {
      throw new CommandError("forbidden", ONLY_READS);
    }
    return display(previous, ONLY_READS);
  }
  if (mode === "refresh") {
    throw needsWebServer(context, "Writing a summary", NO_FAST_MODEL);
  }
  return display(
    previous,
    context.served === true ? NO_FAST_MODEL : "Only Dipper's web server writes this summary.",
  );
}

/** Opening an app and the background timer take the same path. A render only reads, so
 * exporting an app (or taking a screenshot to write a summary) can never spend tokens. */
export async function dynamicResult(
  context: Context,
  target: SummaryTarget,
  mode: "saved" | "open" | "refresh",
): Promise<DynamicSummaryResult> {
  const ctx = {
    ...context,
    signal: within(PREPARE_MS, context.signal),
    cube: cubeForRequest(context.cube),
  };
  const view = await summaryView(ctx, target);
  const previous = saved(ctx, view);
  if (mode === "saved" || (mode === "open" && previous && !due(ctx, view, previous))) {
    return display(previous);
  }
  if (view.sources.length === 0) {
    return display(undefined, "Add a data component to summarize.");
  }
  const { libraryDir, ledger } = ctx;
  // Writing one spends the workspace's AI money, which a credential that only reads can't.
  const writer = credentialAllowsWrite(ctx.surface) ? ctx.summaryWriter : undefined;
  if (!writer) {
    return withoutWriter(context, mode, previous);
  }
  if (libraryDir === undefined || !ledger) {
    return display(previous, NO_FAST_MODEL);
  }
  const job = { ctx, view, target, ledger, writer };
  return withWriter(
    libraryDir,
    async () => whenReady(job, previous, mode === "refresh"),
    ctx.signal,
  );
}
