// Which calls the chat may run without the person's Allow when a decision model says their own
// message asked for exactly that call (concept/commands.md, "It skips the question when the person
// already asked"). Every command that asks first is classified here, and auto-allow.test.ts checks
// the list against the registry, so a new command asks until someone decides otherwise.
import type { Command } from "./command.ts";

/** "judge": the decision model may let the call run unasked. "never": the person is always asked. */
export type AutoAllow = "judge" | "never";

const JUDGE = "judge";
const NEVER = "never";

export const AUTO_ALLOW_POLICY: Readonly<Record<string, AutoAllow>> = {
  // The model: publishes, changes, and removals, each refused while something still uses it.
  "draft.publish": JUDGE,
  "draft.discard": JUDGE,
  "metric.remove": JUDGE,
  "segment.remove": JUDGE,
  "cube.remove": JUDGE,
  "cube.join.add": JUDGE,
  "cube.join.remove": JUDGE,
  "dimension.remove": JUDGE,
  "cube.change": JUDGE,
  "model.rename": JUDGE,
  "cube.view.remove": JUDGE,
  "term.publish": JUDGE,
  "term.remove": JUDGE,
  "event.publish": JUDGE,
  "event.remove": JUDGE,
  "context.publish": JUDGE,
  "skill.publish": JUDGE,
  "skill.remove": JUDGE,
  // Apps, hubs, pins, and Home.
  "app.set": JUDGE,
  "app.discard": JUDGE,
  "app.publish": JUDGE,
  "app.restore_version": JUDGE,
  "hub.save": JUDGE,
  "hub.remove": JUDGE,
  "pin.add": JUDGE,
  "pin.remove": JUDGE,
  "home.set": JUDGE,
  "home.mirror.refresh": JUDGE,
  // Loads and sources, where nothing in the warehouse is deleted.
  "load.start": JUDGE,
  "load.schedule": JUDGE,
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
  "dbt.seed.remove": NEVER,
  "load.history.trim.apply": NEVER,
  "load.history.trim.rebuild": NEVER,
  "source.remove": NEVER,
  "source.data.remove": NEVER,
  "source.table.data.remove": NEVER,
  // Who gets in, and with what.
  "access.edit": NEVER,
  "access.person.invite": NEVER,
  "token.create": NEVER,
  "token.revoke": NEVER,
  "source.key.set": NEVER,
  "source.key.remove": NEVER,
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
  // Commands the agent doesn't run.
  "app.add_answer": NEVER,
  "metric.set_wording": NEVER,
};

/** The app.set fields that change who sees or owns an app, or lock it. */
const APP_ACCESS_FIELDS = ["visibility", "groups", "owner", "locked"];

/** The input's fields and their values. None when it isn't an object. */
const entriesOf = (input: unknown): [string, unknown][] =>
  typeof input === "object" && input !== null ? Object.entries(input) : [];

/** Whether the input makes an otherwise judged call a change to who sees something. */
function changesAccess(name: string, input: unknown): boolean {
  const fields = entriesOf(input);
  if (name === "draft.publish") {
    // Who sees a cube, and a cube's file, which can narrow who sees a member.
    return fields.some(
      ([key, value]) => key === "kind" && (value === "cube.access" || value === "cube.edit"),
    );
  }
  return name === "app.set" && fields.some(([key]) => APP_ACCESS_FIELDS.includes(key));
}

/**
 * Whether the decision model may let this call run without the person's Allow. Never for an
 * external command, a command that isn't classified, or a change to who sees something.
 */
export function mayAutoAllow(command: Pick<Command, "name" | "effects">, input: unknown): boolean {
  return (
    command.effects !== "external" &&
    AUTO_ALLOW_POLICY[command.name] === JUDGE &&
    !changesAccess(command.name, input)
  );
}
