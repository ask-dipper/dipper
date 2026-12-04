// What usage.status answers, so the web app can check it (concept/models-and-usage.md#caps).
import Type, { type Static, type TSchema } from "typebox";
import { PersonSpend } from "./ledger.ts";

const Usd = Type.Number({ description: "US dollars at the AI models' list prices." });
const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

export const UsageStatus = Type.Object({
  month: Type.String({ description: "The month, in the client's time zone, such as 2026-11." }),
  spentUsd: Usd,
  yours: Type.Optional(
    Type.Literal(true, {
      description:
        "Set when spentUsd is only the caller's own spend. Only admins see the client's total, its caps, and each person's spend.",
    }),
  ),
  fairUseUsd: OrNull(Usd),
  ceilingUsd: OrNull(Usd),
  percentOfCeiling: OrNull(Type.Number()),
  overageUsd: Usd,
  people: Type.Optional(Type.Array(PersonSpend, { description: "Only for admins." })),
});
export type UsageStatus = Static<typeof UsageStatus>;
