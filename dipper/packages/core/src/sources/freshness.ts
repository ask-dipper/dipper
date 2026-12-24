// What freshness.list returns: how far each source's data is known to be complete
// (concept/data-stack.md#freshness). Browser code imports this module.
import Type, { type Static } from "typebox";

/** One source and how far its data is known to be complete. */
const SourceFreshness = Type.Object({
  source: Type.String({
    description: "The source's name, such as shopify_orders or veracore.<connection>.",
  }),
  completeUntil: Type.Optional(
    Type.String({
      description:
        "Every change before this time is loaded, as an ISO instant. Unset when it isn't known.",
    }),
  ),
  cubes: Type.Array(Type.String(), { description: "The cubes that read the source." }),
});

export const Freshness = Type.Object({ sources: Type.Array(SourceFreshness) });
export type Freshness = Static<typeof Freshness>;
