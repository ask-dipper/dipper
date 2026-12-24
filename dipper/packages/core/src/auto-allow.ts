// Which calls the chat may run without the person's Allow when a decision model says their own
// message asked for exactly that call (concept/commands.md, "It skips the question when the person
// already asked"). Every command that asks first is classified here, and auto-allow.test.ts checks
// the list against the registry, so a new command asks until someone decides otherwise.
import { asksFirst } from "./asks.ts";
import { directConfirmation } from "./library/confirmation.ts";
import type { Command } from "./command.ts";
import { fieldsOf } from "./json.ts";

/**
 * "judge": the decision model may let the call run unasked. "never": the person is always asked.
 * "sees": the person is always asked, since the call carries who sees what it publishes.
 */
export type AutoAllow = "judge" | "never" | "sees";

const JUDGE = "judge";
const NEVER = "never";
const SEES = "sees";

export const AUTO_ALLOW_POLICY: Readonly<Record<string, AutoAllow>> = {
  // The model: publishes, changes, and removals, each refused while something still uses it.
  "draft.publish": JUDGE,
  "draft.discard": JUDGE,
  "cube.remove": JUDGE,
  "cube.join.add": JUDGE,
  "cube.join.remove": JUDGE,
  "cube.organize": JUDGE,
  "cube.change": JUDGE,
  "model.rename": JUDGE,
  "cube.view.remove": JUDGE,
  "term.publish": JUDGE,
  "term.remove": JUDGE,
  "event.remove": JUDGE,
  "context.publish": JUDGE,
  "skill.remove": JUDGE,
  "function.remove": JUDGE,
  // Apps, hubs, pins, and Home.
  "app.set": JUDGE,
  "app.folder.rename": JUDGE,
  "app.workbook.create": JUDGE,
  "app.workbook.edit": JUDGE,
  "app.workbook.refresh": NEVER,
  "theme.series.set": NEVER,
  "usage.limits.set": NEVER,
  "app.discard": JUDGE,
  "app.publish": JUDGE,
  "app.restore_version": JUDGE,
  "hub.save": JUDGE,
  "hub.remove": JUDGE,
  "hub.restore": NEVER,
  ...directConfirmation(NEVER),
  "pin.add": JUDGE,
  "pin.remove": JUDGE,
  "home.set": JUDGE,
  "home.mirror.refresh": JUDGE,
  "home.offer.mark": NEVER,
  "home.layout.edit": NEVER,
  "home.starter.set": NEVER,
  "home.greeting.mark": NEVER,
  // Loads and sources, where nothing in the warehouse is deleted.
  "load.start": JUDGE,
  "load.schedule": JUDGE,
  "lake.move.start": NEVER,
  "load.schedule.apply": NEVER,
  "load.history.extend": JUDGE,
  "load.history.start": JUDGE,
  "load.history.cancel": JUDGE,
  "load.cadence.set": JUDGE,
  "load.time.set": JUDGE,
  "run.cancel": JUDGE,
  "source.declare": JUDGE,
  "source.add": JUDGE,
  "source.table.add": JUDGE,
  "source.table.remove": JUDGE,
  "source.schedule.add": JUDGE,
  "source.pipe.remove": JUDGE,
  // Pausing an alert stops its emails, and removing one deletes only the alert.
  "alert.pause": JUDGE,
  "alert.remove": JUDGE,
  // What deletes data in the warehouse.
  "dbt.remove": NEVER,
  "dbt.cleanup": NEVER,
  "dbt.snapshot.remove": NEVER,
  "dbt.project.edit": NEVER,
  "dbt.seed.remove": NEVER,
  "load.history.trim.apply": NEVER,
  "load.history.trim.rebuild": NEVER,
  "source.remove": NEVER,
  "source.data.remove": NEVER,
  "source.table.data.remove": NEVER,
  "source.table.empty.apply": NEVER,
  // Outside services: what the chat may reach there, and with whose sign-in.
  "mcp.server.add": NEVER,
  "mcp.server.edit": NEVER,
  "mcp.server.remove": NEVER,
  "mcp.limit.set": NEVER,
  "mcp.choice.set": NEVER,
  "mcp.call": NEVER,
  "mcp.signin.start": NEVER,
  "mcp.signin.finish": NEVER,
  "mcp.signout": NEVER,
  "mcp.secret.set": NEVER,
  "mcp.secret.remove": NEVER,
  // Who gets in, and with what.
  "access.edit": NEVER,
  "access.person.invite": NEVER,
  "person.name.set": JUDGE,
  "connection.revoke": NEVER,
  "session.revoke": NEVER,
  "token.create": NEVER,
  "token.revoke": NEVER,
  "source.key.set": NEVER,
  "source.key.remove": NEVER,
  // Which AI models and providers read the workspace's conversations, and what they cost.
  "ai.models.set": NEVER,
  "ai.model.test": NEVER,
  "ai.key.set": NEVER,
  "ai.key.remove": NEVER,
  "ai.provider.save": NEVER,
  "ai.provider.remove": NEVER,
  // Who sees what: an event's or a skill's groups come with its text, and leaving them out opens it
  // to everyone, so whether the groups change or not, the person is asked.
  "event.publish": SEES,
  "skill.publish": SEES,
  // What sends something outside Dipper, once or again and again.
  "feedback.file": NEVER,
  "alert.create": NEVER,
  "alert.update": NEVER,
  "alert.resume": NEVER,
  // Routines: the question about one carries a choice only the person makes.
  "routine.create": NEVER,
  "routine.update": NEVER,
  "routine.pause": NEVER,
  "routine.resume": NEVER,
  "routine.remove": NEVER,
  "routine.run": NEVER,
  "routine.grant.revoke": NEVER,
  // Commands the agent doesn't run. One that chats, answers, or grants could approve its own changes.
  "routine.grant.add": NEVER,
  "conversation.create": NEVER,
  "conversation.send": NEVER,
  "conversation.answer": NEVER,
  "conversation.withdraw": NEVER,
  "conversation.stop": NEVER,
  "conversation.read": NEVER,
  "conversation.remove": NEVER,
  "conversation.set": NEVER,
  "conversation.rate": NEVER,
  "app.add_answer": NEVER,
  "app.summary": NEVER,
  "metric.set_wording": NEVER,
};

/** The app.set fields that change who sees or owns an app, or lock it. */
const APP_ACCESS_FIELDS = ["visibility", "groups", "owner", "locked"];

/** The kinds of draft whose publish can change who sees something. */
const SEEN_KINDS = ["cube.access", "cube.edit", "cube.review", "cube.view.edit"];

/**
 * Whether the call can change who sees something: a command the table marks so, a draft of who sees
 * a cube, of what is known of its columns, or of a cube's file, or an app setting that changes who sees or owns the app, or locks it.
 * The chat always asks the person about such a call on its own.
 */
export function changesWhoSees(name: string, input: unknown): boolean {
  if (AUTO_ALLOW_POLICY[name] === SEES) {
    return true;
  }
  const fields = fieldsOf(input);
  if (name === "draft.publish") {
    // Who sees a cube, which of its columns are personal data, and a cube's or a view's file,
    // which can change who sees a member.
    return SEEN_KINDS.includes(String(fields.get("kind")));
  }
  return name === "app.set" && APP_ACCESS_FIELDS.some((key) => fields.has(key));
}

/** Whether the call accepts failed checks, which only the person can say. */
const acceptsFailedChecks = (name: string, input: unknown): boolean =>
  name === "app.publish" && fieldsOf(input).has("acknowledge");

function hasWorkbookOp(name: string, input: unknown, kinds: readonly string[]): boolean {
  if (name !== "app.workbook.edit") {
    return false;
  }
  const ops = fieldsOf(input).get("ops");
  return (
    Array.isArray(ops) && ops.some((op: unknown) => kinds.includes(String(fieldsOf(op).get("op"))))
  );
}

/**
 * Whether the decision model may let this call run without the person's Allow. Never for an
 * external command, a command that isn't classified, or a change to who sees something.
 */
export function mayAutoAllow(command: Pick<Command, "name" | "effects">, input: unknown): boolean {
  return (
    command.effects !== "external" &&
    AUTO_ALLOW_POLICY[command.name] === JUDGE &&
    !hasWorkbookOp(command.name, input, ["addWarehouse", "deleteSheet", "deleteLines"]) &&
    !changesWhoSees(command.name, input) &&
    !acceptsFailedChecks(command.name, input)
  );
}

/** Why the write can't share a question, if it can't. */
export function batchRefusal(command: Command, input: unknown): string | undefined {
  const { name } = command;
  if (!asksFirst(command, input)) {
    return `${name} needs no permission, so run it yourself and leave it out.`;
  }
  if (name === "draft.publish" || name === "cube.join.add") {
    return `${name} can't share this question. Ask about several model drafts or joins with publish_cube_drafts, which checks each version, and about one on its own.`;
  }
  if (changesWhoSees(name, input)) {
    return `${name} can change who sees it, so the person is asked about it on its own. Run it by itself.`;
  }
  if (acceptsFailedChecks(name, input)) {
    return "Ask about publishing an app whose checks failed on its own, so the person can weigh them.";
  }
  if (hasWorkbookOp(name, input, ["addWarehouse"])) {
    return "Ask about adding a warehouse tab on its own so the person can see a sample first.";
  }
  if (!mayAutoAllow(command, input)) {
    return `${name} deletes data, changes who gets in, or reaches outside Dipper, so the person is asked about it on its own. Run it by itself, and ask about the rest together.`;
  }
  return undefined;
}
