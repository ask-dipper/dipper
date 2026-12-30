// One run of a function in a fresh sandbox, given its tables: what is sent, what comes back, and the
// reuse of an equal run's result (concept/functions.md#a-run). Nothing here reads a table or an app,
// so an app's dataset can run a function too (apps/function-over.ts).
import { createHash } from "node:crypto";
import { CUSTOM_CALCULATION, nameInWords } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import { QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { parsedJson } from "../json.ts";
import { rememberedResults } from "../remembered.ts";
import { converse, type Finished, type Talk } from "../sandbox/converse.ts";
import { LIMITS, LONGER, type Limits } from "../sandbox/limits.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { inCalculationTurn, inLongPlace } from "../sandbox/turns.ts";
import { ACCEPTED, acceptedIn } from "../past-limit.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { sharedWork } from "../shared-work.ts";
import type { FunctionResult } from "./schema.ts";
import type { Bundle } from "./shared.ts";
import type { ReadTables } from "./tables.ts";

export const CODE = "from dipper_data_core.sandbox.function_run import main\nmain()\n";

/** Room for several tables of 10,000 rows. */
const BYTES_OUT = 32 * 1024 * 1024;
const READING: Limits = { ...LIMITS, bytesOut: BYTES_OUT };
/** For a function's own run, which nobody waits for. 100 MB of ordinary JSON takes under 1 GB in Python. */
const APART: Limits = {
  ...{ ...READING, ms: 10 * 60_000 },
  ...{ calls: 1000, bytesIn: 100 * 1024 * 1024 },
};
export const PURE: Limits = { ...READING, waitMs: 0, calls: 0, bytesIn: 0 };

/**
 * Whether the function takes a long place from the start: the person accepted it, and nothing that
 * runs it holds a place already, as its own run and a script do.
 */
export const takesLongPlace = (context: Context): boolean =>
  acceptedIn(context) && context.functionRun === undefined && context.surface.name !== "sandbox";

/** The limits of one that reads as it goes: its own run's, or those of whoever waits for it. */
export function readingLimits(context: Context): Limits {
  if (context.functionRun !== undefined) {
    return acceptedIn(context) ? { ...APART, ms: ACCEPTED.functionMs, calls: 10_000 } : APART;
  }
  return takesLongPlace(context) ? { ...LONGER, bytesOut: BYTES_OUT } : READING;
}

/** What the sandbox answers (dipper_data_core.sandbox.function_run.Returned). */
const Returned = Type.Object({
  summary: Type.Union([Type.String(), Type.Null()]),
  warnings: Type.Array(Type.String()),
  values: Type.Record(Type.String(), Type.Unknown()),
  tables: Type.Record(Type.String(), Type.Omit(QueryResult, ["truncated"])),
  cut: Type.Array(Type.String()),
  problem: Type.Union([Type.String(), Type.Null()]),
  waits: Type.Boolean(),
});
type Returned = Type.Static<typeof Returned>;

export const denied: Talk["call"] = async (name): Promise<Envelope> =>
  Promise.resolve({
    ok: false,
    error: {
      code: "forbidden",
      message: `This function can't run ${name}. Write dipper.query, dipper.http, dipper.mcp or dipper.call out in its source, so Dipper sees that it reads.`,
    },
  });

export function sandboxOf(context: Context): Sandbox {
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Functions");
  }
  return context.sandbox;
}

/** Fires when the run should end. */
export function signalOf({ signal, functionRun }: Context): AbortSignal | undefined {
  const signals = [signal, functionRun?.signal].filter((each) => each !== undefined);
  return signals.length === 0 ? undefined : AbortSignal.any(signals);
}

export interface Calculated {
  readonly returned: Returned;
  /** How long its container ran, also for someone who gets a result that was already there. */
  readonly ms: number;
}

/** What a run starts with (dipper_data_core.sandbox.function_run). */
export interface Given {
  readonly name: string;
  readonly tables: ReadTables["sent"];
  readonly params: Readonly<Record<string, unknown>>;
}

/** Kept for the sandbox whose Python made them. */
const results = new WeakMap<Sandbox, ReturnType<typeof keptFor>>();

function keptFor() {
  return {
    remembered: rememberedResults<Calculated>({ results: 64, size: 16 * 1024 ** 2 }),
    // Equal requests of one person take one place in their line, however many a page makes.
    shared: sharedWork<Calculated>(),
  };
}

/**
 * Runs a function that reads nothing more, or gives what an equal run returned. Everything the
 * result comes from is in the key: the source, the rows this person's own queries just returned,
 * masked as they are sent, and the arguments. So nobody gets a result from rows they can't see. The
 * day is there because a function may ask for today's date, which the container has in UTC.
 */
export async function calculated(
  context: Context,
  bundle: Bundle,
  given: Given,
): Promise<Calculated> {
  const sandbox = sandboxOf(context);
  const { email } = context.person;
  const { functionRun } = context;
  const { ms } = readingLimits(context);
  const day = context.now().toISOString().slice(0, 10);
  const source = JSON.stringify([day, ms, bundle.sources, given]);
  const key = createHash("sha256").update(source).digest("hex");
  const kept = results.get(sandbox) ?? keptFor();
  results.set(sandbox, kept);
  const compute = async (signal: AbortSignal): Promise<Calculated> => {
    const finished = await converse(sandbox, {
      code: CODE,
      functions: bundle.sources,
      given,
      call: denied,
      signal,
      limits: { ...PURE, ms },
    });
    return { returned: returnedBy(given.name, finished), ms: finished.ms };
  };
  // A run of its own already has its place (sandbox/turns.ts).
  const turn: typeof inCalculationTurn = async (owner, stop, run) => {
    if (functionRun !== undefined) {
      return run();
    }
    return takesLongPlace(context) ? inLongPlace(stop, run) : inCalculationTurn(owner, stop, run);
  };
  return kept.shared(JSON.stringify([email, key]), signalOf(context), async (signal) =>
    kept.remembered(key, signal, {
      turn: async (run) => turn(email, signal, run),
      compute,
    }),
  );
}

/** What the run returned, or why it returned nothing. */
export function returnedBy(name: string, finished: Finished): Returned {
  const { error } = finished.done;
  if (error !== undefined) {
    throw new CommandError("invalid_input", `${name} stopped with an error:\n${error}`);
  }
  const returned = answered(finished);
  if (returned.problem !== null) {
    throw new CommandError("invalid_input", returned.problem);
  }
  return returned;
}

export function answered({ done }: Finished): Returned {
  const returned = parsedJson(done.answer ?? "null");
  if (!Value.Check(Returned, returned)) {
    throw new CommandError("upstream", "The function's run returned nothing Dipper can read.");
  }
  return returned;
}

export function resultOf(
  { summary, warnings, values, tables, cut }: Returned,
  input: Pick<ReadTables, "columns" | "warnings">,
): Omit<FunctionResult, "function" | "ms"> {
  return {
    label: CUSTOM_CALCULATION,
    ...(summary === null ? {} : { summary }),
    warnings: [...warnings, ...input.warnings],
    values,
    tables: Object.fromEntries(
      Object.entries(tables).map(([name, { columns, rows }]) => [
        name,
        {
          columns: columns.map((column) => titled(column, input.columns)),
          rows,
          truncated: cut.includes(name),
        },
      ]),
    ),
  };
}

type Column = QueryResult["columns"][number];

/** A column handed back unchanged keeps its title and format. A new one's name is read as words. */
function titled(column: Column, known: ReadTables["columns"]): Column {
  const same = known.get(column.name);
  if (same !== undefined && same.type === column.type) {
    return same;
  }
  return { ...column, title: nameInWords(column.name) };
}
