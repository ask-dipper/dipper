// Which calls the chat may run without the person's Allow when a decision model says their own
// message asked for exactly that call (concept/commands.md, "It skips the question when the person
// already asked"). A command that isn't listed always asks, so a new one does until someone adds it.
// Never list one that deletes warehouse data, changes who gets in or what an AI model may read,
// reaches outside Dipper, or could approve the agent's own changes.
import { asksFirst } from "./asks.ts";
import type { Command } from "./command.ts";
import { fieldsOf } from "./json.ts";
import { presetChanges } from "./loads/calendar.ts";

/**
 * "judge": the decision model may let the call run unasked. "sees": the person is always asked,
 * since the call carries who sees what it publishes.
 */
type AutoAllow = "judge" | "sees";

const JUDGE = "judge";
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
  "app.component.unshare": JUDGE,
  // Apps, hubs, pins, and Home.
  "app.set": JUDGE,
  "app.folder.rename": JUDGE,
  "app.workbook.create": JUDGE,
  "app.workbook.edit": JUDGE,
  "app.discard": JUDGE,
  "app.publish": JUDGE,
  "app.restore_version": JUDGE,
  "hub.save": JUDGE,
  "hub.remove": JUDGE,
  "pin.add": JUDGE,
  "pin.remove": JUDGE,
  "home.set": JUDGE,
  "home.layout.edit": JUDGE,
  "home.starter.set": JUDGE,
  "home.mirror.refresh": JUDGE,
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
  "source.set": JUDGE,
  "source.pipe.remove": JUDGE,
  // Pausing an alert stops its emails, and removing one deletes only the alert.
  "alert.pause": JUDGE,
  "alert.remove": JUDGE,
  // The person's own name.
  "person.name.set": JUDGE,
  // Who sees what: an event's or a skill's groups come with its text, and leaving them out opens it
  // to everyone, so whether the groups change or not, the person is asked.
  "event.publish": SEES,
  "skill.publish": SEES,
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

/** Whether the call sets more than how often or when loads run, such as a pause or an undo. */
const changesCalendar = (name: string, input: unknown): boolean =>
  name === "load.schedule.apply" && presetChanges(input).length === 0;

/** Whether the call only gives a source its first schedule, which arrives off. */
export function givesOnlySchedule(input: unknown): boolean {
  const settings = [...fieldsOf(fieldsOf(input).get("settings")).keys()];
  return settings.length === 1 && settings[0] === "schedule";
}

const changesSource = (name: string, input: unknown): boolean =>
  name === "source.set" && !givesOnlySchedule(input);

/** Whether the call accepts failed checks, which only the person can say. */
const acceptsFailedChecks = (name: string, input: unknown): boolean =>
  name === "app.publish" && fieldsOf(input).has("acknowledge");

/** Whether a list of ops, such as the input's `ops`, holds one of these kinds. */
const hasOp = (ops: unknown, kinds: readonly string[]): boolean =>
  Array.isArray(ops) && ops.some((op: unknown) => kinds.includes(String(fieldsOf(op).get("op"))));

const hasWorkbookOp = (name: string, input: unknown, kinds: readonly string[]): boolean =>
  name === "app.workbook.edit" && hasOp(fieldsOf(input).get("ops"), kinds);

/** Whether the call replaces the person's whole Home, notes included, which can't be undone. */
const startsHomeOver = (name: string, input: unknown): boolean =>
  name === "home.layout.edit" && hasOp(fieldsOf(input).get("changes"), ["reset"]);

/**
 * Whether the decision model may let this call run without the person's Allow. Never for an
 * external command, a command that isn't listed, or a change to who sees something.
 */
export function mayAutoAllow(command: Pick<Command, "name" | "effects">, input: unknown): boolean {
  return (
    command.effects !== "external" &&
    AUTO_ALLOW_POLICY[command.name] === JUDGE &&
    !hasWorkbookOp(command.name, input, ["addWarehouse", "deleteSheet", "deleteLines"]) &&
    !startsHomeOver(command.name, input) &&
    !changesWhoSees(command.name, input) &&
    !changesCalendar(command.name, input) &&
    !changesSource(command.name, input) &&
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
