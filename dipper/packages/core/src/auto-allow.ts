// Which calls the chat may run without the person's Allow when a decision model says their own
// message asked for exactly that call (concept/commands.md, "It skips the question when the person
// already asked"). The rule: a write Dipper can reverse may run unasked, and one that can't be
// undone always asks. The one exception is memory.forget: it erases only what Dipper remembers about
// the person who asked, and a clear request to forget is the whole point. A command that isn't
// listed always asks, so a new one does until someone adds it. Never list one that deletes data or a
// secret with no way back, sends something outside Dipper, or whose question carries a choice or a
// warning the person hasn't seen. A publish of code, such as a dbt model or a function, may: the
// judge is told only what it is, not all that changes inside. auto-allow.test.ts says why each of
// the others asks.
import { asksFirst } from "./asks.ts";
import type { Command } from "./command.ts";
import { fieldsOf } from "./json.ts";

type Fields = ReturnType<typeof fieldsOf>;

/** "judge": the decision model may let any call run unasked. Else, the inputs it may, by fields. */
type AutoAllow = "judge" | ((fields: Fields) => boolean);

const JUDGE = "judge";

const opsOf = (ops: unknown): string[] =>
  Array.isArray(ops) ? ops.map((op: unknown) => String(fieldsOf(op).get("op"))) : [];

/** Whether the call changes something, and nothing but these. */
const onlyThese = (changed: readonly string[], allowed: ReadonlySet<string>): boolean =>
  changed.length > 0 && changed.every((each) => allowed.has(each));

/**
 * The access.edit ops another op puts back. Removing a person ends their sign-ins, tokens, and
 * shared chats, and a group or scope removed and made again doesn't get its old links back.
 */
const ACCESS_OPS = new Set([
  "person.add",
  "person.change",
  "group.create",
  "group.describe",
  "group.add_people",
  "group.remove_people",
  "group.rename",
  "scope.create",
  "scope.describe",
  "scope.give",
  "scope.take",
  "scope.rename",
]);

/**
 * The settings that setting them back undoes. ducklake.time_travel_days deletes snapshots for good,
 * dbt.full_refresh_after_history rebuilds models from scratch, and reporting_time_zone changes the
 * days data loads under, so those ask, as does any setting that isn't here.
 */
export const REVERSIBLE_SETTINGS: ReadonlySet<string> = new Set([
  "timezone",
  "week_start",
  "theme",
  "home.metrics",
  "home.refresh",
  "models.fallback",
  "models.router.sample_rate",
  "models.router.threshold",
  "skills.off",
  "dbt_layers.staging",
  "dbt_layers.intermediate",
  "dbt_layers.marts",
  "chat.sharing",
  "alerts.quiet.start",
  "alerts.quiet.end",
  "alerts.failures.intraday",
  "alerts.failures.daily",
  "alerts.failures.pause_after_days",
  "discovery.enabled",
  "discovery.min_count",
  "discovery.window_days",
  "discovery.require_cadence",
  "discovery.cadence_min_match",
  "discovery.cadence_hour_spread",
  "discovery.kinds",
  "discovery.ai_clustering",
  "dbt.build_after_loads",
  "alerts.slack.dagster_url",
]);

/**
 * A source's settings that say how it reads, never which data it keeps. The others can change what
 * the next load keeps or deletes, and history_start only moves later, so those ask.
 */
const SOURCE_SETTINGS = new Set([
  "schedule",
  "billing_project",
  "maximum_bytes_billed",
  "location",
  "warehouse",
]);

/**
 * Whether the call leaves an MCP server's changing tools asking, or off. Always allow, or null,
 * which can fall back to it, would let calls that can't be undone run with no question at all.
 */
function keepsToolsAsking(fields: Fields): boolean {
  const uses = [...fieldsOf(fields.get("tools")).values()];
  if (fields.has("changes")) {
    uses.push(fields.get("changes"));
  }
  return uses.every((use) => use === "ask" || use === "never");
}

/** The fields that change who may read a document, or whose conversations always include it. */
const DELIVERY_FIELDS = ["audience", "activation", "alwaysFor"];

/** Whether the call leaves who gets the document as it is. */
const keepsDelivery = (fields: Fields): boolean => !DELIVERY_FIELDS.some((key) => fields.has(key));

export const AUTO_ALLOW_POLICY: Readonly<Record<string, AutoAllow>> = {
  // The model: publishes, changes, and removals, each refused while something still uses it.
  "draft.publish": JUDGE,
  "draft.discard": JUDGE,
  "metric.restore_version": JUDGE,
  "cube.remove": JUDGE,
  "cube.join.add": JUDGE,
  "cube.join.remove": JUDGE,
  "cube.organize": JUDGE,
  "cube.change": JUDGE,
  "model.rename": JUDGE,
  "cube.view.remove": JUDGE,
  "dbt.project.edit": JUDGE,
  // Builds in scratch schemas. dbt.project.publish asks.
  "dbt.project.check": JUDGE,
  // Changing who may read one, or whose conversations always include it, asks.
  "term.publish": keepsDelivery,
  "term.remove": JUDGE,
  "event.publish": keepsDelivery,
  "event.remove": JUDGE,
  // Skills. A personal one keeps no earlier text, so skill.edit and skill.delete ask.
  "skill.publish": JUDGE,
  "skill.remove": JUDGE,
  "skill.create": JUDGE,
  "skill.copy": JUDGE,
  "skill.share": JUDGE,
  "skill.switch": JUDGE,
  "function.remove": JUDGE,
  "app.component.unshare": JUDGE,
  // Apps, hubs, pins, and Home.
  "app.set": JUDGE,
  "app.folder.rename": JUDGE,
  "app.workbook.create": JUDGE,
  // Its result holds the ops that undo it.
  "app.workbook.edit": JUDGE,
  // `confirm` accepts what a refresh would change elsewhere, which only the person can.
  "app.workbook.refresh": (fields) => !fields.has("confirm"),
  // Records entered in a custom app's draft stay for 30 days, so they can be restored.
  "app.discard": JUDGE,
  // Only the person accepts checks that failed.
  "app.publish": (fields) => !fields.has("acknowledge"),
  "app.restore_version": JUDGE,
  "hub.save": JUDGE,
  "hub.remove": JUDGE,
  "hub.restore": JUDGE,
  "pin.add": JUDGE,
  "pin.remove": JUDGE,
  "home.set": JUDGE,
  // Starting over replaces the whole Home, notes included.
  "home.layout.edit": (fields) => !opsOf(fields.get("changes")).includes("reset"),
  "home.starter.set": JUDGE,
  "home.mirror.refresh": JUDGE,
  "pulse.set": JUDGE,
  // Loads and sources, where nothing in the warehouse is deleted.
  "load.start": JUDGE,
  "load.schedule": JUDGE,
  "load.history.extend": JUDGE,
  "load.history.start": JUDGE,
  "load.history.cancel": JUDGE,
  "load.schedule.apply": JUDGE,
  "run.cancel": JUDGE,
  "source.declare": JUDGE,
  "source.add": JUDGE,
  "source.table.add": JUDGE,
  "source.table.remove": JUDGE,
  "source.set": (fields) =>
    onlyThese([...fieldsOf(fields.get("settings")).keys()], SOURCE_SETTINGS),
  "source.connection.name.set": JUDGE,
  "source.pipe.remove": JUDGE,
  // Who gets in, and the workspace's settings.
  "access.edit": (fields) => onlyThese(opsOf(fields.get("ops")), ACCESS_OPS),
  "connection.share": JUDGE,
  "settings.set": (fields) =>
    onlyThese([...fieldsOf(fields.get("settings")).keys()], REVERSIBLE_SETTINGS),
  "theme.series.set": JUDGE,
  "theme.palette.set": JUDGE,
  "usage.limits.set": JUDGE,
  // Turning chat off stops this chat too, which can't turn it on again.
  "ai.models.set": (fields) => fields.get("enabled") !== false,
  "mcp.server.add": JUDGE,
  // Another address or way of signing in ends the keys and sign-ins saved for the old one.
  "mcp.server.edit": (fields) => onlyThese([...fields.keys()], new Set(["server", "title"])),
  "mcp.server.share": JUDGE,
  "mcp.limit.set": keepsToolsAsking,
  "mcp.choice.set": keepsToolsAsking,
  // The person's own name, inbox, and what Dipper remembers of them.
  "person.name.set": JUDGE,
  "inbox.mark": JUDGE,
  "memory.block.remove": JUDGE,
  // Erased for good, on purpose: see the top of this file.
  "memory.forget": JUDGE,
  // A routine only ever does less after these. Making, changing, running or resuming one asks.
  "routine.pause": JUDGE,
  "routine.grant.revoke": JUDGE,
};

/** The commands that say who gets in, or carry who sees what they publish. */
const WHO_SEES = new Set([
  "access.edit",
  "connection.share",
  "event.publish",
  "note.publish",
  "mcp.server.share",
  "skill.publish",
  "skill.share",
]);

/** The app.set fields that change who sees or owns an app, or lock it. */
const APP_ACCESS_FIELDS = ["visibility", "groups", "owner", "locked"];

/**
 * The kinds of draft whose publish can change who sees something: each names groups, or can take a
 * column's personal-data flag off.
 */
const SEEN_KINDS = new Set([
  "metric",
  "segment",
  "dimension",
  "cube.view",
  "cube.view.edit",
  "cube.access",
  "cube.edit",
  "cube.review",
]);

/**
 * Whether the call can change who sees something: a command that carries it, a draft of a metric, a
 * segment, a dimension or a view, of who sees a cube, of what is known of its columns, or of a
 * cube's file, an app setting that changes who sees or owns the app, or locks it, or a term's audience or
 * whether it is always included. A routine is never granted such a call
 * (routines/grants.ts), and a run_command batch never lists one. It says nothing of Auto.
 */
export function changesWhoSees(name: string, input: unknown): boolean {
  const fields = fieldsOf(input);
  if (name === "draft.publish") {
    return SEEN_KINDS.has(String(fields.get("kind")));
  }
  if (name === "term.publish") {
    return !keepsDelivery(fields);
  }
  return (
    WHO_SEES.has(name) || (name === "app.set" && APP_ACCESS_FIELDS.some((key) => fields.has(key)))
  );
}

/** Whether the call only gives a source its first schedule, which arrives off. */
export function givesOnlySchedule(input: unknown): boolean {
  const settings = [...fieldsOf(fieldsOf(input).get("settings")).keys()];
  return settings.length === 1 && settings[0] === "schedule";
}

/**
 * Whether the decision model may let this call run without the person's Allow. Never for an
 * external command, a command that isn't listed, or an input its policy leaves out.
 */
export function mayAutoAllow(
  { name, effects }: Pick<Command, "name" | "effects">,
  input: unknown,
): boolean {
  const policy = Object.hasOwn(AUTO_ALLOW_POLICY, name) ? AUTO_ALLOW_POLICY[name] : undefined;
  if (effects === "external" || policy === undefined) {
    return false;
  }
  return policy === JUDGE || policy(fieldsOf(input));
}

/** Writes that may run unasked, but whose question is never shared when Dipper does ask. */
const OWN_QUESTION = new Set([
  "dbt.project.check",
  "memory.forget",
  "routine.grant.revoke",
  "routine.pause",
]);

const mayShare = (command: Command, input: unknown): boolean =>
  !OWN_QUESTION.has(command.name) && mayAutoAllow(command, input);

/** Why the write can't share a question, if it can't. */
export function batchRefusal(command: Command, input: unknown): string | undefined {
  const { name } = command;
  if (!asksFirst(command, input)) {
    return `${name} needs no permission, so run it yourself and leave it out.`;
  }
  if (name === "draft.publish" || name === "cube.join.add") {
    return `${name} can't share a general batch question. Batch model drafts or joins together in run_command, which checks each version, or run one on its own.`;
  }
  if (changesWhoSees(name, input)) {
    return `${name} can change who sees it, so the person is asked about it on its own. Run it by itself.`;
  }
  if (name === "app.publish" && fieldsOf(input).has("acknowledge")) {
    return "Ask about publishing an app whose checks failed on its own, so the person can weigh them.";
  }
  if (name === "app.workbook.edit" && opsOf(fieldsOf(input).get("ops")).includes("addWarehouse")) {
    return "Ask about adding a warehouse tab on its own so the person can see a sample first.";
  }
  if (!mayShare(command, input)) {
    return `${name} can't be undone, reaches outside Dipper, or needs an answer of its own, so the person is asked about it on its own. Run it by itself, and ask about the rest together.`;
  }
  return undefined;
}
