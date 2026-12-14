// Read-only BigQuery lookup. Neither SQL nor credentials ever go through Dipper.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { LoadRun } from "../loads/run.ts";
import { runEnded } from "../loads/waiting.ts";
import { parseInstant } from "../schedule/cron.ts";
import { canEstimate } from "../sources/library.ts";
import { readLookup } from "../sources/look-up.ts";
import { sourcesOf } from "../sources/setup.ts";
import { onSource } from "../sources/table-change.ts";
import { Connection } from "../sources/schemas.ts";

const job = { job: "bigquery_estimate", entry: "estimate" } as const;
const closed = { additionalProperties: false };
const Name = Type.String({ pattern: "^[a-z][a-z0-9_]*$" });
const Scan = Type.Object(
  {
    bytes: Type.Union([
      Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
      Type.Null(),
    ]),
    accuracy: Type.Union([
      Type.Enum(["PRECISE", "LOWER_BOUND", "UPPER_BOUND", "UNKNOWN"]),
      Type.Null(),
    ]),
  },
  closed,
);
const Bound = Type.Union([
  Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}(T[0-9:.+-]+Z?)?$" }),
  Type.Null(),
]);
const Estimate = Type.Object(
  {
    connection: Name,
    table: Name,
    read: Type.Enum(["window", "snapshot"]),
    start: Bound,
    end: Bound,
    time_zone: Type.String({ pattern: "^[a-zA-Z0-9_+/-]+$" }),
    data: Scan,
    keys: Type.Union([Scan, Type.Null()]),
  },
  closed,
);
const Input = Type.Union([
  Type.Object(
    {
      connection: Connection,
      table: Name,
      start: Type.String({ description: "First instant to read, with a time zone offset." }),
      end: Type.String({ description: "Exclusive end instant, with a time zone offset." }),
    },
    closed,
  ),
  Type.Object(
    {
      run: Type.String({
        minLength: 1,
        description: "Follow this estimate run instead of starting another.",
      }),
    },
    closed,
  ),
]);

async function request(context: Context, input: Static<typeof Input>) {
  if (!(await canEstimate(sourcesOf(context)))) {
    throw new CommandError("not_set_up", "Upgrade Pipelines to estimate BigQuery reads.");
  }
  if ("run" in input) {
    return input.run;
  }
  const { connection, table, start, end } = input;
  if (parseInstant(start) >= parseInstant(end)) {
    throw new CommandError("invalid_input", "Give an end after the start.");
  }
  const { tables } = await onSource(context, { source: "bigquery", connection });
  if (!tables.names.includes(table)) {
    throw new CommandError(
      "not_found",
      "Choose a table listed on this BigQuery connection. Check source.list.",
    );
  }
  return { connection, table, start: start.trim(), end: end.trim() };
}

async function lookup(context: Context, input: Static<typeof Input>) {
  const settings = await request(context, input);
  try {
    return await readLookup(context, job, settings);
  } catch (error) {
    if (!(error instanceof CommandError) || error.code !== "upstream") {
      throw error;
    }
    throw new CommandError("upstream", "Could not read the BigQuery estimate. Check Dagster.");
  }
}

export const sourceTableEstimate = defineCommand({
  name: "source.table.estimate",
  description:
    "Estimates the bytes a configured BigQuery table would scan in one interval, for developers. Uses only dry runs. Shows the data read separately from the optional all-dates deletion check. No load starts or schedule changes.",
  guidance:
    "Give the requested start and exclusive end with UTC offsets. A snapshot reads all dates. Report the effective interval, data and deletion scans separately. A null scan means it does not apply; null bytes are unknown, not zero. Say when a number is an upper bound. Shorter windows may scan just as much. This is not an invoice or a history total. If queued, pass just run, its ID, to this command. Never start a load from this request.",
  input: Input,
  output: Type.Object({
    run: LoadRun,
    estimate: Type.Optional(Estimate),
    next: Type.Optional(Type.String()),
  }),
  role: "developer",
  mcp: "developer",
  effects: "write",
  unasked: true,
  starts: "run",
  run: async (input, context) => {
    const { run, found } = await lookup(context, input);
    if (!runEnded(run)) {
      return {
        result: {
          run,
          next: `Follow this estimate with source.table.estimate and run ${run.id}. Do not start another.`,
        },
      };
    }
    if (
      run.status !== "succeeded" ||
      !Value.Check(Estimate, found) ||
      (!("run" in input) && (found.table !== input.table || found.connection !== input.connection))
    ) {
      throw new CommandError(
        "upstream",
        `No verified BigQuery estimate from run ${run.id}. Check the table, interval and read permissions. No data loaded.`,
      );
    }
    return { result: { run, estimate: found } };
  },
});
