// Runs a saved function once in a fresh sandbox (concept/functions.md#a-run). Dipper reads its
// tables first, as the person, and sends them with its source. One that reads nothing more runs with
// no way to call Dipper, and its result is kept for the next equal run. One that does is run each time,
// and only function.apply lets it change another tool.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { converse, type Talk } from "../sandbox/converse.ts";
import type { Limits } from "../sandbox/limits.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { calculationTurn, scriptTurn } from "../sandbox/turns.ts";
import { within } from "../upstream.ts";
import { wrongCall } from "./arguments.ts";
import {
  answered,
  calculated,
  CHANGING,
  CODE,
  denied,
  PURE,
  READING,
  resultOf,
  returnedBy,
  ROUTINE,
  sandboxOf,
  signalOf,
  type Calculated,
  type Given,
} from "./calculate.ts";
import { checkCode, codeName } from "./code.ts";
import type { FunctionResult, FunctionRunInput } from "./schema.ts";
import { wholeBundle, type Bundle, type Find } from "./shared.ts";
import { readTables } from "./tables.ts";

/** How long reading the tables may take in all. */
const READ_MS = 30_000;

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

interface Ran {
  readonly result: FunctionResult;
  readonly asOf: string | null;
  /** How current the tables it was given are, whatever else it read. */
  readonly tablesAsOf: string | null;
  /** Whether a dry run stopped where the function needs the reply to a change. */
  readonly waits: boolean;
  /** The source of it and of each function it uses, by name. */
  readonly sources: Bundle["sources"];
}

/**
 * Runs the function. `find` looks up it and each one it uses, an app's own among them. `readsFor`
 * answers the commands of one that reads through them.
 */
export async function runFunction(
  context: Context,
  { name, tables = {}, params = {}, code }: Omit<FunctionRunInput, "draft">,
  {
    find,
    readsFor,
    beforeChanges,
  }: {
    readonly find: Find;
    readonly readsFor: (name: string, bundle: Bundle) => Promise<Talk["call"]>;
    /** Set for a run that makes changes. Refuses one that shouldn't, before its code starts. */
    readonly beforeChanges?: ((tablesAsOf: string | null) => void) | undefined;
  },
): Promise<Ran> {
  // Refused before any table is read.
  const sandbox = sandboxOf(context);
  const found = await find(name);
  const wrong = wrongCall(found.source, tables, params);
  if (wrong !== undefined) {
    throw new CommandError("invalid_input", `${name} can't take that. ${wrong}`);
  }
  const bundle = await wholeBundle(find, found);
  checkCode(name, code, bundle.sources);
  const call = bundle.reads ? await readsFor(name, bundle) : undefined;
  // One deadline for every table, rather than one each.
  const input = await readTables(
    { ...context, signal: within(READ_MS, signalOf(context)) },
    tables,
  );
  beforeChanges?.(input.asOf);
  const given = { name, tables: input.sent, params };
  const limits = beforeChanges === undefined ? READING : CHANGING;
  const { returned, ms } =
    call === undefined
      ? await calculated(context, bundle, given)
      : await reading({ context, sandbox, bundle, given, call, limits });
  return {
    result: {
      ...resultOf(returned, input),
      function: name,
      ...(found.draftVersion === undefined ? {} : { draft: true, code: codeName(bundle.sources) }),
      ms,
    },
    // What a function reads for itself has no known time.
    asOf: bundle.reads ? null : input.asOf,
    tablesAsOf: input.asOf,
    waits: returned.waits,
    sources: bundle.sources,
  };
}

/** Runs a function that reads more for itself. Nobody else can be given what it read. */
async function reading({
  context,
  sandbox,
  bundle,
  given,
  call,
  limits,
}: {
  readonly context: Context;
  readonly sandbox: Sandbox;
  readonly bundle: Bundle;
  readonly given: Given;
  readonly call: Talk["call"];
  readonly limits: Limits;
}): Promise<Calculated> {
  const talk = {
    code: CODE,
    functions: bundle.sources,
    given,
    call,
    signal: signalOf(context),
    limits: context.routineRun === undefined ? limits : ROUTINE,
  };
  // A routine's run already has its place (sandbox/turns.ts).
  const finished = await (context.routineRun === undefined
    ? scriptTurn(sandbox, context.person.email, talk)
    : converse(sandbox, talk));
  return { returned: returnedBy(given.name, finished), ms: finished.ms };
}
