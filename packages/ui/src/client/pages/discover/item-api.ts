import { itemCommandsByKind, ItemKey, type ShareItem, type Versioned } from "@dipper/core/browser";
import type { TSchema, Static } from "typebox";
import { run } from "../../api.ts";

interface ItemApi<Draft, View> {
  get: (id: string, signal?: AbortSignal) => Promise<View>;
  create: (input: Draft) => Promise<View>;
  share: (input: ShareItem) => Promise<View>;
  remove: (input: Versioned) => Promise<void>;
}
export function itemApi<Draft extends object, O extends TSchema>(
  kind: keyof typeof itemCommandsByKind,
  output: O,
): ItemApi<Draft, Static<O>> {
  const names = itemCommandsByKind[kind];
  return {
    get: async (id, signal) => run(names.inspect, { id }, output, signal),
    create: async (input) => run(names.create, input, output),
    share: async (input) => run(names.share, input, output),
    remove: async (input) => {
      await run(names.remove, input, ItemKey);
    },
  };
}
