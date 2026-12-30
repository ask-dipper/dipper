// Which calls ask the person before they run: a write that takes effect straight away, and an
// external command, which sends something outside this Dipper (concept/commands.md). The in-app
// agent asks before each, and a code run collects them for one question after it ends
// (concept/sandbox.md).
import type { Command } from "./command.ts";
import { fieldsOf } from "./json.ts";

/** The commands that put an earlier version into a draft. */
const RESTORES = new Set(["app.restore_version", "metric.restore_version"]);

/**
 * Whether the call throws away the draft's changes, other editors' included, as app.discard does:
 * a restore with replace true (concept/edit-lifecycle.md, "Restore asks first").
 */
export function restoresOverDraft(name: string, input: unknown): boolean {
  return RESTORES.has(name) && fieldsOf(input).get("replace") === true;
}

/** Whether the call only turns off what Dipper keeps about the person, which is theirs to stop. */
function onlyStopsRemembering(name: string, input: unknown): boolean {
  return (
    name === "discovery.consent.set" &&
    [...fieldsOf(input).values()].every((switchedOn) => switchedOn === false)
  );
}

/**
 * Whether running the command with this input asks the person first. An external command always
 * does, since what it sends can't be taken back. A write to a draft doesn't: the person reviews
 * the draft before publishing it (concept/agent-runtime.md, "Writes go to drafts"). Publishing and
 * discarding still ask.
 */
export function asksFirst(
  command: Pick<Command, "name" | "effects" | "draft" | "unasked">,
  input: unknown,
): boolean {
  if (command.effects === "external") {
    return true;
  }
  // A write that does nothing to ask about, such as code.run or ai.ask, runs unasked.
  if (
    command.effects !== "write" ||
    command.unasked === true ||
    onlyStopsRemembering(command.name, input)
  ) {
    return false;
  }
  return command.draft !== true || restoresOverDraft(command.name, input);
}
