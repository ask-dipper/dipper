// What a function would change in other tools, as its dry run asked for it: the changes in order,
// and a name for its code, so a yes counts only for that code.
import { listed } from "@dipper/contracts";
import { codeName } from "../functions/code.ts";
import type { Proposed } from "../functions/schema.ts";
import type { WantedChange } from "./wanted.ts";
import { shortWords } from "./words.ts";

/** The tools a function names in its source, by title. */
export interface Reached {
  /** Those it can change: the connections that make changes, and every MCP server. */
  readonly changing: readonly string[];
  readonly all: readonly string[];
  /** Whether it reads any of them with the sign-in of whoever runs it. */
  readonly asYou: boolean;
}

/** That what it reads in one tool may end up in another, for whoever allows it. */
function passesOn({ all, asYou }: Omit<Reached, "changing">): string | undefined {
  if (all.length < 2) {
    return undefined;
  }
  const reads = asYou ? "your sign-in can read" : "it reads";
  return `It uses ${listed(all)}, and can pass what ${reads} in one to the other${all.length > 2 ? "s" : ""}.`;
}

interface DryRun {
  /** The changes it asked for. None was sent. */
  readonly held: readonly Pick<WantedChange<unknown>, "words">[];
  readonly reach: Reached;
  readonly sources: Readonly<Record<string, string>>;
  /** Whether it stopped where the function needs a reply that isn't there yet. */
  readonly waits: boolean;
}

export function proposed({ held, reach, sources, waits }: DryRun): Proposed {
  const passes = passesOn(reach);
  return {
    requests: held.map(({ words }) => words),
    tools: [...reach.changing],
    ...(passes === undefined ? {} : { passes }),
    code: codeName(sources),
    ...(waits ? { waits } : {}),
  };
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
