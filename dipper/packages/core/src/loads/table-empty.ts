// A person's confirmation that one source table is really empty, as Dipper Connectors' job reports
// it. Browser code imports this module too.
import Type, { type Static } from "typebox";
import { EmptiedTable } from "./emptied.ts";
import { LoadRun } from "./run.ts";
import { OneRun } from "./run-reader.ts";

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

export type EmptyPreview = Static<typeof EmptyPreview>;
export type EmptyStatus = Static<typeof EmptyStatus>;
