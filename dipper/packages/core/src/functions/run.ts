// Runs a saved function once in a fresh sandbox (concept/functions.md#a-run). Dipper reads its
// tables first, as the person, and sends them with its source. One that reads nothing more runs with
// no way to call Dipper. One that does may only read.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { Envelope } from "../kernel/command.ts";
import { QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { parsedJson } from "../json.ts";
import type { Finished, Talk } from "../sandbox/converse.ts";
import { LIMITS, type Limits } from "../sandbox/limits.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { calculationTurn, scriptTurn } from "../sandbox/turns.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { within } from "../upstream.ts";
import { wrongCall } from "./arguments.ts";
import { bundleOf, findFunction, type Bundle } from "./library.ts";
import type { FunctionResult, FunctionRunInput } from "./schema.ts";
import { readTables, type ReadTables } from "./tables.ts";

/** How long reading the tables may take in all. */
const READ_MS = 30_000;

const CODE = "from dipper_data_core.sandbox.function_run import main\nmain()\n";

/** Room for several tables of 10,000 rows. */
const BYTES_OUT = 32 * 1024 * 1024;
const READING: Limits = { ...LIMITS, bytesOut: BYTES_OUT };
const PURE: Limits = { ...READING, waitMs: 0, calls: 0, bytesIn: 0 };

/** What the sandbox answers (dipper_data_core.sandbox.function_run.Returned). */
const Returned = Type.Object({
  summary: Type.Union([Type.String(), Type.Null()]),
  warnings: Type.Array(Type.String()),
  values: Type.Record(Type.String(), Type.Unknown()),
  tables: Type.Record(Type.String(), Type.Omit(QueryResult, ["truncated"])),
  cut: Type.Array(Type.String()),
  problem: Type.Union([Type.String(), Type.Null()]),
});
type Returned = Type.Static<typeof Returned>;

const denied: Talk["call"] = async (name): Promise<Envelope> =>
  Promise.resolve({
    ok: false,
    error: {
      code: "forbidden",
      message: `This function can't run ${name}. Write dipper.query or dipper.call out in its source, so Dipper sees that it reads.`,
    },
  });

/** Loads the function's file in the sandbox without running it, and says what is wrong with it. */
export async function checkFunction(
  context: Context,
  name: string,
  bundle: Bundle,
): Promise<string | undefined> {
  const finished = await calculationTurn(sandboxOf(context), context.person.email, {
    code: CODE,
    functions: bundle.sources,
    given: { name, check: true },
    call: denied,
    signal: context.signal,
    limits: PURE,
  });
  return finished.done.error ?? answered(finished).problem ?? undefined;
}

function sandboxOf(context: Context): Sandbox {
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Functions");
  }
  return context.sandbox;
}

/** Runs the function. `readsFor` answers the commands of one that reads through them. */
export async function runFunction(
  context: Context,
  { name, tables = {}, params = {}, draft = false }: FunctionRunInput,
  readsFor: (name: string) => Talk["call"],
): Promise<{ result: FunctionResult; asOf: string | null }> {
  const sandbox = sandboxOf(context);
  const found = await findFunction(context, name, draft);
  const wrong = wrongCall(found.source, tables, params);
  if (wrong !== undefined) {
    throw new CommandError("invalid_input", `${name} can't take that. ${wrong}`);
  }
  const bundle = await bundleOf(context, found, draft);
  const call = bundle.reads ? readsFor(name) : denied;
  // One deadline for every table, rather than one each.
  const input = await readTables({ ...context, signal: within(READ_MS, context.signal) }, tables);
  const turn = bundle.reads ? scriptTurn : calculationTurn;
  const finished = await turn(sandbox, context.person.email, {
    code: CODE,
    functions: bundle.sources,
    given: { name, tables: input.sent, params },
    call,
    signal: context.signal,
    limits: bundle.reads ? READING : PURE,
  });
  const returned = returnedBy(name, finished);
  return {
    result: {
      ...resultOf(returned, input),
      function: name,
      ...(found.draftVersion === undefined ? {} : { draft: true }),
      ms: finished.ms,
    },
    // What a function reads for itself has no known time.
    asOf: bundle.reads ? null : input.asOf,
  };
}

/** What the run returned, or why it returned nothing. */
function returnedBy(name: string, finished: Finished): Returned {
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

function answered({ done }: Finished): Returned {
  const returned = parsedJson(done.answer ?? "null");
  if (!Value.Check(Returned, returned)) {
    throw new CommandError("upstream", "The function's run returned nothing Dipper can read.");
  }
  return returned;
}

function resultOf(
  { summary, warnings, values, tables, cut }: Returned,
  input: ReadTables,
): Omit<FunctionResult, "function" | "ms"> {
  return {
    label: "Analysis",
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
  const words = column.name.replaceAll("_", " ");
  return { ...column, title: words.slice(0, 1).toUpperCase() + words.slice(1) };
}
