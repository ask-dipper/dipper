// What drawing an app's components for a check reads through: each dataset once, and an expected
// failure as its message, so one component's problem doesn't stop the others.
import type { App, DatasetResult } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";

export type Loaded = { readonly result: DatasetResult } | { readonly problem: string };

export interface DrawReads {
  readonly load: (dataset: string) => Promise<Loaded>;
  readonly context: Context;
  readonly app: App;
  readonly inputs: Readonly<Record<string, unknown>>;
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
