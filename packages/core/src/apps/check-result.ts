// The app.check result as seen in the browser and by the agent.
import Type, { type Static } from "typebox";
import { Name, COMPONENT_TYPES } from "@dipper/contracts";

const Drawn = Type.Object(
  {
    id: Name,
    type: Type.Enum(COMPONENT_TYPES),
    state: Type.Enum(["drawn", "empty", "failed", "placeholder"], {
      description:
        "drawn: it shows data. empty: its dataset has no rows, so it says there is no data, or it is a note with no text. failed: it shows an error instead, and problem says why. placeholder: a sketch's component, which draws its shape with no data until it is promoted.",
    }),
    warnings: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "Presentation issues to review before sharing. They do not stop the component drawing.",
      }),
    ),
    problem: Type.Optional(Type.String({ description: "Why it failed, and what would fix it." })),
    note: Type.Optional(
      Type.String({
        description:
          "A status note the chart draws under the plot when it falls back from what was asked, such as drawing unstacked bars or falling back from 100% stacked. For a driver tree, which nodes' children don't add up to them or show no contribution amounts, and the relation that would fix it.",
      }),
    ),
    rows: Type.Optional(Type.Integer({ description: "How many rows its dataset returned." })),
    shows: Type.Optional(
      Type.Array(Type.Array(Type.String()), {
        description:
          "The labels of the columns it shows, then its first rows written as the page writes them, such as $1,204.00 for a currency column, or $1,204 where the component's format sets no decimals.",
      }),
    ),
    missing: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "A placeholder's gap: the members it wants that the model doesn't have, or the person can't see. It can't be promoted until they exist.",
      }),
    ),
    totals: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "A table's totals row as the page writes it, a cell for each column in shows, empty where the row has none.",
      }),
    ),
    treeDepth: Type.Optional(
      Type.Object(
        {
          depth: Type.Integer({
            description: "Current depth of this driver tree (1 = root only).",
          }),
          maxDepth: Type.Integer({ description: "Maximum allowed depth for a driver tree." }),
          levelsRemaining: Type.Integer({
            description: "How many more levels can be added under the deepest node.",
          }),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type Drawn = Static<typeof Drawn>;

export const AppCheck = Type.Object(
  { components: Type.Array(Drawn) },
  { additionalProperties: false },
);
