import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor } from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { expect, it, vi } from "vitest";
import { startAgent } from "../agent.ts";
import { priorityTier } from "./fast-mode.ts";

const DEV = "sam@acme.com";
const VIEWER = "maya@acme.com";

async function start(storage: Storage = new MemoryStorage()) {
  const models = createModels();
  const faux = fauxProvider();
  faux.setResponses(Array.from({ length: 5 }, () => fauxAssistantMessage("Done.")));
  models.setProvider(faux.provider);
  models.setProvider(openaiCodexProvider());
  const model = models.getModels("openai-codex")[0];
  const fake = models.getModels("faux")[0];
  if (model === undefined || fake === undefined) {
    throw new Error("The test model catalog is empty.");
  }
  const stream = models.streamSimple.bind(models);
  const standard = vi
    .spyOn(models, "streamSimple")
    .mockImplementation((_model, context, options) => stream(fake, context, options));
  const priority = vi
    .spyOn(models, "stream")
    .mockImplementation((_model, context) => stream(fake, context));
  let role: "developer" | "viewer" = "developer";
  const config = {
    repoDir: "fixtures/client",
    cube: { apiUrl: "http://localhost", secret: "test" },
  };
  const agent = await startAgent({
    storage,
    models,
    model: `openai-codex/${model.id}`,
    localCodex: true,
    contextOf: async (email) => {
      const context = await contextFor(config, email, { name: "chat" });
      return { ...context, person: { ...context.person, role: email === DEV ? role : "viewer" } };
    },
    clientOf: async () => contextFor(config, DEV, { name: "chat" }),
  });
  return {
    agent,
    priority,
    standard,
    revoke: () => {
      role = "viewer";
    },
  };
}

it("keeps Fast for one conversation and checks the owner's role on each request", async () => {
  const { agent, priority, standard, revoke } = await start();
  try {
    const first = await agent.create(DEV, { fast: true });
    const second = await agent.create(DEV);
    const ask = async (id: string) => {
      await agent.send(DEV, id, { text: "How were sales yesterday?" });
      await agent.idle(DEV, id);
    };
    await expect(agent.get(DEV, first.id)).resolves.toMatchObject({ fast: true });
    await expect(agent.get(DEV, second.id)).resolves.toMatchObject({ fast: false });
    await Promise.all([ask(first.id), ask(second.id)]);
    await ask(first.id);
    expect(priority).toHaveBeenCalledTimes(2);
    expect(priority.mock.calls[0]?.[2]).toMatchObject({ serviceTier: "priority" });
    expect(standard).toHaveBeenCalledTimes(1);
    await agent.setFast(DEV, first.id, false);
    await ask(first.id);
    expect(standard).toHaveBeenCalledTimes(2);
    await agent.setFast(DEV, first.id, true);
    revoke();
    await ask(first.id);
    expect(standard).toHaveBeenCalledTimes(3);
  } finally {
    await agent.close();
  }
});

it("rejects Fast for a viewer and does not let someone else change a conversation", async () => {
  const { agent } = await start();
  try {
    const viewer = await agent.create(VIEWER);
    await expect(agent.canUseFast(VIEWER)).resolves.toBe(false);
    await expect(agent.create(VIEWER, { fast: true })).rejects.toThrow("Only Developers");
    await expect(agent.setFast(VIEWER, viewer.id, true)).rejects.toThrow("Only Developers");
    const owned = await agent.create(DEV);
    await expect(agent.setFast(VIEWER, owned.id, true)).rejects.toThrow("There is no conversation");
  } finally {
    await agent.close();
  }
});

it("keeps the chosen conversation Fast after the server reopens its store", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dipper-fast-mode-"));
  const file = join(folder, "pi.sqlite");
  try {
    const first = await start(await openNodeSqliteStorage(file));
    const { id } = await first.agent.create(DEV);
    try {
      await first.agent.setFast(DEV, id, true);
    } finally {
      await first.agent.close();
    }
    const reopened = await start(await openNodeSqliteStorage(file));
    try {
      await expect(reopened.agent.get(DEV, id)).resolves.toMatchObject({ fast: true });
      await reopened.agent.send(DEV, id, { text: "How were sales yesterday?" });
      await reopened.agent.idle(DEV, id);
      expect(reopened.priority).toHaveBeenCalledOnce();
    } finally {
      await reopened.agent.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

it("doesn't carry a Fast request's tier to a later request after it failed before the provider call", () => {
  const tier = priorityTier();
  tier.decide("session-1", true);
  // The request aborts here, so nothing takes its decision. Fast is then turned off.
  tier.decide("session-1", false);
  expect(tier.take("session-1")).toBe(false);
  tier.decide("session-1", true);
  expect(tier.take("session-1")).toBe(true);
  expect(tier.take("session-1")).toBe(false);
  expect(tier.take(undefined)).toBe(false);
});
