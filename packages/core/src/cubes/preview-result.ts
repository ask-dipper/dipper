// What cube.draft and draft.preview of a cube return (concept/metrics.md#adding-a-cube), as schemas
// with no Node modules, so the chat can draw them too.
import Type, { type Static } from "typebox";
import { numbersOf } from "../metrics/preview-result.ts";

/** What a planned cube tells its author, whichever command planned it. */
export const PlannedCube = {
  name: Type.String({ description: "The cube's name in queries, such as refunds." }),
  file: Type.String({ description: "The file in the client repo that will hold it." }),
  table: Type.String({ description: "The mart's table as Cube reads it." }),
  definition: Type.String({ description: "The cube's file as it will be written, in YAML." }),
  members: Type.Array(
    Type.Object({
      name: Type.String({ description: "Its name in queries, such as refunds.amount." }),
      // Optional so a preview saved in a chat before members had titles still reads.
      title: Type.Optional(Type.String({ description: "The name people see." })),
      kind: Type.Enum(["metric", "dimension", "segment"]),
      visibleTo: Type.Array(Type.String(), {
        description: "The groups that will see it. everyone alone when everyone will.",
      }),
    }),
  ),
  key: Type.Object({
    column: Type.String({
      description:
        "The column that is different on every row, or the columns that are together, with commas between.",
    }),
    tested: Type.Boolean({
      description:
        "Whether dbt tests it as unique and never empty. When it doesn't, Cube counts the key before the cube is published.",
    }),
  }),
  warnings: Type.Array(Type.String(), {
    description: "What to settle that doesn't stop the cube, such as a metric hidden from a group.",
  }),
};

export const CubePreview = Type.Object({
  ...PlannedCube,
  title: Type.String({ description: "The name people would see." }),
  description: Type.String({ description: "What the author says one row is." }),
  mart: Type.String({ description: "The dbt mart the cube reads." }),
  hidden: Type.Optional(
    Type.String({
      description: "Why there are no numbers: the person is in none of the cube's groups.",
    }),
  ),
  keyCount: Type.Optional(
    Type.Object(
      { rows: Type.Number(), keys: Type.Number() },
      {
        description:
          "For a key dbt doesn't test: the mart's rows and the key's distinct values, as Cube counts them. They must be equal for the cube to be published.",
      },
    ),
  ),
  ...numbersOf({
    total:
      "One row: each metric the person would see, over the last 30 completed days, or over all time for a cube with no date. Null when hidden.",
    byMonth:
      "One row per month: each metric over the last 12 completed months. Null when hidden, or for a cube with no date.",
  }),
});
export type CubePreview = Static<typeof CubePreview>;

/** A preview with the version of the draft its numbers are for. */
export const CubePreviewResult = Type.Object({
  ...CubePreview.properties,
  version: Type.Integer({ description: "The version of the draft these numbers are for." }),
});
export type CubePreviewResult = Static<typeof CubePreviewResult>;
