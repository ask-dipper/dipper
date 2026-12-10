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
import { requestSpeeds } from "./speed.ts";

const DEV = "sam@acme.com";
const VIEWER = "maya@acme.com";

/** A Codex model with Fast alone, and one OpenAI also serves at Ultrafast. */
const FAST_ONLY = "gpt-6-sol";
const ULTRAFAST = "gpt-6.1-sol";

async function start(
  storage: Storage = new MemoryStorage(),
  { modelId = FAST_ONLY, ultrafast = false } = {},
) {
  const models = createModels();
  const faux = fauxProvider();
  faux.setResponses(Array.from({ length: 6 }, () => fauxAssistantMessage("Done.")));
  models.setProvider(faux.provider);
  models.setProvider(openaiCodexProvider());
  const model = models.getModel("openai-codex", modelId);
  const fake = models.getModels("faux")[0];
  if (model === undefined || fake === undefined) {
    throw new Error("The test model catalog is empty.");
  }
  const stream = models.streamSimple.bind(models);
  const standard = vi
    .spyOn(models, "streamSimple")
    .mockImplementation((_model, context, options) => stream(fake, context, options));
  const faster = vi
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
    ultrafast,
    contextOf: async (email) => {
      const context = await contextFor(config, email, { name: "chat" });
      return { ...context, person: { ...context.person, role: email === DEV ? role : "viewer" } };
    },
    clientOf: async () => contextFor(config, DEV, { name: "chat" }),
  });
  const ask = async (id: string) => {
    await agent.send(DEV, id, { text: "How were sales yesterday?" });
    await agent.idle(DEV, id);
  };
  return {
    agent,
    ask,
    faster,
    standard,
    revoke: () => {
      role = "viewer";
    },
  };
}

it("keeps Fast for one conversation and checks the owner's role on each request", async () => {
  const { agent, ask, faster, standard, revoke } = await start();
  try {
    const first = await agent.create(DEV, { speed: "fast" });
    const second = await agent.create(DEV);
    const speeds = ["standard", "fast"];
    await expect(agent.get(DEV, first.id)).resolves.toMatchObject({ speed: "fast", speeds });
    await expect(agent.get(DEV, second.id)).resolves.toMatchObject({ speed: "standard", speeds });
    await Promise.all([ask(first.id), ask(second.id)]);
    await ask(first.id);
    expect(faster).toHaveBeenCalledTimes(2);
    expect(faster.mock.calls[0]?.[2]).toMatchObject({ serviceTier: "priority" });
    expect(standard).toHaveBeenCalledTimes(1);
    await agent.setSpeed(DEV, first.id, "standard");
    await ask(first.id);
    expect(standard).toHaveBeenCalledTimes(2);
    await agent.setSpeed(DEV, first.id, "fast");
    revoke();
    await ask(first.id);
    expect(standard).toHaveBeenCalledTimes(3);
  } finally {
    await agent.close();
  }
});

it("asks for Ultrafast in the request on a model that offers it", async () => {
  const { agent, ask, faster, standard } = await start(new MemoryStorage(), {
    modelId: ULTRAFAST,
    ultrafast: true,
  });
  try {
    await expect(agent.speeds(DEV)).resolves.toEqual(["standard", "fast", "ultrafast"]);
    const { id } = await agent.create(DEV, { speed: "ultrafast" });
    await expect(agent.get(DEV, id)).resolves.toMatchObject({ speed: "ultrafast" });
    await ask(id);
    expect(standard).not.toHaveBeenCalled();
    const options = faster.mock.calls[0]?.[2];
    expect(options).not.toHaveProperty("serviceTier");
    const model = faster.mock.calls[0]?.[0];
    if (model === undefined) {
      throw new Error("The request did not reach the provider.");
    }
    await expect(options?.onPayload?.({ model: ULTRAFAST }, model)).resolves.toEqual({
      model: ULTRAFAST,
      service_tier: "ultrafast",
    });
    await agent.setSpeed(DEV, id, "fast");
    await ask(id);
    expect(faster.mock.calls[1]?.[2]).toMatchObject({ serviceTier: "priority" });
    expect(faster.mock.calls[1]?.[2]).not.toHaveProperty("onPayload");
  } finally {
    await agent.close();
  }
});

it("offers no Ultrafast until the setting turns it on, and sends a saved one at Standard", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dipper-speed-"));
  const file = join(folder, "pi.sqlite");
  try {
    const on = await start(await openNodeSqliteStorage(file), {
      modelId: ULTRAFAST,
      ultrafast: true,
    });
    const { id } = await on.agent.create(DEV, { speed: "ultrafast" });
    await on.agent.close();
    const off = await start(await openNodeSqliteStorage(file), { modelId: ULTRAFAST });
    try {
      await expect(off.agent.speeds(DEV)).resolves.toEqual(["standard", "fast"]);
      await expect(off.agent.setSpeed(DEV, id, "ultrafast")).rejects.toThrow("doesn't offer");
      await expect(off.agent.get(DEV, id)).resolves.toMatchObject({ speed: "standard" });
      await off.ask(id);
      expect(off.faster).not.toHaveBeenCalled();
      expect(off.standard).toHaveBeenCalledOnce();
    } finally {
      await off.agent.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

it("refuses Ultrafast on a model that offers only Fast", async () => {
  const { agent } = await start(new MemoryStorage(), { ultrafast: true });
  try {
    await expect(agent.speeds(DEV)).resolves.toEqual(["standard", "fast"]);
    await expect(agent.create(DEV, { speed: "ultrafast" })).rejects.toThrow(
      "doesn't offer the ultrafast speed",
    );
    const { id } = await agent.create(DEV);
    await expect(agent.setSpeed(DEV, id, "ultrafast")).rejects.toThrow("it offers: standard, fast");
  } finally {
    await agent.close();
  }
});

it("rejects a faster speed for a viewer and does not let someone else change a conversation", async () => {
  const { agent } = await start();
  try {
    const viewer = await agent.create(VIEWER);
    await expect(agent.speeds(VIEWER)).resolves.toEqual([]);
    await expect(agent.create(VIEWER, { speed: "fast" })).rejects.toThrow("Only Developers");
    await expect(agent.setSpeed(VIEWER, viewer.id, "fast")).rejects.toThrow("Only Developers");
    await expect(agent.get(VIEWER, viewer.id)).resolves.not.toHaveProperty("speed");
    const owned = await agent.create(DEV);
    await expect(agent.setSpeed(VIEWER, owned.id, "fast")).rejects.toThrow(
      "There is no conversation",
    );
  } finally {
    await agent.close();
  }
});

it("keeps the chosen conversation Fast after the server reopens its store", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dipper-speed-"));
  const file = join(folder, "pi.sqlite");
  try {
    const first = await start(await openNodeSqliteStorage(file));
    const { id } = await first.agent.create(DEV);
    try {
      await first.agent.setSpeed(DEV, id, "fast");
    } finally {
      await first.agent.close();
    }
    const reopened = await start(await openNodeSqliteStorage(file));
    try {
      await expect(reopened.agent.get(DEV, id)).resolves.toMatchObject({ speed: "fast" });
      await reopened.ask(id);
      expect(reopened.faster).toHaveBeenCalledOnce();
    } finally {
      await reopened.agent.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

it("doesn't carry a faster request's speed to a later request after it failed before the provider call", () => {
  const speeds = requestSpeeds();
  speeds.decide("session-1", "ultrafast");
  // The request aborts here, so nothing takes its decision. The speed is then set to Standard.
  speeds.decide("session-1", "standard");
  expect(speeds.take("session-1")).toBe("standard");
  speeds.decide("session-1", "fast");
  expect(speeds.take("session-1")).toBe("fast");
  expect(speeds.take("session-1")).toBe("standard");
  expect(speeds.take(undefined)).toBe("standard");
});
