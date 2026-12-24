// What Dipper's chat does after a command beyond giving the agent its result, such as opening a new
// app's draft or drawing a preview, and how a script keeps it (concept/sandbox.md). The chat's own
// tables of these steps take only the names listed here, so a new one has to say which it is.
import type { Command } from "./command.ts";

/**
 * "alone" for a command that exists to show the person something: a chat script refuses it, so the
 * agent calls it by name. "carried" for one a script may run: Dipper hands its result to the chat,
 * which then does what it does after a call of its own.
 */
type InScript = "alone" | "carried";

export const CHAT_STEPS = {
  "answer.show": "alone",
  "draft.preview": "alone",
  "source.key.form": "alone",
  "view.open": "alone",
  "view.screenshot": "alone",
  "view.set": "alone",
  "stats.anomaly": "carried",
  "stats.cluster": "carried",
  "stats.compare": "carried",
  "stats.correlate": "carried",
  "stats.drivers": "carried",
  "stats.trend": "carried",
  "app.copy": "carried",
  "app.create": "carried",
  "app.custom.create": "carried",
  "app.custom.edit": "carried",
  "app.edit": "carried",
  // It asks first, so a script lists it and the chat opens it once the person allows it.
  "app.workbook.create": "carried",
} as const satisfies Readonly<Record<string, InScript>>;

/** A command the chat follows with a step of its own. */
export type ChatStep = keyof typeof CHAT_STEPS;

const steps = new Map<string, InScript>(Object.entries(CHAT_STEPS));

/** Whether a chat script refuses the command, since the person wouldn't see what it shows. */
export const runsAlone = (name: string): boolean => steps.get(name) === "alone";

/** Whether the chat reads the command's result after a script, to show it or follow its run. */
export const carriesResult = ({ name, starts }: Pick<Command, "name" | "starts">): boolean =>
  starts === "run" || steps.get(name) === "carried";

/** Whether the chat does something after the command beyond giving the agent its result. */
export const hasChatStep = ({ name, starts }: Pick<Command, "name" | "starts">): boolean =>
  starts === "run" || steps.has(name);
