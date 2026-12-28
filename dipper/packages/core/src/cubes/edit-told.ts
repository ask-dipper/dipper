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
  uses: "What uses each member the draft changes: apps, hubs, skills, functions, settings, other members, drafts, routines, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: who can see something, what the cube reads or joins, the rest of its file, a metric's title another metric has, personal data read without the pii flag, and members whose existing links, such as notes, will stop opening. Tell the person each one before publishing.",
});

/** What cube.edit returns: what the draft tells, and the draft's version. */
const CubeEditResult = Type.Object({ ...CubeEditTold.properties, version: Version });

const Side = Type.Object({
  total: QueryResult,
  byMonth: Type.Union([QueryResult, Type.Null()]),
});

/** One cube's metrics the draft moves, as they are now and as the draft makes them. */
export const ChangedNumbers = Type.Object({
  cube: Type.String({ description: "The cube whose metrics these are." }),
  change: Type.Enum(["changed", "reached", "added", "removed"], {
    description:
      "Why these are here: the draft changes them, adds them, or removes them, or it reaches them, by changing something they read, such as the cube's SQL, its date, or another metric. One it reaches may stay the same.",
  }),
  segment: Type.Optional(
    Type.String({
      description:
        "The segment the draft changes, reaches, adds, or removes, where these numbers are a metric over only the rows it keeps.",
    }),
  ),
  metrics: Type.Array(Type.String(), {
    description: "The metrics by their names in queries, such as orders.count.",
  }),
  days: Type.Optional(Span),
  months: Type.Optional(Span),
  before: Type.Union([Side, Type.Null()], {
    description:
      "As the published model has them. Null for one the draft adds, and when Cube can't run them as they are now, which noNumbers says.",
  }),
  after: Type.Union([Side, Type.Null()], {
    description:
      "As the draft makes them. Null for one the draft removes, and when Cube can't run them as drafted, which noNumbers says.",
  }),
});
export type ChangedNumbers = Static<typeof ChangedNumbers>;

/** The file a draft changes, whole, as it is and as publishing would write it. */
const DraftedFiles = Type.Array(
  Type.Object({
    file: Type.String({ description: "The file's path in the client repo." }),
    before: Type.String({ description: "Its text now." }),
    text: Type.String({ description: "Its text as publishing would write it." }),
  }),
  {
    description:
      "The one file the draft changes, now and as drafted. An AI model reads a long one as diff in place of before and text: only its changed lines, marked - and +.",
  },
);

/** What the draft's preview returns: what it tells, the numbers it moves, the file, and the draft's version. */
export const CubeEditPreviewResult = Type.Object({
  ...CubeEditResult.properties,
  numbers: Type.Array(ChangedNumbers, {
    description:
      "What the draft moves, before and after, only as the person's own groups can query it: total is one row over the last 30 completed days (days), or over all time for a cube with no date, and byMonth is one row per month over the last 12 completed months (months), or null for a cube with no date. Empty when nothing the draft changes has numbers.",
  }),
  noNumbers: Type.Array(Type.String(), {
    description:
      "What the draft changes that numbers leaves out, and why, such as a dimension, a new title, or a metric the person can't query. Tell the person, and never fill in a number for one.",
  }),
  files: DraftedFiles,
});
export type CubeEditPreviewResult = Static<typeof CubeEditPreviewResult>;

/** What a checked draft of a Cube view's file tells its author. */
export const ViewEditTold = toldSchema({
  name: "The view's name.",
  file: "The view's file in the client repo.",
  changes:
    "What the draft changes, against the published file: the fields each view gains and loses, as Cube lists them, the view's own keys, and each view added or removed.",
  uses: "What uses each view the draft changes: apps, hubs, skills, functions, settings, drafts, routines, and people's Home. Publishing changes what each shows, so tell the person first.",
  warnings:
    "What the draft changes that Dipper doesn't block and the person should decide on: which groups would see more or less of a view, and changes outside the view. Tell the person each one before publishing.",
});

/** What a view's preview returns: what the draft tells, its version, and the file. No data values. */
export const ViewEditPreviewResult = Type.Object({
  ...ViewEditTold.properties,
  version: Version,
  files: DraftedFiles,
});
