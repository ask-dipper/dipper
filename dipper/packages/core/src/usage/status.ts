// What usage.status answers and usage.limits.set takes, so the web app can check them
// (concept/models-and-usage.md#caps).
import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../strict.ts";
import { PersonSpend } from "./ledger.ts";

const Usd = Type.Number({ description: "US dollars at the AI models' list prices." });
const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

/** The month's spend on the keys whoever hosts Dipper set on the server. */
const HostUsage = Type.Object({
  spentUsd: Usd,
  limitUsd: OrNull(
    Type.Number({ description: "What the host pays for a month. Null: they set no limit." }),
  ),
  used: Type.Boolean({ description: "Whether that limit is reached." }),
});

/** One person's month, with the limit that holds for them. */
const PersonUsage = Type.Object({
  ...PersonSpend.properties,
  routine: Type.Optional(
    Type.String({
      description:
        "Set for a routine the workspace owns: its name. Only the workspace's limit stops it.",
    }),
  ),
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
  host: Type.Union([HostUsage, Type.Null()], {
    description:
      "Only for admins: spend on the host's AI keys, which only the host's own limit stops. Null when no model in use runs on one and nothing was spent on one this month.",
  }),
  canRaiseWorkspace: Type.Boolean({
    description:
      "Whether this person can raise or clear the workspace's limit. False for an admin while a model in use runs on the host's key and the host set no limit for it, and for anyone else.",
  }),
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
