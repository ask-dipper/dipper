// What a cube's file draft tells its author and the Data page
// (concept/metrics.md#changing-the-model), apart from the commands so the browser can read it.
import Type, { type Static } from "typebox";
import { Version } from "../drafts/inputs.ts";

/** What a checked draft tells its author. */
export const CubeEditTold = Type.Object({
  name: Type.String({ description: "The cube's name." }),
  file: Type.String({ description: "The cube's file in the client repo." }),
  changes: Type.Array(Type.String(), {
    description:
      "What the draft changes, against the published file: the metrics, dimensions, and segments it adds, removes, retitles, changes, and moves, and the cube's own keys.",
  }),
  narrows: Type.Array(Type.String(), { description: "Each group that sees less, with what." }),
  uses: Type.Array(Type.String(), {
    description:
      "What uses each member the draft changes: apps, hubs, skills, settings, other members, drafts, alerts, and people's Home. Publishing changes what each shows, so tell the person first.",
  }),
  warnings: Type.Array(Type.String()),
});

/** What cube.edit and the draft's preview return: what it tells, and the draft's version. */
export const CubeEditPreviewResult = Type.Object({ ...CubeEditTold.properties, version: Version });
export type CubeEditPreviewResult = Static<typeof CubeEditPreviewResult>;
