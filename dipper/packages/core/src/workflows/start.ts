// What a run of a workflow is given: its whole text and that of each one it runs, as they are now,
// once nothing in them is wrong.
import type { CallContext } from "../calls/caller.ts";
import { CommandError } from "../errors.ts";
import { problemsGiven, withDefaults, type Around } from "./check.ts";
import { mistakesIn, withInner } from "./files.ts";
import type { Given } from "./schema.ts";
import type { WorkflowWork } from "./steps.ts";

interface Wanted {
  readonly name: string;
  readonly given: Readonly<Record<string, Given>>;
  readonly owner: string;
  /** Whether its owner is told in Inbox when it stops, since nothing else would tell them. */
  readonly tells: boolean;
}

export async function workFor<C extends CallContext>(
  around: Around<C>,
  { name, given, owner, tells }: Wanted,
): Promise<WorkflowWork> {
  const flows = await withInner(name, around.find);
  const wrong = await Promise.all(
    Object.entries(flows).map(async ([each, flow]) => mistakesIn({ name: each, ...flow }, around)),
  );
  const flow = flows[name];
  const problems = [...(flow === undefined ? [] : problemsGiven(flow, given)), ...wrong.flat()];
  if (flow === undefined || problems.length > 0) {
    throw new CommandError("invalid_input", `${name} can't run. ${problems.join(" ")}`);
  }
  return { owner, name, flows, given: withDefaults(flow, given), tells };
}
