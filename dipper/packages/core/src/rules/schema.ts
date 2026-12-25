// The company's rules (concept/rules.md): what may just happen, what needs whose yes, and what may
// never happen. They live in rules.yaml, by the command they are about.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

/** The group every admin is in, for a rule that asks for an admin's yes. */
export const ADMINS = "admins";

export const Then = Type.Union(
  [
    Type.Literal("go"),
    Type.Literal("ask"),
    Type.Object(
      {
        approve: Type.Array(Type.String({ minLength: 1 }), {
          minItems: 1,
          description: `Groups from access.yaml, or ${ADMINS}. Whoever agrees must be in all of them.`,
        }),
      },
      strict,
    ),
    Type.Literal("never"),
  ],
  {
    description:
      "go: it happens without a question. ask: the person it runs as is asked. approve: someone else, in all of these groups, is asked. never: it is refused.",
  },
);
export type Then = Static<typeof Then>;

export const Condition = Type.Object(
  {
    fact: Type.String({
      description:
        "What it looks at, such as cost. rules.get lists what each command says of itself. via is how it was asked for: person, agent, or clock.",
    }),
    days: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 365,
        description:
          "Adds the fact up over every such change in this many days, this one included.",
      }),
    ),
    per: Type.Optional(
      Type.String({
        description:
          "With days, adds up only the changes where this other fact is the same, such as supplier.",
      }),
    ),
    most: Type.Optional(Type.Number({ description: "Fits when it is this much or less." })),
    over: Type.Optional(Type.Number({ description: "Fits when it is more than this." })),
    is: Type.Optional(Type.String({ description: "Fits when it is exactly this text." })),
  },
  strict,
);
export type Condition = Static<typeof Condition>;

export const Rule = Type.Object(
  {
    when: Type.Array(Condition, { minItems: 1, description: "All of these must fit." }),
    then: Then,
  },
  strict,
);
export type Rule = Static<typeof Rule>;

/** One command's rules. When several fit, the strictest wins, so their order never matters. */
export const CommandRules = Type.Object(
  {
    rules: Type.Array(Rule, { maxItems: 50 }),
    otherwise: Then,
  },
  strict,
);
export type CommandRules = Static<typeof CommandRules>;

export const RulesFile = Type.Record(Type.String(), CommandRules);
export type RulesFile = Static<typeof RulesFile>;
