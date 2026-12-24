// Where the agent keeps its conversations, and how it reaches AI models
// (concept/models-and-usage.md#ai-models).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { recoverStreams } from "./recover-stream.ts";
import { preparePrivateSqlite } from "@dipper/core";
import { dirname, join } from "node:path";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

/**
 * The agent's storage: one SQLite file in the stack's data folder, or memory when there is none,
 * as in tests. One process owns the file at a time.
 */
export async function openStorage(dataDir: string | undefined): Promise<Storage> {
  if (dataDir === undefined) {
    return new MemoryStorage();
  }
  const file = join(dataDir, "agent", "pi.sqlite");
  preparePrivateSqlite(file);
  const storage = await openNodeSqliteStorage(file);
  try {
    recoverStreams(file);
    return storage;
  } catch (error) {
    await storage.close(BACKGROUND_CONTEXT);
    throw error;
  }
}

/** OpenAI models the installed pi-ai may not list yet, and the one each is cloned from. */
const EXTRA_OPENAI_MODELS: readonly {
  readonly id: string;
  readonly name: string;
  readonly templateId: string;
}[] = [
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", templateId: "gpt-6.1-sol" },
  { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", templateId: "gpt-6-astra" },
];

/**
 * Adds default OpenAI models newer than the installed pi-ai catalog snapshot by cloning their
 * closest built-in predecessor. Once a newer pi-ai ships them natively, this is a no-op.
 */
function withDefaultOpenAIModels(
  models: ReturnType<typeof builtinModels>,
  openAIFetch: typeof globalThis.fetch | undefined,
): Models {
  const provider = models.getProvider("openai");
  if (provider === undefined) {
    return models;
  }
  const existing = provider.getModels();
  const added: Model<Api>[] = [];
  for (const spec of EXTRA_OPENAI_MODELS) {
    if (existing.some((each) => each.id === spec.id)) {
      continue;
    }
    const template = existing.find((each) => each.id === spec.templateId);
    if (template !== undefined) {
      added.push({ ...template, id: spec.id, name: spec.name });
    }
  }
  if (added.length === 0 && openAIFetch === undefined) {
    return models;
  }
  const getAll = provider.getAllModels?.bind(provider);
  models.setProvider({
    ...provider,
    streamSimple: (model, transcript, options) =>
      provider.streamSimple(
        model,
        transcript,
        openAIFetch === undefined ? options : { fetch: openAIFetch, ...options },
      ),
    getModels: () => [...provider.getModels(), ...added],
    ...(getAll === undefined ? {} : { getAllModels: () => [...getAll(), ...added] }),
  });
  return models;
}

/**
 * Opens pi-ai's models, and its own providers, which a workspace's keys and addresses go on.
 *
 * With Pi's login file, the models are a developer's own subscription on this machine: pi-ai reads
 * the file and refreshes its sign-ins itself, so Dipper never sees them. It also fetches Pi's
 * current list of models, so a model newer than the installed Pi works; when that fetch fails or
 * takes over five seconds, the installed list applies. With `installedOnly` it fetches nothing.
 * Without the file, the models use the providers' API keys, which hosted stacks set.
 */
export async function openModels(
  piAuthFile: string | undefined,
  installedOnly = false,
  observeOpenAI?: (transport: typeof globalThis.fetch) => typeof globalThis.fetch,
): Promise<{ readonly base: Models; readonly builtin: Models }> {
  const builtin = withDefaultOpenAIModels(builtinModels(), observeOpenAI?.(globalThis.fetch));
  return {
    builtin,
    base: piAuthFile === undefined ? builtin : await piLogin(piAuthFile, installedOnly),
  };
}

/** The models a developer's own Pi login reaches. */
async function piLogin(piAuthFile: string, installedOnly: boolean): Promise<Models> {
  // Hosted chat needs only the providers above. Keep the developer credential runtime local.
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  if (installedOnly) {
    // Pi needs a config path to restore its on-disk catalog. Use an empty config rather
    // than loading a developer's provider overrides, endpoints or key commands.
    const models = await ModelRuntime.create({
      authPath: piAuthFile,
      modelsPath: join(import.meta.dirname, "experiment-models.json"),
      modelsStorePath: join(dirname(piAuthFile), "models-store.json"),
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
    await models.refresh({ allowNetwork: false, providers: ["openai-codex"] });
    return models;
  }
  return ModelRuntime.create({
    authPath: piAuthFile,
    modelsPath: null,
    allowModelNetwork: true,
    modelRefreshTimeoutMs: 5000,
  });
}
