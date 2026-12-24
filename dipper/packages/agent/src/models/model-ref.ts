import type { ModelRef } from "@earendil-works/pi-durable";

/** A provider/model name as Pi Durable takes it. */
export function modelRef(model: string): ModelRef {
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) {
    throw new Error(`An AI model is named provider/model, such as openai/gpt-6-sol, not ${model}.`);
  }
  return { provider: model.slice(0, slash), modelId: model.slice(slash + 1) };
}
