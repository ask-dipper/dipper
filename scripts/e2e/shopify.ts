// Check the real library contract without enabling Shopify or asking it for data.
import { at, entryWith, listAt } from "./read.ts";
import { StepFailed, type Step } from "./steps.ts";

export function shopifyPath(): Step[] {
  return [
    {
      name: "List Shopify orders without credentials",
      run: async (kit) => {
        const listed = await kit.ok({ as: kit.people.developer, command: "source.list" });
        const source = entryWith(listAt(listed, "sources"), "source", "shopify_orders");
        if (source === undefined) {
          throw new StepFailed("source.list has no shopify_orders.");
        }
        if (at(source, "key", "set") !== false || at(source, "added") !== false) {
          throw new StepFailed(
            "Shopify must have no credentials and be off in the synthetic client.",
          );
        }
        return "Shopify orders is listed, with no key and no load enabled.";
      },
    },
  ];
}
