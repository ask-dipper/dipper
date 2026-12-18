// A briefing generated from other components. The app stores the instructions, not the result.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { COLUMNS } from "../placement.ts";
import { common, Name, type KindFacts } from "./parts.ts";

const TYPE = "dynamic_summary";

const time = Type.String({
  pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
  description: "HH:mm in the workspace's time zone.",
});
const every = Type.Integer({ minimum: 1, maximum: 365 });
const interval = { kind: Type.Literal("interval"), every };
const Refresh = Type.Union(
  [
    Type.Object({ kind: Type.Literal("freshness") }, strict),
    Type.Object({ kind: Type.Literal("manual") }, strict),
    Type.Object({ ...interval, unit: Type.Literal("hours") }, strict),
    Type.Object({ ...interval, unit: Type.Literal("days"), time }, strict),
    Type.Object({ kind: Type.Literal("daily"), time }, strict),
    Type.Object(
      {
        kind: Type.Literal("weekly"),
        weekday: Type.Integer({ minimum: 0, maximum: 6, description: "Sunday is 0, Saturday 6." }),
        time,
      },
      strict,
    ),
  ],
  { description: "When to update the summary. Left out, it follows data freshness." },
);

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    prompt: Type.String({
      pattern: "\\S",
      maxLength: 4000,
      description: "What the summary should explain about the data.",
    }),
    context: Type.Optional(
      Type.Union(
        [
          Type.Literal("app"),
          Type.Literal("section"),
          Type.Array(Name, { minItems: 1, uniqueItems: true }),
        ],
        {
          description:
            "Read the whole app (default), this section, or the data components named by id.",
        },
      ),
    ),
    screenshots: Type.Optional(
      Type.Boolean({ description: "Include screenshots of those components. Off by default." }),
    ),
    fixed: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description:
          "Input values for this summary only. Null clears an input. Omit it to follow the app.",
      }),
    ),
    refresh: Type.Optional(Refresh),
  },
  strict,
);
export type DynamicSummary = Static<typeof schema>;

const types: Readonly<Record<DynamicSummary["type"], KindFacts>> = {
  dynamic_summary: { smallest: { w: 3, h: 6 }, usual: { w: COLUMNS, h: 10 } },
};

export const dynamicSummary = {
  schema,
  types,
  is: (component: { readonly type: string }): component is DynamicSummary =>
    component.type === TYPE,
};
