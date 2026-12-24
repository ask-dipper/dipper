// Runs one statistics calculation in a code run's sandbox (concept/statistics.md#runtime): a fixed
// script with the command's request as its only input. The run has no network, no key, and calls
// no command, so it reads nothing but the rows the command already fetched.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { Finished } from "../sandbox/converse.ts";
import type { Limits } from "../sandbox/limits.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { calculationTurn } from "../sandbox/turns.ts";
import { AnalysisResult, type StatisticsRequest } from "./schema.ts";

/**
 * A code run's container, for 30 seconds from when it has its turn, with no calls and room for a
 * 10,000-point table.
 */
const LIMITS: Limits = { ms: 30_000, waitMs: 0, calls: 0, bytesIn: 0, bytesOut: 32 * 1024 * 1024 };

/** Whom a calculation runs for, so it takes its turn among theirs and stops when they do. */
export interface StatisticsCaller {
  /** The person's email. */
  readonly owner: string;
  readonly signal: AbortSignal | undefined;
}

const STOPPED = "Statistics stopped: the caller canceled.";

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
  caller: StatisticsCaller,
): Promise<AnalysisResult> {
  const result = parse(await run(sandbox, body, caller));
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

async function run(sandbox: Sandbox, body: StatisticsRequest, { owner, signal }: StatisticsCaller) {
  let finished: Finished;
  try {
    finished = await calculationTurn(sandbox, owner, {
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
    throw new CommandError("upstream", signal?.aborted === true ? STOPPED : why, { cause: error });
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
