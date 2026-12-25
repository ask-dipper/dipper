import type { ChatStatus } from "@dipper/agent/browser";

export const PI_MODELS: ReadonlyMap<string, { name: string }> = new Map([
  ["gpt-6.2-sol", { name: "GPT 6.2 Sol" }],
  ["gpt-6.3-astra", { name: "GPT 6.3 Astra" }],
]);

type Models = NonNullable<ChatStatus["models"]>;
export function piChoices(models: Models): Models {
  return models.filter(({ id }) => PI_MODELS.has(id));
}
