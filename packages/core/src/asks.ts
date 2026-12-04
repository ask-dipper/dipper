// Which calls ask the person before they run: a write that takes effect straight away, and an
// external command, which sends something outside this Dipper (concept/commands.md). The in-app
// agent asks before each, and a code run collects them for one question after it ends
// (concept/sandbox.md).
import type { Command } from "./command.ts";

/** The input's fields and their values. None when it isn't an object. */
const entriesOf = (input: unknown): [string, unknown][] =>
  typeof input === "object" && input !== null ? Object.entries(input) : [];

/**
 * Whether the call throws away the draft's changes, other editors' included, as app.discard does:
 * a restore with replace true (concept/edit-lifecycle.md, "Restore asks first").
 */
function discardsDraft(name: string, input: unknown): boolean {
  return (
    name === "app.restore_version" &&
    entriesOf(input).some(([key, value]) => key === "replace" && value === true)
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
  // A write that does nothing that would ask, such as code.run, runs unasked.
  if (command.effects !== "write" || command.unasked === true) {
    return false;
  }
  return command.draft !== true || discardsDraft(command.name, input);
}
