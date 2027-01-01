// A person's confirmation that one source table is really empty, as Dipper Connectors' job reports
// it. Browser code imports this module too.
import Type, { type Static } from "typebox";
import { EmptiedTable } from "./emptied.ts";
import { LoadRun } from "./run.ts";

export const EmptyPreview = Type.Object({ ...EmptiedTable.properties, run: LoadRun });

/** What a run that succeeded counted or deleted, which run.get returns. */
export const EmptyOutcome = Type.Object({
  kind: Type.Literal("emptied"),
  ...EmptiedTable.properties,
  mode: Type.Enum(["preview", "apply"]),
  rows: Type.Record(Type.String(), Type.Integer({ minimum: 0 }), {
    description: "The rows a preview would delete, or an apply deleted, by table.",
  }),
  total: Type.Integer({
    minimum: 0,
    description: "All of those rows, nested tables included.",
  }),
});

export type EmptyPreview = Static<typeof EmptyPreview>;
export type EmptyOutcome = Static<typeof EmptyOutcome>;
