// What usage.status answers and usage.limits.set takes, so the web app can check them
// (concept/models-and-usage.md#caps).
import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../strict.ts";
import { PersonSpend } from "./ledger.ts";

const Usd = Type.Number({ description: "US dollars at the AI models' list prices." });
const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

/** One person's month, with the limit that holds for them. */
const PersonUsage = Type.Object({
  ...PersonSpend.properties,
  limitUsd: OrNull(
    Type.Number({ description: "Where they stop: their own limit, else the default. Null: none." }),
  ),
  ownLimit: Type.Boolean({ description: "Whether they have a limit of their own." }),
  listed: Type.Boolean({ description: "False for someone who spent this month and has left." }),
});

export const UsageStatus = Type.Object({
  month: Type.String({ description: "The month, in the client's time zone, such as 2026-11." }),
  spentUsd: Usd,
  yours: Type.Optional(
    Type.Literal(true, {
      description:
        "Set when spentUsd is only the caller's own spend. Only admins see the client's total, its limits, and each person's spend.",
    }),
  ),
  fairUseUsd: OrNull(Usd),
  ceilingUsd: OrNull(Usd),
  percentOfCeiling: OrNull(Type.Number()),
  overageUsd: Usd,
  perPersonUsd: OrNull(
    Type.Number({ description: "The default limit for each person. Only for admins." }),
  ),
  yourLimitUsd: OrNull(
    Type.Number({ description: "The caller's own limit a month. Null when they have none." }),
  ),
  people: Type.Optional(
    Type.Array(PersonUsage, {
      description: "Only for admins: everyone in access.yaml, and anyone else who spent.",
    }),
  ),
});
export type UsageStatus = Static<typeof UsageStatus>;

/** A limit as an admin enters it. The top is there to catch a slip of the keyboard. */
const limit = (description: string) =>
  Type.Union([Type.Number({ minimum: 0, maximum: 1_000_000 }), Type.Null()], { description });

/** What usage.limits.set takes. A field left out stays as it is. */
export const UsageLimitsInput = Type.Object(
  {
    workspaceUsd: Type.Optional(
      limit("Where new agent runs stop for everyone. Null for no workspace limit."),
    ),
    personUsd: Type.Optional(
      limit(
        "Where new agent runs stop for each person who has no limit of their own. Null for none.",
      ),
    ),
    people: Type.Optional(
      Type.Array(
        Type.Object(
          {
            email: Type.String({ minLength: 3, maxLength: 320 }),
            usd: limit("Their own limit, higher or lower. Null puts them back on the default."),
          },
          strict,
        ),
        { minItems: 1, maxItems: 1000 },
      ),
    ),
  },
  { ...strict, minProperties: 1 },
);
export type UsageLimitsInput = Static<typeof UsageLimitsInput>;
