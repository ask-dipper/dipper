// Runs the alerts that are due (concept/alerts.md#schedule): one pass over every active alert,
// which the web server makes each minute. An alert is due when its schedule has a time since it
// last ran, so times that pass while nothing can run, as in the quiet period or while the server
// is down, run once afterwards. Each check runs as the alert's owner.
import type { Context } from "../command.ts";
import { coverageOf } from "../query/coverage.ts";
import { membersOf } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { personalMembers } from "../cube/personal.ts";
import { CommandError } from "../errors.ts";
import { runCheck, type Covered } from "./check.ts";
import {
  dueSince,
  inQuiet,
  isIntraday,
  lastDue,
  readableCron,
  type Cron,
  type Quiet,
} from "../schedule/cron.ts";
import {
  answered,
  decide,
  recordedRun,
  type CheckMessageKind,
  type Decision,
  type FailureSettings,
  type Outcome,
  type ProblemMessageKind,
} from "./decide.ts";
import type { Alert, AlertQuery, AlertRun, AlertRunNow, CheckResult } from "./schema.ts";
import type { Alone } from "../schedule/lease.ts";
import { nextRevision } from "../schedule/store.ts";
import type { AlertStore } from "./store.ts";

/** Enough of an alert's runs to see a week of failures at one run an hour. */
const HISTORY = 250;

/** A channel gets a reason or the check's shareable result. Personal values stay in run history. */
export type AlertMessage = {
  readonly alert: Pick<Alert, "id" | "owner" | "name" | "note" | "channel" | "app" | "state">;
} & (
  | { readonly kind: ProblemMessageKind; readonly reason: string }
  | {
      readonly kind: CheckMessageKind;
      readonly check: CheckResult | "withheld";
      readonly asOf: string | null;
    }
);

export interface SchedulerParts {
  readonly store: AlertStore;
  /** The workspace's settings, read on every pass, so a change to them needs no restart. */
  readonly settings: () => Promise<{
    readonly timezone: string;
    readonly quiet: Quiet | undefined;
    readonly failures: FailureSettings;
  }>;
  /** The context an alert's check runs in, as its owner, or undefined when they aren't listed. */
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  /** Sends a message to an alert's owner. Unset, a message that is due isn't sent. */
  readonly deliver?: (message: AlertMessage) => Promise<void>;
  readonly now: () => Date;
  /** Runs each alert's check where no other process can be running it too. */
  readonly alone: Alone;
  /** Told of a failure that isn't an alert's own, such as a message that couldn't be sent. */
  readonly report: (error: unknown) => void;
}

type Parts = SchedulerParts & {
  readonly at: Date;
  readonly failures: FailureSettings;
  /**
   * True when a person asked for this run (alert.run). It then checks data that hasn't changed,
   * and sends whenever the check is true, even if the owner was already told.
   */
  readonly asked?: true;
};

/** Leave the query, its filters, and the check SQL out of every channel. */
function messageAlert(
  { id, owner, name, note, channel, app }: Alert,
  state: Alert["state"],
): AlertMessage["alert"] {
  return { id, owner, name, note, channel, app, state };
}

/** Sends the message, and says whether it went out. A message that can't be sent is reported. */
async function send(parts: Parts, message: AlertMessage): Promise<boolean> {
  if (parts.deliver === undefined) {
    return false;
  }
  try {
    await parts.deliver(message);
    return true;
  } catch (error) {
    parts.report(error);
    return false;
  }
}

/** Every member the check reads, the time dimension of its moving dates among them. */
const membersRead = (query: AlertQuery): string[] => [
  ...membersOf(query),
  ...(query.dates === undefined ? [] : [query.dates.dimension]),
];

/** Whether the query reads a member flagged as personal data. True when Cube can't say. */
async function readsPersonal(alert: Alert, context: Context): Promise<boolean> {
  try {
    const meta = await visibleMeta(context);
    const flagged = personalMembers(meta);
    return membersRead(alert.query).some((member) => flagged.has(member));
  } catch (error) {
    if (error instanceof CommandError) {
      return true;
    }
    throw error;
  }
}

/**
 * Sets the state of the alert the pass read, and says whether it did. An alert its owner changed
 * since then keeps their change, and one that is off stays as it is.
 */
async function setState(parts: Parts, alert: Alert, state: NewState): Promise<boolean> {
  if (alert.state !== "active") {
    return false;
  }
  const change = { ...state, updatedAt: nextRevision(alert.updatedAt, parts.at) };
  return parts.store.setState(alert.id, change, alert.updatedAt);
}

type NewState = Pick<Alert, "state" | "pausedReason">;

/** Pauses the alert for a reason Dipper gives, and tells its owner when there is one to tell. */
async function pause(
  parts: Parts,
  alert: Alert,
  reason: string,
  tell = true,
): Promise<AlertRunNow> {
  const state = { state: "paused", pausedReason: reason } as const;
  if ((await setState(parts, alert, state)) && tell) {
    await send(parts, { kind: "paused", alert: messageAlert(alert, state.state), reason });
  }
  return { run: undefined, stopped: reason, message: false };
}

/** The coverage of what the alert's check reads, or why it couldn't be read. */
type Coverage = Covered | { readonly error: unknown };

/** Reads the coverage once for the run: it decides whether the check runs, and dates its result. */
async function coverageFor(alert: Alert, context: Context): Promise<Coverage> {
  try {
    return { asOf: await coverageOf(context, membersRead(alert.query)) };
  } catch (error) {
    // Not handled here: the check's run fails with it (outcomeOf).
    return { error };
  }
}

/** Why a run failed, in words for its owner. Throws a refusal, which pauses the alert. */
function failureOf(parts: Parts, error: unknown): string {
  if (!(error instanceof CommandError)) {
    parts.report(error);
    return "The check couldn't run.";
  }
  if (error.code === "restricted") {
    throw error;
  }
  return error.message;
}

/** What the check finds, as its owner. A failure is the run's outcome, not the pass's. */
async function outcomeOf(parts: Parts, checked: Checked): Promise<Outcome> {
  const { alert, context, coverage } = checked;
  if ("error" in coverage) {
    // The check can't say how complete its data is, so the run fails as the read did. No row was
    // read yet, so the reason holds none of its values.
    const error = failureOf(parts, coverage.error);
    return { kind: "failed", error, reason: error };
  }
  try {
    const { result, asOf } = await runCheck(context, alert, coverage);
    return { kind: "checked", check: result, asOf };
  } catch (thrown) {
    const error = failureOf(parts, thrown);
    const reason = (await readsPersonal(alert, context)) ? WITHHELD_FAILURE : error;
    return { kind: "failed", error, reason };
  }
}

/** An alert whose check is about to run, with the coverage read for it. */
interface Checked {
  readonly alert: Alert;
  readonly context: Context;
  readonly coverage: Coverage;
}

/** The reason sent for a failed check on personal data, since its error can quote a value. */
const WITHHELD_FAILURE =
  "The check failed. It reads personal data, so the error isn't sent. Open Dipper to see it.";

/** Whether the data the check reads is known to be no newer than at its last run. */
function noNewData(coverage: Coverage, history: readonly AlertRun[]): boolean {
  const last = answered(history)[0];
  // A coverage that couldn't be read skips nothing: the check's run says why.
  return (
    last !== undefined && last.asOf !== null && "asOf" in coverage && coverage.asOf === last.asOf
  );
}

/** Whether the check was true when it last had an answer and its message still hasn't gone out. */
const unsent = (parts: Parts, alert: Alert, history: readonly AlertRun[]): boolean =>
  parts.deliver !== undefined && alert.toldAt === null && answered(history)[0]?.outcome === "true";

/** Runs one alert: its check, the run's record, and what follows from it. */
async function runAlert(parts: Parts, alert: Alert, cron: Cron | undefined): Promise<AlertRunNow> {
  const { store, at } = parts;
  const context = await parts.contextOf(alert.owner);
  if (context === undefined) {
    return pause(parts, alert, "Its owner is no longer listed in access.yaml.", false);
  }
  // What an earlier check found, or the failures it was paused for, says nothing about this one.
  const runs = await store.runs(alert.id, HISTORY);
  const history = runs.filter((run) => run.at >= alert.checkedSince);
  const coverage = await coverageFor(alert, context);
  const wanted = parts.asked === true || unsent(parts, alert, history);
  if (!wanted && noNewData(coverage, history)) {
    const error = "No new data since the last run.";
    const skipped = { outcome: "skipped", row: null, asOf: null, error, sent: false } as const;
    const run = { at: at.toISOString(), ...skipped };
    await store.addRun(alert.id, run);
    return { run, stopped: undefined, message: false };
  }
  let outcome: Outcome;
  try {
    outcome = await outcomeOf(parts, { alert, context, coverage });
  } catch (error) {
    const why = error instanceof Error ? error.message : "";
    return pause(parts, alert, `Its owner can no longer see what it reads. ${why}`.trim());
  }
  const situation = {
    alert,
    history,
    now: at,
    intraday: cron !== undefined && isIntraday(cron),
    failures: parts.failures,
  };
  const decision = decide(situation, outcome);
  return conclude(parts, alert, context, parts.asked === true ? askedFor(decision) : decision);
}

/** What a person's own run sends: a true check, even one the owner was already told of. */
function askedFor(decision: Decision): Decision {
  return decision.kind === "checked" && decision.check.triggered && decision.message === undefined
    ? { ...decision, message: "still_true" }
    : decision;
}

async function sendDecision(
  parts: Parts,
  source: Alert,
  context: Context,
  decision: Decision,
): Promise<boolean> {
  if (decision.message === undefined) {
    return false;
  }
  const alert = messageAlert(source, decision.state?.state ?? source.state);
  if (decision.kind === "failed") {
    const reason = decision.state?.pausedReason ?? decision.reason;
    return send(parts, { alert, kind: decision.message, reason });
  }
  const check = (await readsPersonal(source, context)) ? "withheld" : decision.check;
  return send(parts, { alert, kind: decision.message, check, asOf: decision.asOf });
}

/** Sends the run's message if it has one, records the run, and changes the alert's state. */
async function conclude(
  parts: Parts,
  alert: Alert,
  context: Context,
  decision: Decision,
): Promise<AlertRunNow> {
  const { state } = decision;
  const sent = await sendDecision(parts, alert, context, decision);
  const run = recordedRun(decision, parts.at, sent);
  await parts.store.addRun(alert.id, run);
  // An alert that expires after sending stays active until its message has gone out.
  if (state !== undefined && (sent || state.state !== "expired")) {
    await setState(parts, alert, state);
  }
  return { run, stopped: undefined, message: decision.message !== undefined };
}

/**
 * The alert as it is now, or undefined when it is no longer the active alert the pass listed:
 * earlier checks take time, in which its owner may have paused, changed, removed, or run it.
 */
async function current(store: AlertStore, listed: Alert): Promise<Alert | undefined> {
  const alert = await store.get(listed.id);
  return alert?.state === "active" &&
    alert.updatedAt === listed.updatedAt &&
    alert.lastRun?.at === listed.lastRun?.at
    ? alert
    : undefined;
}

/** Does what one listed alert needs, and says whether its check ran. */
async function attend(parts: Parts, listed: Alert, timezone: string): Promise<boolean> {
  if (listed.state !== "active") {
    return false;
  }
  const cron = readableCron(listed.schedule);
  const due =
    cron !== undefined &&
    lastDue(cron, timezone, { now: parts.at, since: dueSince(listed) }) !== undefined;
  if (cron !== undefined && !due) {
    return false;
  }
  const ran = await parts.alone(leaseOf(listed), async () => runListed(parts, listed, cron));
  return ran?.value ?? false;
}

/** The lease a run of the alert's check holds. */
const leaseOf = ({ id }: Alert): string => `alert:${id}`;

/** Runs a due alert if it is still as the pass listed it, and says whether its check ran. */
async function runListed(parts: Parts, listed: Alert, cron: Cron | undefined): Promise<boolean> {
  const alert = await current(parts.store, listed);
  if (alert === undefined) {
    return false;
  }
  if (cron === undefined) {
    await pause(parts, alert, `Its schedule, ${alert.schedule}, isn't one Dipper can run.`);
    return false;
  }
  await runAlert(parts, alert, cron);
  return true;
}

/**
 * Makes one pass: runs every active alert that is due, one at a time. Nothing runs in the quiet period. Resolves with how many alerts ran.
 */
export async function runDueAlerts(scheduler: SchedulerParts): Promise<number> {
  const at = scheduler.now();
  const { timezone, quiet, failures } = await scheduler.settings();
  if (inQuiet(quiet, timezone, at)) {
    return 0;
  }
  const parts: Parts = { ...scheduler, at, failures };
  let ran = 0;
  for (const listed of await scheduler.store.list()) {
    try {
      ran += (await attend(parts, listed, timezone)) ? 1 : 0;
    } catch (error) {
      // One alert's trouble, such as a database error, doesn't stop the others.
      scheduler.report(error);
    }
  }
  return ran;
}

/**
 * Runs one alert's check now because a person asked, as its owner, whatever its schedule, its quiet
 * period, or its state: it keeps the run and sends its message when the check is true. An alert
 * that is off stays off. Resolves with "running" while another process runs the same alert.
 */
export async function runAlertNow(
  scheduler: SchedulerParts,
  alert: Alert,
): Promise<AlertRunNow | "running"> {
  const { failures } = await scheduler.settings();
  const parts: Parts = { ...scheduler, at: scheduler.now(), failures, asked: true };
  const ran = await scheduler.alone(leaseOf(alert), async () =>
    runAlert(parts, alert, readableCron(alert.schedule)),
  );
  return ran?.value ?? "running";
}
