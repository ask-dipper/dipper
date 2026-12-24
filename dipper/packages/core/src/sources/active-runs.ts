// A source also owns jobs such as history. A pipe or a table targets exactly one load.
import type { Context } from "../command.ts";

type Target = { readonly load: string } | { readonly jobs: (job: string) => boolean };

/** Why an in-flight run prevents removal, alongside any model or snapshot readers. */
export async function activeRunReasons(context: Context, target: Target): Promise<string[]> {
  if (context.runs === undefined) {
    return [];
  }
  const { runs } = await context.runs.active(context.signal);
  const matching = runs
    .filter(({ job }) => ("load" in target ? job === target.load : target.jobs(job)))
    .map(({ id, job, status }) => `${id} (${job}, ${status})`);
  if (matching.length === 0) {
    return [];
  }
  const subject = "load" in target ? "load" : "jobs";
  return [
    `Runs of its ${subject} are queued or running: ${matching.join(", ")}. run.cancel stops them, or they end by themselves.`,
  ];
}
