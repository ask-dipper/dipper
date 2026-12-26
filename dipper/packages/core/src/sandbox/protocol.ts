// The pipe between Dipper and a code run (concept/sandbox.md#the-sandbox): one JSON message per
// line, each way, over the container's standard input and output. Dipper sends the script, then
// one reply per call; the run sends calls, then one last line saying how it went. The Python side
// is dipper_data_core.sandbox.pipe.
import { CustomCalculation } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Cell, QueryResult } from "../cube/schema.ts";
import { strict } from "../strict.ts";

/**
 * A command the script calls. The command checks its own input. With `show`, Dipper also puts its
 * own copy of a query's rows in the run's result, so the script can't change them.
 */
const RunCall = Type.Object(
  { call: Type.String(), input: Type.Unknown(), show: Type.Optional(Type.Boolean()) },
  strict,
);

/** The one table a run may return, shaped as a query's result. */
const RunTable = Type.Object(
  {
    columns: Type.Array(
      Type.Object(
        {
          name: Type.String(),
          title: Type.String(),
          type: Type.Enum(["number", "string", "time", "boolean"]),
        },
        strict,
      ),
    ),
    rows: Type.Array(Type.Record(Type.String(), Cell)),
  },
  strict,
);

/** How a run went: what it printed, its answer, and the error that stopped it, if any. */
export const RunDone = Type.Object(
  {
    printed: Type.String(),
    answer: Type.Optional(Type.String()),
    table: Type.Optional(RunTable),
    error: Type.Optional(Type.String()),
  },
  strict,
);
export type RunDone = Static<typeof RunDone>;

/** A change a script asked for that asks the person first: kept, not run, until they answer. */
export const RunAsk = Type.Object({ command: Type.String(), input: Type.Unknown() }, strict);
export type RunAsk = Static<typeof RunAsk>;

/** A call a script made that worked, for whoever started the script to act on. */
export const ScriptCall = Type.Object(
  { command: Type.String(), input: Type.Unknown(), result: Type.Unknown() },
  strict,
);
export type ScriptCall = Static<typeof ScriptCall>;

/**
 * One query a script showed: the rows as query.run returned them, kept by Dipper and never touched
 * by the script, so they stay governed.
 */
export const ShownQuery = Type.Object(
  { result: QueryResult, asOf: Type.Union([Type.String(), Type.Null()]) },
  strict,
);
export type ShownQuery = Static<typeof ShownQuery>;

/**
 * What code.run returns (concept/sandbox.md#the-sandbox). What the script printed and answered
 * isn't governed. Only the queries it showed are.
 */
export const CodeResult = Type.Object(
  {
    label: CustomCalculation,
    /** What the script printed. */
    printed: Type.String(),
    /** The script's answer, from dipper.answer. */
    answer: Type.Optional(Type.String()),
    table: Type.Optional(RunTable),
    /** Whether an AI model wrote part of what it worked with, through ai.ask. */
    ai: Type.Optional(Type.Literal(true)),
    /** The queries it showed, in order. */
    shown: Type.Optional(Type.Array(ShownQuery)),
    /** Each command the script called, in order, and whether it worked. */
    calls: Type.Array(Type.Object({ command: Type.String(), ok: Type.Boolean() }, strict)),
    /** The changes it asked for that wait for the person's answer, in the order asked. */
    asks: Type.Optional(Type.Array(RunAsk)),
    /** How long the run took, in milliseconds. */
    ms: Type.Integer({ minimum: 0 }),
  },
  strict,
);
export type CodeResult = Static<typeof CodeResult>;

/** Any line a run may write. */
export const RunLine = Type.Union([RunCall, Type.Object({ done: RunDone }, strict)]);
export type RunLine = Static<typeof RunLine>;
