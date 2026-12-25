// What a file draft of the model tells its author and the Data page
// (concept/metrics.md#changing-the-model), apart from the commands so the browser can read it.
import Type, { type Static } from "typebox";
import { QueryResult } from "../cube/schema.ts";
import { Version } from "../drafts/schemas.ts";
import { Span } from "../model/metric-preview-result.ts";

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
  uses: "What uses each member the draft changes: apps, hubs, skills, functions, settings, other members, drafts, alerts, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: who can see something, what the cube reads or joins, the rest of its file, a metric's title another metric has, and personal data read without the pii flag. Tell the person each one before publishing.",
});

/** What cube.edit returns: what the draft tells, and the draft's version. */
const CubeEditResult = Type.Object({ ...CubeEditTold.properties, version: Version });

const Side = Type.Object({
  total: QueryResult,
  byMonth: Type.Union([QueryResult, Type.Null()]),
});

/** One cube's changed metrics, as they are now and as the draft makes them. */
export const ChangedNumbers = Type.Object({
  cube: Type.String({ description: "The cube whose metrics these are." }),
  metrics: Type.Array(Type.String(), {
    description: "The changed metrics by their names in queries, such as orders.count.",
  }),
  days: Type.Optional(Span),
  months: Type.Optional(Span),
  before: Type.Union([Side, Type.Null()], {
    description:
      "The metrics as the published model has them. Null when Cube can't run them as they are now.",
  }),
  after: Side,
});
export type ChangedNumbers = Static<typeof ChangedNumbers>;

/** What the draft's preview returns: what it tells, the numbers it moves, and the draft's version. */
export const CubeEditPreviewResult = Type.Object({
  ...CubeEditResult.properties,
  numbers: Type.Optional(
    Type.Array(ChangedNumbers, {
      description:
        "For each cube, the metrics whose own definition the draft changes, before and after: total is one row over the last 30 completed days (days), or over all time for a cube with no date, and byMonth is one row per month over the last 12 completed months (months), or null for a cube with no date. Left out when the draft changes no metric, and for a metric the person's groups can't query both now and as drafted. A new or removed metric has no pair, and a metric the draft moves another way, such as through the cube's SQL or a metric it reads, isn't shown.",
    }),
  ),
});
export type CubeEditPreviewResult = Static<typeof CubeEditPreviewResult>;

/** What a checked draft of a Cube view's file tells its author. */
export const ViewEditTold = toldSchema({
  name: "The view's name.",
  file: "The view's file in the client repo.",
  changes:
    "What the draft changes, against the published file: the fields each view gains and loses, as Cube lists them, the view's own keys, and each view added or removed.",
  uses: "What uses each view the draft changes: apps, hubs, skills, functions, settings, drafts, alerts, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: which groups would see more or less of a view, and changes outside the view. Tell the person each one before publishing.",
});
