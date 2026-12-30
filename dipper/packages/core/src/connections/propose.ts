// What a function would change in other tools: the changes its run asked for, kept in order, and
// names for its code and for the list, so a yes counts only for what was shown.
import { CommandError } from "../errors.ts";
import { codeName } from "../functions/code.ts";
import type { Proposed } from "../functions/schema.ts";
import { hasContactMask } from "../privacy/mask.ts";
import type { HeldChange } from "./schema.ts";
import { changeWords, shortWords } from "./words.ts";

export function proposed(
  requests: readonly HeldChange[],
  sources: Readonly<Record<string, string>>,
): Proposed {
  return { requests: requests.map(changeWords), code: codeName(sources), seen: codeName(requests) };
}

/** Refuses to send what Dipper blanked out: the function saw [email] where a customer's address was. */
export function checkWhole(requests: readonly HeldChange[]): void {
  if (requests.some((request) => hasContactMask(JSON.stringify(request)))) {
    throw new CommandError(
      "forbidden",
      "The function would send customers' contact details, which Dipper hides from you. Someone who may see them has to run it.",
    );
  }
}

const LISTED = 10;

/** The list for a message, a line each. */
export function changeLines(requests: readonly string[]): string {
  const more = requests.length - LISTED;
  return [
    ...requests.slice(0, LISTED).map((each) => `- ${each}`),
    ...(more > 0 ? [`- And ${String(more)} more.`] : []),
  ].join("\n");
}

/** What it would change, for a message, with the start of each. */
export const proposedLines = ({ requests }: Pick<Proposed, "requests">): string =>
  changeLines(requests.map(shortWords));

interface Allowed {
  readonly name: string;
  readonly code: string;
  readonly seen?: string | undefined;
}

/** Refuses when the code, or the list where the person saw one, isn't what was allowed. */
export function checkAllowed({ name, code, seen }: Allowed, now: Proposed): void {
  const lists =
    now.requests.length === 0
      ? "It would change nothing now."
      : `It would now make these changes:\n${proposedLines(now)}`;
  if (now.code !== code) {
    throw new CommandError(
      "forbidden",
      `${name} was changed since someone allowed this, so nothing was sent. ${lists}\nLook at it again with function.run, then allow it with the new code.`,
    );
  }
  if (seen !== undefined && now.seen !== seen) {
    throw new CommandError(
      "conflict",
      `What ${name} would change is different now, so nothing was sent. ${lists}\nRun function.run again and ask about the new list.`,
    );
  }
}
