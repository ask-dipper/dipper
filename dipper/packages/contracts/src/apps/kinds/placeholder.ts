// A placeholder (concept/apps.md#sketches): a component of a sketch that draws its kind's shape with
// no data. It has the `type` of the component it will become and reads no dataset, so nothing
// queries for it, and `wants` names the members it will show once it is promoted.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { Member } from "../../cube/schema.ts";
import { common, Title } from "./parts.ts";

/** The kinds a placeholder can stand in for: every kind that reads a dataset (kinds.test.ts). */
const STANDS_IN_FOR = [
  "kpi",
  "line",
  "bar",
  "stacked_bar",
  "area",
  "stacked_area",
  "combo",
  "scatter",
  "map",
  "sankey",
  "table",
] as const;

/** The most categories a placeholder lists, as many as a sketch can show legibly. */
const MOST_CATEGORIES = 20;

const Placeholder = Type.Object(
  {
    wants: Type.Optional(
      Type.Array(Member, {
        maxItems: 12,
        description:
          "The model's members the component will show once it is promoted: its measures, and any dimension it splits by or lists. Leave it out while the idea is still loose.",
      }),
    ),
    categories: Type.Optional(
      Type.Array(Title, {
        maxItems: MOST_CATEGORIES,
        description:
          "Labels the placeholder draws, such as a bar chart's channels or a table's rows. Never numbers.",
      }),
    ),
  },
  // Only a placeholder has this key, so a component without it is never told it lacks one.
  { ...strict, presenceTag: true },
);

const schema = Type.Object(
  {
    ...common,
    type: Type.Enum(STANDS_IN_FOR, {
      description: "The kind of component it will become.",
    }),
    placeholder: Placeholder,
    horizontal: Type.Optional(
      Type.Boolean({ description: "On a bar or stacked_bar, draws its bars running right." }),
    ),
  },
  { ...strict, description: "A component of a sketch with no data yet." },
);
type PlaceholderComponent = Static<typeof schema>;

export const placeholder = {
  schema,
  is: (component: object): component is PlaceholderComponent => "placeholder" in component,
};
