// source.table.empty.*: a person confirms that a source has really emptied one table, so its rows
// can go. Dipper Connectors' source_table_empty job checks the source again and deletes them.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { EMPTY_JOB, EMPTY_REPORT_STEP } from "../loads/drop-runner.ts";
import { actor } from "../loads/guard.ts";
import type { LoadRun } from "../loads/run.ts";
import { type EmptiedTable, labelled } from "../loads/emptied.ts";
import { EmptyPreview, EmptyStatus } from "../loads/table-empty.ts";
import { Connection } from "../sources/schemas.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const REVIEW_MS = 15 * 60_000;

const place = {
  source: Type.String({ description: "The source's name, as source.list gives it." }),
  connection: Type.Optional(Connection),
  table: Type.String({
    description: "The raw table to confirm as empty, such as discounts: never its keys table.",
  }),
};

const labelOf = ({ source, connection }: Pick<EmptiedTable, "source" | "connection">): string =>
  connection === undefined ? source : `${source}.${connection}`;

/** What the job reported once it ran. */
const Report = Type.Object({
  source: Type.String(),
  table: Type.String(),
  mode: Type.Enum(["preview", "apply"]),
});

async function start(
  context: Context,
  settings: Readonly<Record<string, string>>,
): Promise<LoadRun> {
  const drops = required(
    context.drops,
    `There is no Dagster here to start ${EMPTY_JOB}. Set DIPPER_DAGSTER_URL.`,
  );
  return drops.startEmpty(settings, actor(context), context.signal);
}

function countsIn(details: Readonly<Record<string, string>>): Record<string, number> {
  const prefix = "removed:";
  return Object.fromEntries(
    Object.entries(details).flatMap(([name, count]) =>
      name.startsWith(prefix) && /^\d+$/u.test(count)
        ? [[name.slice(prefix.length), Number(count)] as const]
        : [],
    ),
  );
}

async function statusOf(context: Context, id: string): Promise<EmptyStatus> {
  const run = await context.runs?.get(id, context.signal);
  if (run?.job !== EMPTY_JOB) {
    throw new CommandError("not_found", `Dagster has no ${EMPTY_JOB} run with that ID.`);
  }
  const details = run.reported?.find(({ step }) => step === EMPTY_REPORT_STEP)?.details;
  if (run.status !== "succeeded" || !Value.Check(Report, details)) {
    return { run, rows: {} };
  }
  const rows = countsIn(details);
  const { source, table, mode } = details;
  const total = Object.values(rows).reduce((sum, count) => sum + count, 0);
  return { run, ...labelled(source), table, mode, rows, total };
}

export const sourceTableEmptyPreview = defineCommand({
  name: "source.table.empty.preview",
  description:
    "Counts the rows that would go if a person confirms that a source has really emptied one table, for developers. It deletes nothing. A load that lists a table's keys refuses to delete every row when the listing is empty, since a wrong account looks the same. This starts Dipper Connectors' source_table_empty job, which refuses a table with no such listing and a listing that isn't empty. run.wait waits for it, and source.table.empty.status then reads the counts.",
  guidance:
    "Use when a load failed because a key listing could remove all eligible rows, once a developer says the table may really be empty. Take the source, connection and table from run.get's failure.emptied. First ask them to check in the source that it is the right account and the table is empty there. Where Dipper Connectors lacks the job, say so and that it must be upgraded: never work around it.",
  input: Type.Object(place, { additionalProperties: false }),
  output: EmptyPreview,
  effects: "write",
  starts: "run",
  unasked: true,
  ...FOR_DEVELOPERS,
  run: async (at, context) => {
    const run = await start(context, { source: labelOf(at), table: at.table, mode: "preview" });
    return { result: { ...at, run } };
  },
});

const ApplyInput = Type.Object(
  {
    ...place,
    preview: Type.String({ description: "The preview run's ID, from the last 15 minutes." }),
    rows: Type.Integer({
      minimum: 0,
      description: "The total source.table.empty.status gave for that preview.",
    }),
  },
  { additionalProperties: false },
);

/** Whether the run ended within the time a review stands. */
function recent(context: Context, { endedAt = "" }: EmptyStatus["run"]): boolean {
  const age = context.now().getTime() - Date.parse(endedAt);
  return age >= 0 && age <= REVIEW_MS;
}

/** Refuses unless this person reviewed this table's rows, just now. */
async function reviewed(context: Context, ask: Static<typeof ApplyInput>): Promise<void> {
  const seen = await statusOf(context, ask.preview);
  if (seen.total === undefined) {
    throw new CommandError(
      "conflict",
      seen.run.reason ?? "Wait for the preview to finish and report its rows.",
    );
  }
  const same =
    seen.source === ask.source && seen.connection === ask.connection && seen.table === ask.table;
  const mine = seen.run.startedBy === context.person.email && seen.mode === "preview";
  if (!same || !mine || !recent(context, seen.run)) {
    throw new CommandError(
      "conflict",
      "Use a preview you ran in the last 15 minutes for this source and table.",
    );
  }
  if (seen.total !== ask.rows) {
    throw new CommandError(
      "conflict",
      `The preview counted ${String(seen.total)} rows, not ${String(ask.rows)}. Review it again.`,
    );
  }
}

export const sourceTableEmptyApply = defineCommand({
  name: "source.table.empty.apply",
  description:
    "Confirms that a source has really emptied one table and deletes its rows, for developers. It can't be undone. It takes a preview you ran in the last 15 minutes and the rows it counted. Dipper Connectors' source_table_empty job reads the source again first, and deletes nothing if the source lists a row again or the counts changed. The table itself and the source's other tables stay.",
  guidance:
    "Ask explicitly first, naming the source, the table and how many rows would go, and say it can't be undone. Wait for the run. If it fails, is canceled or reports no rows, say nothing was deleted only when its reason does. Otherwise say rows may have been deleted, and run a new preview to see what's left. Once it succeeds, start the source's load: reports keep the old rows until that load and its build succeed.",
  input: ApplyInput,
  output: Type.Object({
    ...EmptyPreview.properties,
    next: Type.String({ description: "What is left to do, in words." }),
  }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async (ask, context) => {
    await reviewed(context, ask);
    const { preview, rows: _rows, ...at } = ask;
    const run = await start(context, {
      source: labelOf(at),
      table: at.table,
      mode: "apply",
      preview_run_id: preview,
    });
    const next =
      "Once the run succeeds, start the source's load again. Reports keep the old rows until that load and the build after it succeed. If the run fails, is canceled or reports no rows, some may have been deleted unless its reason says nothing was: run a new preview to see what's left.";
    return { result: { ...at, run, next } };
  },
});

export const sourceTableEmptyStatus = defineCommand({
  name: "source.table.empty.status",
  description:
    "Reads a preview or a deletion of an emptied table, for developers: its status, and once it has succeeded the source, the table and the rows it counted or deleted, by table and in all.",
  guidance: "Read the preview's total before you ask the person to confirm.",
  input: Type.Object(
    { run: Type.String({ description: "The run's ID, from the preview or the apply." }) },
    { additionalProperties: false },
  ),
  output: EmptyStatus,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async ({ run }, context) => ({ result: await statusOf(context, run) }),
});
