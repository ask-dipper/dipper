import type { ChatStatus, ThinkingLevel } from "@dipper/agent/browser";

export const PI_MODELS: ReadonlyMap<string, { name: string; thinking: ThinkingLevel }> = new Map([
  ["gpt-6.2-sol", { name: "GPT 6.2 Sol", thinking: "high" }],
  ["gpt-6.3-astra", { name: "GPT 6.3 Astra", thinking: "low" }],
]);

type Models = NonNullable<ChatStatus["models"]>;

/** Keep the Mac's availability and supported levels, not its generic thinking default. */
export function piChoices(models: Models): Models {
  return models
    .filter(({ id }) => PI_MODELS.has(id))
    .map((model) => {
      const level = PI_MODELS.get(model.id)?.thinking;
      if (level === undefined || model.thinking?.levels.includes(level) !== true) {
        return model;
      }
      return { ...model, thinking: { ...model.thinking, default: level } };
    });
}
