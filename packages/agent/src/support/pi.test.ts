import { expect, onTestFinished, test } from "bun:test";
import { startSupportAgent } from "./agent.ts";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { subscriptionModels } from "./pi.ts";

function unexpectedInference(): never {
  throw new Error("Unexpected inference");
}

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
    getAvailable: () => [
      model,
      { ...model, id: "gpt-6.3-astra" },
      { ...model, provider: "openai", id: "gpt-other" },
    ],
    find: (_provider: string, id: string) => (id === model.id ? model : { ...model, id }),
    isUsingOAuth: () => oauth,
    hasConfiguredAuth: () => true,
    getProvider: () => provider,
    stream: unexpectedInference,
    streamSimple: unexpectedInference,
  };
  expect(() => subscriptionModels(registry, model.id)).toThrow("subscription");
  oauth = true;
  expect(() =>
    subscriptionModels({ ...registry, hasConfiguredAuth: () => false }, model.id),
  ).toThrow("subscription");
  const models = subscriptionModels(registry, model.id);
  expect(models.ids).toEqual([model.id, "gpt-6.3-astra"]);
  expect(models.getModel(model.provider, "gpt-6.3-astra")?.id).toBe("gpt-6.3-astra");
  expect(models.getModel(model.provider, model.id)).toBe(model);
  expect(models.getModel("openai", model.id)).toBeUndefined();
  expect(models.getModel(model.provider, "other")).toBeUndefined();
  expect(() => models.stream({ ...model, id: "other" }, { messages: [] })).toThrow(
    "Unexpected developer model",
  );
  oauth = false;
  expect(() => models.streamSimple(model, { messages: [] })).toThrow("subscription");
  expect(() => models.stream(model, { messages: [] })).toThrow("subscription");
});

test("each Mac chat keeps its own model and refuses unlisted models", async () => {
  const [sample] = openaiCodexProvider().getModels();
  if (!sample) {
    throw new Error("No Codex model");
  }
  const email = "support@example.org";
  const agent = await startSupportAgent({
    model: "openai-codex/gpt-6.2-sol",
    modelIds: ["gpt-6.2-sol", "gpt-6.3-astra"],
    models: {
      getModel: (_provider, id) => ({ ...sample, id }),
      stream: unexpectedInference,
      streamSimple: unexpectedInference,
    },
    workspace: {
      check: async () => Promise.resolve(),
      post: async () =>
        Promise.resolve({
          email,
          role: "developer",
          groups: [],
          timezone: "UTC",
          admin: false,
          support: true,
          web: false,
        }),
    },
  });
  onTestFinished(async () => agent.close());
  const first = await agent.create(email, { model: "gpt-6.3-astra" });
  const second = await agent.create(email);
  expect((await agent.get(email, first.id))?.model).toBe("gpt-6.3-astra");
  expect((await agent.get(email, second.id))?.model).toBe("gpt-6.2-sol");
  const refused = await agent
    .create(email, { model: "gpt-other" })
    .catch((error: unknown) => error);
  expect(refused).toEqual(new Error("Unavailable chat model."));
});
