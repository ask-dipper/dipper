// A person's confirmation that one source table is really empty, as Dipper Connectors' job reports
// it. Browser code imports this module too.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { LoadRun } from "./run.ts";
import { OneRun } from "./run-reader.ts";

/** One table of a source, or of one of its connections. */
export const EmptiedTable = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Type.String()),
  table: Type.String(),
});

export const EmptyPreview = Type.Object({ ...EmptiedTable.properties, run: LoadRun });

export const EmptyStatus = Type.Object({
  run: OneRun,
  ...Type.Partial(EmptiedTable).properties,
  mode: Type.Optional(Type.Enum(["preview", "apply"])),
  rows: Type.Record(Type.String(), Type.Integer({ minimum: 0 }), {
    description: "The rows a preview would delete, or an apply deleted, by table.",
  }),
  total: Type.Optional(
    Type.Integer({
      minimum: 0,
      description: "All of those rows, nested tables included. Unset until the run has succeeded.",
    }),
  ),
});

export type EmptiedTable = Static<typeof EmptiedTable>;
export type EmptyPreview = Static<typeof EmptyPreview>;
export type EmptyStatus = Static<typeof EmptyStatus>;

/** How a load says it refused because a table's key listing was empty. */
const Refused = Type.Object({
  refusal_kind: Type.Literal("source_emptied"),
  source: Type.String(),
  table: Type.String(),
});

/** The source and connection a label such as bigquery.vendor names. */
export function labelled(label: string): Pick<EmptiedTable, "source" | "connection"> {
  const [source = label, connection] = label.split(".");
  return { source, ...(connection === undefined ? {} : { connection }) };
}

/** The table a failed load refused to empty, where a person can confirm that it is empty. */
export function emptiedBy(run: OneRun): EmptiedTable | undefined {
  const details = run.failure?.details;
  if (run.status !== "failed" || !Value.Check(Refused, details)) {
    return undefined;
  }
  return { ...labelled(details.source), table: details.table };
}
