import { contextFor, type ThinkingLevel } from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness, MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { startAgent } from "../agent.ts";
import { createConversation, ownConversation, type Store } from "./conversations.ts";
import { InfoDoc } from "./docs.ts";
import { adjustConversationThinking, ThinkingLevelRefused } from "./thinking.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

async function start(
  options: {
    readonly reasoningModel?: boolean;
    readonly thinking?: ThinkingLevel;
    readonly codexId?: string;
    readonly storage?: Storage;
  } = {},
) {
  const models = createModels();
  const faux = fauxProvider();
  faux.setResponses(Array.from({ length: 6 }, () => fauxAssistantMessage("Done.")));
  models.setProvider(faux.provider);
  models.setProvider(openaiCodexProvider());
  const codex = models.getModels("openai-codex")[0];
  const fake = models.getModels("faux")[0];
  if (codex === undefined || fake === undefined) {
    throw new Error("The test model catalog is empty.");
  }
  const chosen =
    options.reasoningModel === false
      ? `faux/${fake.id}`
      : `openai-codex/${options.codexId ?? codex.id}`;
  const stream = models.streamSimple.bind(models);
  const calls = vi
    .spyOn(models, "streamSimple")
    .mockImplementation((_model, context, streamOptions) => stream(fake, context, streamOptions));
  const config = {
    repoDir: "fixtures/client",
    cube: { apiUrl: "http://localhost", secret: "test" },
  };
  const agent = await startAgent({
    storage: options.storage ?? new MemoryStorage(),
    models,
    model: chosen,
    ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
    contextOf: async (email) => contextFor(config, email, { name: "chat" }),
    clientOf: async () => contextFor(config, SAM, { name: "chat" }),
  });
  return { agent, calls };
}

it("reports the effective thinking level when the requested level is below the minimum", async () => {
  const { agent } = await start({ thinking: "off", codexId: "gpt-6.1-sol" });
  try {
    const info = agent.thinking();
    expect(info?.default).toBe("minimal");
    expect(info?.levels).toContain(info?.default);
    const { id } = await agent.create(SAM);
    expect((await agent.get(SAM, id))?.thinking).toBe(info?.default);
  } finally {
    await agent.close();
  }
});
it("defaults new conversations to high thinking and sends that reasoning level to the model", async () => {
  const { agent, calls } = await start();
  try {
    const info = agent.thinking();
    expect(info?.default).toBe("high");
    expect(info?.levels).toContain("high");
    const { id } = await agent.create(SAM);
    expect(await agent.get(SAM, id)).toMatchObject({
      thinking: "high",
      thinkingLevels: info?.levels,
    });
    await agent.send(SAM, id, { text: "How were sales yesterday?" });
    await agent.idle(SAM, id);
    expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "high" });
  } finally {
    await agent.close();
  }
});

it("uses a configured default thinking level and lets any person change a conversation's level", async () => {
  const { agent, calls } = await start({ thinking: "low" });
  try {
    expect(agent.thinking()?.default).toBe("low");
    const first = await agent.create(MAYA);
    const second = await agent.create(MAYA, { thinking: "medium" });
    expect(await agent.get(MAYA, first.id)).toMatchObject({ thinking: "low" });
    expect(await agent.get(MAYA, second.id)).toMatchObject({ thinking: "medium" });
    await agent.send(MAYA, second.id, { text: "How were sales yesterday?" });
    await agent.idle(MAYA, second.id);
    expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "medium" });
    await agent.setThinking(MAYA, second.id, "off");
    expect(await agent.get(MAYA, second.id)).toMatchObject({ thinking: "off" });
    await agent.send(MAYA, second.id, { text: "And last week?" });
    await agent.idle(MAYA, second.id);
    expect(calls.mock.calls[1]?.[2]?.reasoning).toBeUndefined();
    expect((await rejectionOf(agent.setThinking(SAM, second.id, "high"))).message).toMatch(
      "There is no conversation",
    );
  } finally {
    await agent.close();
  }
});

it("hides thinking choices and refuses non-off levels for a non-reasoning model", async () => {
  const { agent } = await start({ reasoningModel: false });
  try {
    expect(agent.thinking()).toBeUndefined();
    const { id } = await agent.create(SAM);
    const detail = await agent.get(SAM, id);
    expect(detail?.thinking).toBeUndefined();
    expect(detail?.thinkingLevels).toBeUndefined();
    expect(await rejectionOf(agent.create(SAM, { thinking: "high" }))).toBeInstanceOf(
      ThinkingLevelRefused,
    );
    expect(await rejectionOf(agent.setThinking(SAM, id, "high"))).toBeInstanceOf(
      ThinkingLevelRefused,
    );
  } finally {
    await agent.close();
  }
});

it("leaves a conversation from before pinning was recorded at its level when the agent asks to change it", async () => {
  const context = BACKGROUND_CONTEXT;
  const models = createModels();
  models.setProvider(openaiCodexProvider());
  const codex = models.getModels("openai-codex")[0];
  if (codex === undefined) {
    throw new Error("The test model catalog is empty.");
  }
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry: createRegistry() },
    context,
  );
  onTestFinished(async () => harness.close(context));
  const store: Store = {
    harness,
    ids: new Map(),
    model: { provider: "openai-codex", modelId: codex.id },
    thinking: "low",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
  };
  // The person may have picked this level before pinning was recorded, so the record has no answer.
  const { id } = await createConversation(store, SAM, { thinking: "medium" });
  const conversation = await ownConversation(store, SAM, id);
  await harness.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    delete info.thinkingPinned;
  }, context);

  expect(await adjustConversationThinking(harness, conversation, models, "high")).toEqual({
    ok: false,
    reason: "pinned",
  });
  expect((await conversation.agent(context)).thinkingLevel).toBe("medium");
});
