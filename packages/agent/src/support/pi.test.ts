import { expect, test } from "bun:test";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { subscriptionModels } from "./pi.ts";

test("only Pi's configured subscription may handle the chosen model, even if an API provider is available", () => {
  const provider = openaiCodexProvider();
  const [sample] = provider.getModels();
  if (!sample) {
    throw new Error("Pi has no built-in Codex models.");
  }
  // Pi can also supply a newer model than the catalog bundled in this release.
  const model = { ...sample, id: "gpt-6.2-sol" };
  let oauth = false;
  const registry = {
    find: () => model,
    isUsingOAuth: () => oauth,
    hasConfiguredAuth: () => true,
    getProvider: () => provider,
    streamSimple: (): never => {
      throw new Error("Unexpected inference");
    },
  };
  expect(() => subscriptionModels(registry, model.id)).toThrow("subscription");
  oauth = true;
  expect(() =>
    subscriptionModels({ ...registry, hasConfiguredAuth: () => false }, model.id),
  ).toThrow("subscription");
  const models = subscriptionModels(registry, model.id);
  expect(models.getModel(model.provider, model.id)).toBe(model);
  expect(models.getModel("openai", model.id)).toBeUndefined();
  expect(models.getModel(model.provider, "other")).toBeUndefined();
  oauth = false;
  expect(() => models.streamSimple(model, { messages: [] })).toThrow("subscription");
});
