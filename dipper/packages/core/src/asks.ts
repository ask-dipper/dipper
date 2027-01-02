// Which calls ask the person before they run: a write that takes effect straight away, and an
// external command, which sends something outside this Dipper (concept/commands.md). The in-app
// agent asks before each, and a code run collects them for one question after it ends
// (concept/sandbox.md).
import type { Command } from "./command.ts";
import { fieldsOf } from "./json.ts";

/**
 * Whether the call throws away the draft's changes, other editors' included, as draft.discard does:
 * a restore with replace true (concept/edit-lifecycle.md, "Restore asks first").
 */
export const restoresOverDraft = (name: string, input: unknown): boolean =>
  name === "version.restore" && fieldsOf(input).get("replace") === true;

/** A hub has no draft, so restoring one takes effect straight away. */
const restoresHub = (name: string, input: unknown): boolean =>
  name === "version.restore" && fieldsOf(input).get("kind") === "hub";

/**
 * Whether running the command with this input asks the person first. An external command always
 * does, since what it sends can't be taken back. A write to a draft doesn't: the person reviews
 * the draft before publishing it (concept/agent-runtime.md, "Writes go to drafts"). Nor does making
 * or editing a slide deck, which is live but can be restored from its history. Publishing and
 * discarding still ask, and so does sharing, locking, archiving or deleting a deck.
 */
export function asksFirst(
  command: Pick<Command, "name" | "effects" | "draft" | "unasked">,
  input: unknown,
): boolean {
  if (command.effects === "external") {
    return true;
  }
  // A write that does nothing to ask about, such as code.run or ai.ask, runs unasked.
  if (command.effects !== "write" || command.unasked === true) {
    return false;
  }
  return (
    command.draft !== true ||
    restoresOverDraft(command.name, input) ||
    restoresHub(command.name, input)
  );
}

/**
 * Whether the chat asks the person before the call. It asks what asksFirst says, but for a reply on
 * a deck's comment that names nobody: its writer can delete it, and it goes to nobody's Inbox. A
 * routine, a script and a turn a message started go by asksFirst alone.
 */
export const chatAsksFirst = (command: Parameters<typeof asksFirst>[0], input: unknown): boolean =>
  asksFirst(command, input) &&
  (command.name !== "app.slides.comments.reply" ||
    String(fieldsOf(input).get("text")).includes("@"));
