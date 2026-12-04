// A section (concept/apps.md#components): a heading over a line across the page, which heads the
// components below it. It reads no dataset.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { COLUMNS } from "../placement.ts";
import { common, Title, type KindFacts } from "./parts.ts";

const TYPE = "section";

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    title: { ...Title, description: "The heading, drawn over a line across the page." },
  },
  {
    ...strict,
    description:
      "Heads a group of rows on a long app, placed above them: its title over a line across the full width. It reads no dataset.",
  },
);
type Section = Static<typeof schema>;

/** A section heads what is below it, so it takes the full width. */
const SIZE = { w: COLUMNS, h: 3 };

const types: Readonly<Record<Section["type"], KindFacts>> = {
  section: { smallest: SIZE, usual: SIZE },
};

export const section = {
  schema,
  types,
  is: (component: { readonly type: string }): component is Section => component.type === TYPE,
};
