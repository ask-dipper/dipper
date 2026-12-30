// What a function would change in other tools, as its dry run asked for it: the changes in order,
// and a name for its code, so a yes counts only for that code.
import { codeName } from "../functions/code.ts";
import type { Proposed } from "../functions/schema.ts";
import type { ApiRequest, Connection } from "./schema.ts";
import { changeWords } from "./words.ts";

interface DryRun {
  /** The changes it asked for. None was sent. */
  readonly held: readonly ApiRequest[];
  readonly changing: readonly Connection[];
  readonly sources: Readonly<Record<string, string>>;
  /** Whether it stopped where the function needs a reply that isn't there yet. */
  readonly waits: boolean;
}

export const proposed = ({ held, changing, sources, waits }: DryRun): Proposed => ({
  requests: held.map(changeWords),
  tools: changing.map(({ title }) => title),
  code: codeName(sources),
  ...(waits ? { waits } : {}),
});

const LISTED = 10;

/** The list for a message, a line each. */
export function changeLines(requests: readonly string[]): string {
  const more = requests.length - LISTED;
  return [
    ...requests.slice(0, LISTED).map((each) => `- ${each}`),
    ...(more > 0 ? [`- And ${String(more)} more.`] : []),
  ].join("\n");
}
