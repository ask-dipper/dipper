// The alert commands (concept/alerts.md): each person makes and runs their own alerts, and admins
// see, pause, and remove everyone's without reading their results. Nothing here runs on a
// schedule: a check runs when its owner asks.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { runCheck } from "../alerts/check.ts";
import { alertName, checkSql, cronLine } from "../alerts/settings.ts";
import { nextRun, parseCron, readableCron } from "../schedule/cron.ts";
import {
  AlertSettings,
  AlertView,
  MAX_ACTIVE,
  RemovedAlert,
  type Alert,
} from "../alerts/schema.ts";
import { nextRevision } from "../schedule/store.ts";
import { scheduleInWords } from "../schedule/words.ts";
import type { AlertStore, StoredAlert } from "../alerts/store.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { personOf } from "../access/person.ts";

export const alertsOf = (context: Context): AlertStore => kept(context.alerts, "Alerts are");

const Settings = Type.Object(AlertSettings, { additionalProperties: false });
type AlertChanges = Partial<Static<typeof Settings>>;

const OneAlert = Type.Object({ id: Type.String() }, { additionalProperties: false });

/**
 * The alert, for its owner or an admin. Anyone else gets the answer for an alert that doesn't
 * exist, so an id can't be tried to learn who has alerts.
 */
async function found(context: Context, id: string): Promise<Alert> {
  const alert = await alertsOf(context).get(id);
  if (alert === undefined || !(alert.owner === personOf(context) || context.person.admin)) {
    throw new CommandError("not_found", `There is no alert ${id}.`);
  }
  return alert;
}

/** The alert, for its owner only: its settings and results are theirs. */
export async function owned(context: Context, id: string, doing: string): Promise<Alert> {
  const alert = await found(context, id);
  if (alert.owner !== personOf(context)) {
    throw new CommandError("forbidden", `Only an alert's owner can ${doing}.`);
  }
  return alert;
}

/** Refuses one more active alert for a person who has the most allowed. */
async function checkRoom(context: Context): Promise<void> {
  const mine = await alertsOf(context).list(personOf(context));
  if (mine.filter(({ state }) => state === "active").length >= MAX_ACTIVE) {
    throw new CommandError(
      "invalid_input",
      `You have ${String(MAX_ACTIVE)} active alerts, the most a person can have. Pause or remove one first.`,
    );
  }
}

/** The alert as a person reads it: with its schedule in words, and when it next runs. */
function viewOf(
  context: Context,
  { checkedSince: _checkedSince, toldAt: _toldAt, ...alert }: Alert,
): AlertView {
  const settings = { timezone: context.timezone, quiet: context.alertSettings?.quiet };
  // An alert kept with a schedule Dipper can't read has no next run, and the scheduler pauses it.
  const cron = alert.state === "active" ? readableCron(alert.schedule) : undefined;
  const next = cron && nextRun(cron, settings, context.now());
  return {
    ...alert,
    scheduleInWords: scheduleInWords(alert.schedule),
    nextRunAt: next?.toISOString() ?? null,
  };
}

const changedAlert = (): CommandError =>
  new CommandError(
    "conflict",
    "This alert changed while you were editing it. Read it again and retry.",
  );

/** Writes the alert with its new settings, unless it changed since it was read. */
async function write(context: Context, alert: Alert): Promise<AlertView> {
  const store = alertsOf(context);
  const written = { ...alert, updatedAt: nextRevision(alert.updatedAt, context.now()) };
  if (!(await store.update(written, alert.updatedAt))) {
    throw changedAlert();
  }
  return viewOf(context, (await store.get(alert.id)) ?? written);
}

/** The alert with the settings a person gave, each written out as alert.create writes it. */
function withChanges(alert: Alert, { preset, sql, name, schedule, ...rest }: AlertChanges): Alert {
  const changed = { ...alert, ...rest };
  return {
    ...changed,
    name: name?.trim() ?? alert.name,
    sql: checkSql(changed.query, { preset, sql }) ?? alert.sql,
    schedule: schedule === undefined ? alert.schedule : cronLine(schedule),
  };
}

/** The alert as if just made: it sends if its check is already true, and starts a new week of failures. */
const watchedAnew = (context: Context, alert: Alert): Alert => ({
  ...alert,
  checkedSince: context.now().toISOString(),
});

/** What reading alerts takes: anyone, from Claude and ChatGPT too. */
const READS = { effects: "read", mcp: "analyst", role: "viewer" } as const;

export const alertList = defineCommand({
  name: "alert.list",
  description:
    "Lists your alerts, or everyone's for an admin, each with its state, schedule, and newest run.",
  input: Type.Object(
    {
      everyone: Type.Optional(Type.Boolean({ description: "Every person's alerts. Admins only." })),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(AlertView),
  ...READS,
  run: async ({ everyone = false }, context) => {
    if (everyone && !context.person.admin) {
      throw new CommandError("forbidden", "Only admins can list everyone's alerts.");
    }
    const alerts = await alertsOf(context).list(everyone ? undefined : personOf(context));
    return { result: alerts.map((alert) => viewOf(context, alert)) };
  },
});

export const alertGet = defineCommand({
  name: "alert.get",
  description: "Reads one of your alerts, or anyone's for an admin.",
  input: OneAlert,
  output: AlertView,
  ...READS,
  run: async ({ id }, context) => ({ result: viewOf(context, await found(context, id)) }),
});

export const alertCreate = defineCommand({
  name: "alert.create",
  description:
    "Makes an alert for you: a query, a check over its rows, and a schedule. Give the check as preset, such as net revenue goes above 50,000, or as sql, and the schedule as plain choices or a cron line. The check runs once first, as you, and a check that fails is refused. Use alert.preview to see what a check finds before making it.",
  input: Settings,
  example: {
    query: {
      measures: ["orders.count"],
      dates: {
        dimension: "orders.ordered_at",
        range: { operator: "in_last", count: 1, unit: "day", completed: true },
      },
    },
    preset: { measure: "orders.count", comparison: "below", threshold: 50 },
    schedule: { every: "day", hour: 9 },
  },
  output: AlertView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async (input, context) => {
    const store = alertsOf(context);
    await checkRoom(context);
    const schedule = cronLine(input.schedule);
    parseCron(schedule);
    const { query, preset } = input;
    const sql = checkSql(query, input);
    if (sql === undefined) {
      throw new CommandError("invalid_input", "Give the alert a check, as preset or as sql.");
    }
    const name = await alertName(context, input.name, preset);
    await runCheck(context, { query, sql });
    const at = context.now().toISOString();
    const alert: StoredAlert = {
      id: randomUUID(),
      owner: personOf(context),
      name,
      note: input.note ?? null,
      query,
      sql,
      schedule,
      channel: "email",
      options: input.options ?? {},
      app: input.app ?? null,
      state: "active",
      pausedReason: null,
      createdAt: at,
      updatedAt: at,
      checkedSince: at,
    };
    await store.create(alert);
    return { result: viewOf(context, { ...alert, toldAt: null, lastRun: null }) };
  },
});

export const alertUpdate = defineCommand({
  name: "alert.update",
  description:
    "Changes one of your alerts. Only the settings given change. A new query or check runs once first, and one that fails is refused.",
  input: Type.Object(
    { id: Type.String(), ...Type.Partial(Type.Object(AlertSettings)).properties },
    { additionalProperties: false },
  ),
  output: AlertView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, ...changes }, context) => {
    const alert = await owned(context, id, "change it");
    const changed = withChanges(alert, changes);
    parseCron(changed.schedule);
    if (changed.sql === alert.sql && isDeepStrictEqual(changed.query, alert.query)) {
      return { result: await write(context, changed) };
    }
    await runCheck(context, changed);
    return { result: await write(context, watchedAnew(context, changed)) };
  },
});

export const alertPause = defineCommand({
  name: "alert.pause",
  description:
    "Pauses one of your alerts, or anyone's for an admin. It keeps its settings and runs, and its check stops running.",
  input: OneAlert,
  output: AlertView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => {
    // Pausing is right whatever else changed meanwhile, so it reads the alert again and retries.
    for (let attempt = 0; attempt < 3; attempt++) {
      const alert = await found(context, id);
      const updatedAt = nextRevision(alert.updatedAt, context.now());
      const paused = { state: "paused", pausedReason: null, updatedAt } as const;
      if (await alertsOf(context).setState(id, paused, alert.updatedAt)) {
        return { result: viewOf(context, { ...alert, ...paused }) };
      }
    }
    throw changedAlert();
  },
});

export const alertResume = defineCommand({
  name: "alert.resume",
  description: "Turns one of your paused or expired alerts back on.",
  input: OneAlert,
  output: AlertView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => {
    const alert = await owned(context, id, "turn it back on");
    if (alert.state === "active") {
      return { result: viewOf(context, alert) };
    }
    await checkRoom(context);
    const on = { ...alert, state: "active", pausedReason: null } as const;
    return { result: await write(context, watchedAnew(context, on)) };
  },
});

export const alertRemove = defineCommand({
  name: "alert.remove",
  description: "Removes one of your alerts, or anyone's for an admin, with its runs.",
  input: OneAlert,
  output: RemovedAlert,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => {
    await found(context, id);
    await alertsOf(context).remove(id);
    return { result: { id } };
  },
});
