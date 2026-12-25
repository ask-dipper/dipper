// What drawing an app's components for a check reads through: each dataset once, and an expected
// failure as its message, so one component's problem doesn't stop the others.
import type { AnalysisMark, App, DatasetResult } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";

export type Loaded = { readonly result: DatasetResult } | { readonly problem: string };

export interface DrawReads {
  readonly load: (dataset: string) => Promise<Loaded>;
  readonly context: Context;
  readonly app: App;
  readonly inputs: Readonly<Record<string, unknown>>;
}

/** The mark on what a component shows when a function worked any of it out, or undefined. */
export async function analysisOf(
  names: readonly string[],
  load: DrawReads["load"],
): Promise<AnalysisMark | undefined> {
  const loaded = await Promise.all([...new Set(names)].map(load));
  const marks = loaded.flatMap((each) => ("result" in each ? (each.result.analysis ?? []) : []));
  return marks.length === 0
    ? undefined
    : { label: "Analysis", warnings: [...new Set(marks.flatMap(({ warnings }) => warnings))] };
}

/** An expected failure's message. Anything else is a bug, and is thrown on. */
export async function problemOr<T>(
  run: () => T | Promise<T>,
): Promise<T | { readonly problem: string }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CommandError) {
      return { problem: error.message };
    }
    throw error;
  }
}
