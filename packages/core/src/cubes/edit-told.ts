// What a file draft of the model tells its author and the Data page
// (concept/metrics.md#changing-the-model), apart from the commands so the browser can read it.
import Type, { type Static } from "typebox";
import { Version } from "../drafts/schemas.ts";

/** What a checked draft tells its author, with each field described for its kind of file. */
function toldSchema(describe: Record<"name" | "file" | "changes" | "uses" | "warnings", string>) {
  const listed = (description: string) => Type.Array(Type.String(), { description });
  return Type.Object({
    name: Type.String({ description: describe.name }),
    file: Type.String({ description: describe.file }),
    changes: listed(describe.changes),
    uses: listed(describe.uses),
    warnings: listed(describe.warnings),
  });
}

/** What a checked draft of a cube's file tells its author. */
export const CubeEditTold = toldSchema({
  name: "The cube's name.",
  file: "The cube's file in the client repo.",
  changes:
    "What the draft changes, against the published file: the metrics, dimensions, and segments it adds, removes, retitles, changes, and moves, and the cube's own keys.",
  uses: "What uses each member the draft changes: apps, hubs, skills, settings, other members, drafts, alerts, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: who can see something, what the cube reads or joins, the rest of its file, a metric's title another metric has, and personal data read without the pii flag. Tell the person each one before publishing.",
});

/** What cube.edit and the draft's preview return: what it tells, and the draft's version. */
export const CubeEditPreviewResult = Type.Object({ ...CubeEditTold.properties, version: Version });
export type CubeEditPreviewResult = Static<typeof CubeEditPreviewResult>;

/** What a checked draft of a Cube view's file tells its author. */
export const ViewEditTold = toldSchema({
  name: "The view's name.",
  file: "The view's file in the client repo.",
  changes:
    "What the draft changes, against the published file: the fields each view gains and loses, as Cube lists them, the view's own keys, and each view added or removed.",
  uses: "What uses each view the draft changes: apps, hubs, skills, settings, drafts, alerts, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: which groups would see more or less of a view, and changes outside the view. Tell the person each one before publishing.",
});
