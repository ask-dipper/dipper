// The `usage` block of dipper.config.yaml (concept/models-and-usage.md#caps): the workspace's
// monthly AI amounts, and each person's limit.
import Type, { type Static } from "typebox";
import type { Caps } from "./caps.ts";
import { personKey } from "../access/person.ts";

/** An amount in US dollars a month. Zero as a limit means no AI use. */
const UsdAmount = Type.Number({ minimum: 0 });

export const UsageSettings = Type.Object(
  {
    fair_use: Type.Optional(UsdAmount),
    ceiling: Type.Optional(UsdAmount),
    per_person: Type.Optional(UsdAmount),
    people: Type.Optional(
      Type.Record(Type.String(), UsdAmount, {
        description: "The people with a limit of their own, by email.",
      }),
    ),
  },
  {
    description:
      "The client's monthly AI model amounts in US dollars: use above fair_use is overage, new agent runs stop for everyone at the ceiling, and for one person at per_person or at their own amount under people.",
  },
);

/** The amounts the block sets, with emails in lowercase. Undefined without a block. */
export function capsOf(usage: Static<typeof UsageSettings> | undefined): Caps | undefined {
  if (usage === undefined) {
    return undefined;
  }
  const { fair_use: fairUse, ceiling, per_person: perPerson, people = {} } = usage;
  return {
    ...(fairUse === undefined ? {} : { fairUseUsd: fairUse }),
    ...(ceiling === undefined ? {} : { ceilingUsd: ceiling }),
    ...(perPerson === undefined ? {} : { perPersonUsd: perPerson }),
    people: Object.fromEntries(
      Object.entries(people).map(([email, amount]) => [personKey(email), amount]),
    ),
  };
}
