// Runs the alerts that are due (concept/alerts.md#schedule): one pass over every active alert,
// which the web server makes each minute. An alert is due when its schedule has a time since it
// last ran, so times that pass while nothing can run, as in the quiet period or while the server
// is down, run once afterwards. Each check runs as the alert's owner.
import type { Context } from "../command.ts";
import { coverageOf } from "../query/coverage.ts";
import { loadMeta, membersOf } from "../cube/client.ts";
import { personalMembers } from "../cube/personal.ts";
import { CommandError } from "../errors.ts";
import { runCheck, type Covered } from "./check.ts";
import {
  inQuiet,
  isIntraday,
  lastDue,
  parseCron,
  type Cron,
  type Quiet,
} from "../schedule/cron.ts";
import {
  answered,
  decide,
  type Decision,
  type FailureSettings,
  type MessageKind,
  type Outcome,
} from "./decide.ts";
import type { Alert, AlertRun, CheckResult } from "./schema.ts";
import type { AlertStore, StoredAlert } from "./store.ts";

/** How long an alert's runs are kept. */
const KEEP_RUNS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Enough of an alert's runs to see a week of failures at one run an hour. */
const HISTORY = 250;

/** A message for an alert's owner, which a channel writes and sends. */
export interface AlertMessage {
  readonly kind: MessageKind;
  readonly alert: StoredAlert;
  /** What the check found, for a message about its result. */
  readonly check?: CheckResult;
  readonly asOf?: string | null;
  /**
   * True when the check's query reads a member flagged as personal data, or Dipper couldn't tell.
   * A channel then sends none of the check's values, whatever the owner's groups.
   */
  readonly personal?: boolean;
  /** Why the alert is failing or was paused. */
  readonly reason?: string;
}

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
  /** Told of a failure that isn't an alert's own, such as a message that couldn't be sent. */
  readonly report: (error: unknown) => void;
}

type Parts = SchedulerParts & { readonly at: Date; readonly failures: FailureSettings };

/** The schedule, or undefined for one Dipper can't read. */
function cronOf(alert: Alert): Cron | undefined {
  try {
    return parseCron(alert.schedule);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

function stored({ lastRun: _lastRun, ...alert }: Alert): StoredAlert {
  return alert;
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

/** Whether the query reads a member flagged as personal data. True when Cube can't say. */
async function readsPersonal(alert: Alert, context: Context): Promise<boolean> {
  try {
    const meta = await loadMeta(context.cube, context.person.groups, context.signal);
    const flagged = personalMembers(meta, []);
    return membersOf(alert.query).some((member) => flagged.has(member));
  } catch (error) {
    if (error instanceof CommandError) {
      return true;
    }
    throw error;
  }
}

/**
 * Sets the state of the alert the pass read, and says whether it did. An alert its owner changed
 * since then keeps their change.
 */
async function setState(parts: Parts, alert: Alert, state: NewState): Promise<boolean> {
  const change = { ...state, updatedAt: parts.at.toISOString() };
  return parts.store.setState(alert.id, change, alert.updatedAt);
}

type NewState = Pick<Alert, "state" | "pausedReason">;

/** Pauses the alert for a reason Dipper gives, and tells its owner when there is one to tell. */
async function pause(parts: Parts, alert: Alert, reason: string, tell = true): Promise<void> {
  const state = { state: "paused", pausedReason: reason } as const;
  if ((await setState(parts, alert, state)) && tell) {
    await send(parts, { kind: "paused", alert: { ...stored(alert), ...state }, reason });
  }
}

/** The coverage of what the alert's check reads, or why it couldn't be read. */
type Coverage = Covered | { readonly error: unknown };

/** Reads the coverage once for the run: it decides whether the check runs, and dates its result. */
async function coverageFor(alert: Alert, context: Context): Promise<Coverage> {
  try {
    return { asOf: await coverageOf(context, membersOf(alert.query)) };
  } catch (error) {
    // Not handled here: the check's run fails with it (outcomeOf).
    return { error };
  }
}

/** What the check finds, as its owner. A failure is the run's outcome, not the pass's. */
async function outcomeOf(parts: Parts, checked: Checked): Promise<Outcome> {
  const { alert, context, coverage } = checked;
  try {
    if ("error" in coverage) {
      // The check can't say how complete its data is, so the run fails as the read did.
      throw coverage.error;
    }
    const { result, asOf } = await runCheck(context, alert, coverage);
    return { kind: "checked", check: result, asOf };
  } catch (error) {
    if (error instanceof CommandError) {
      if (error.code === "restricted") {
        throw error;
      }
      return { kind: "failed", error: error.message };
    }
    parts.report(error);
    return { kind: "failed", error: "The check couldn't run." };
  }
}

/** An alert whose check is about to run, with the coverage read for it. */
interface Checked {
  readonly alert: Alert;
  readonly context: Context;
  readonly coverage: Coverage;
}

/** Whether the data the check reads is known to be no newer than at its last run. */
function noNewData(coverage: Coverage, history: readonly AlertRun[]): boolean {
  const last = answered(history)[0];
  // A coverage that couldn't be read skips nothing: the check's run says why.
  return (
    last !== undefined && last.asOf !== null && "asOf" in coverage && coverage.asOf === last.asOf
  );
}

/** Runs one due alert: its check, the run's record, and what follows from it. */
async function runAlert(parts: Parts, alert: Alert, cron: Cron): Promise<void> {
  const { store, at } = parts;
  const context = await parts.contextOf(alert.owner);
  if (context === undefined) {
    await pause(parts, alert, "Its owner is no longer listed in access.yaml.", false);
    return;
  }
  const history = await store.runs(alert.id, HISTORY);
  const coverage = await coverageFor(alert, context);
  if (noNewData(coverage, history)) {
    const error = "No new data since the last run.";
    const skipped = { outcome: "skipped", row: null, asOf: null, error, sent: false } as const;
    await store.addRun(alert.id, { at: at.toISOString(), ...skipped });
    return;
  }
  let outcome: Outcome;
  try {
    outcome = await outcomeOf(parts, { alert, context, coverage });
  } catch (error) {
    const why = error instanceof Error ? error.message : "";
    await pause(parts, alert, `Its owner can no longer see what it reads. ${why}`.trim());
    return;
  }
  const situation = {
    alert,
    history,
    now: at,
    intraday: isIntraday(cron),
    failures: parts.failures,
  };
  await conclude(parts, { alert, context, outcome }, decide(situation, outcome));
}

/** What a message about the run's outcome carries beside its kind and alert. */
async function detailOf(
  { alert, context, outcome }: Ran,
  reason: string | null | undefined,
): Promise<Pick<AlertMessage, "check" | "asOf" | "personal" | "reason">> {
  return outcome.kind === "checked"
    ? {
        check: outcome.check,
        asOf: outcome.asOf,
        personal: await readsPersonal(alert, context),
      }
    : { reason: reason ?? outcome.error };
}

/** An alert's run: who it ran as, and what it found. */
interface Ran {
  readonly alert: Alert;
  readonly context: Context;
  readonly outcome: Outcome;
}

/** Sends the run's message if it has one, records the run, and changes the alert's state. */
async function conclude(parts: Parts, ran: Ran, decision: Decision): Promise<void> {
  const { store } = parts;
  const { run, message, state } = decision;
  const after: StoredAlert = { ...stored(ran.alert), ...state };
  // A run says a message went out only when one did.
  const sent =
    message !== undefined &&
    (await send(parts, {
      kind: message,
      alert: after,
      ...(await detailOf(ran, state?.pausedReason)),
    }));
  await store.addRun(after.id, { ...run, sent });
  // An alert that expires after sending stays active until its message has gone out.
  if (state !== undefined && (sent || state.state !== "expired")) {
    await setState(parts, ran.alert, state);
  }
}

/** The instant the alert last ran or was changed, after which its schedule's times are due. */
function sinceOf(alert: Alert): Date {
  const times = [alert.updatedAt, alert.lastRun?.at ?? alert.updatedAt].map((at) =>
    new Date(at).getTime(),
  );
  return new Date(Math.max(...times));
}

/**
 * The alert as it is now, or undefined when it is no longer the active alert the pass listed:
 * earlier checks take time, in which its owner may have paused, changed, or removed it.
 */
async function current(store: AlertStore, listed: Alert): Promise<Alert | undefined> {
  const alert = await store.get(listed.id);
  return alert?.state === "active" && alert.updatedAt === listed.updatedAt ? alert : undefined;
}

/** Does what one listed alert needs, and says whether its check ran. */
async function attend(parts: Parts, listed: Alert, timezone: string): Promise<boolean> {
  if (listed.state !== "active") {
    return false;
  }
  const cron = cronOf(listed);
  const due =
    cron !== undefined &&
    lastDue(cron, timezone, { now: parts.at, since: sinceOf(listed) }) !== undefined;
  if (cron !== undefined && !due) {
    return false;
  }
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
 * Makes one pass: runs every active alert that is due, one at a time, and forgets runs older than
 * 90 days. Nothing runs in the quiet period. Resolves with how many alerts ran.
 */
export async function runDueAlerts(scheduler: SchedulerParts): Promise<number> {
  const at = scheduler.now();
  const { timezone, quiet, failures } = await scheduler.settings();
  await scheduler.store.forgetRuns(new Date(at.getTime() - KEEP_RUNS_DAYS * DAY_MS).toISOString());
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
