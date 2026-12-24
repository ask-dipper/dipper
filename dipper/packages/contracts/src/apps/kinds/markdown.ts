// Markdown (concept/apps.md#components): a note, its Markdown text held in app.yaml and drawn as
// text. It reads no dataset.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { common, type KindFacts } from "./parts.ts";

const TYPE = "markdown";

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    text: Type.String({ description: "The Markdown the note shows." }),
  },
  strict,
);
type Markdown = Static<typeof schema>;

const types: Readonly<Record<Markdown["type"], KindFacts>> = {
  markdown: { smallest: { w: 2, h: 4 } },
};

export const markdown = {
  schema,
  types,
  is: (component: { readonly type: string }): component is Markdown => component.type === TYPE,
};
