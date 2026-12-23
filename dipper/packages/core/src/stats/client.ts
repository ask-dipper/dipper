// Runs one statistics calculation in a code run's sandbox (concept/statistics.md#runtime): a fixed
// script with the command's request as its only input. The run has no network, no key, and calls
// no command, so it reads nothing but the rows the command already fetched.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { converse, type Finished } from "../sandbox/converse.ts";
import type { Limits } from "../sandbox/limits.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { AnalysisResult, type StatisticsRequest } from "./schema.ts";

/** A code run's container, for 30 seconds, with no calls and room for a 10,000-point table. */
const LIMITS: Limits = { ms: 30_000, calls: 0, bytesIn: 0, bytesOut: 32 * 1024 * 1024 };

const STOPPED = "Statistics stopped: the caller canceled or the 30-second limit was reached.";

/** What the Python side answers for input it can't use, naming none of the rows. */
const Invalid = Type.Object({ error: Type.String() });

/** The script a calculation runs: the fixed method, with the request as JSON. */
function scriptFor(body: StatisticsRequest): string {
  // A JSON string is a Python string too, so the request goes in as one literal.
  return [
    "import dipper",
    "from dipper_data_core.statistics import answer",
    `dipper.answer(answer(${JSON.stringify(JSON.stringify(body))}))`,
  ].join("\n");
}

export async function calculate(
  sandbox: Sandbox,
  body: StatisticsRequest,
  signal: AbortSignal,
): Promise<AnalysisResult> {
  const result = parse(await run(sandbox, body, signal));
  if (Value.Check(Invalid, result)) {
    throw new CommandError(
      "invalid_input",
      "Statistics could not calculate this result. Check the selected columns and data, then try again.",
    );
  }
  if (!Value.Check(AnalysisResult, result)) {
    throw new CommandError("upstream", "Statistics returned an invalid result.");
  }
  return result;
}

async function run(sandbox: Sandbox, body: StatisticsRequest, signal: AbortSignal) {
  let finished: Finished;
  try {
    finished = await converse(sandbox, {
      code: scriptFor(body),
      signal,
      limits: LIMITS,
      // The script calls no command.
      call: async () =>
        Promise.resolve({
          ok: false,
          error: { code: "forbidden", message: "A statistics run calls no commands." },
        }),
    });
  } catch (error) {
    // A deadline, or a container that couldn't start: never the person's input.
    const why = error instanceof Error ? error.message : "Statistics could not run.";
    throw new CommandError("upstream", signal.aborted ? STOPPED : why, { cause: error });
  }
  // A traceback can quote the rows, so it isn't passed on.
  if (finished.done.error !== undefined || finished.done.answer === undefined) {
    throw new CommandError("upstream", "The statistics calculation failed.");
  }
  return finished.done.answer;
}

function parse(answer: string): unknown {
  try {
    return JSON.parse(answer);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new CommandError("upstream", "Statistics returned an invalid result.", {
        cause: error,
      });
    }
    throw error;
  }
}
