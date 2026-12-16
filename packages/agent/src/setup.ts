// Where the agent keeps its conversations, and how it reaches AI models
// (concept/models-and-usage.md#ai-models).
import { preparePrivateSqlite } from "@dipper/core";
import { dirname, join } from "node:path";
import type { Models } from "@earendil-works/pi-ai";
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
  await preparePrivateSqlite(file);
  return openNodeSqliteStorage(file);
}

/**
 * pi-ai's AI models. With Pi's login file, a developer's own subscription on this machine: pi-ai
 * reads the file and refreshes its sign-ins itself, so Dipper never sees them. It also fetches
 * Pi's current list of models, so a model newer than the installed Pi works; when that fetch fails
 * or takes over five seconds, the installed list applies. Without, the providers' API keys, which
 * hosted stacks set.
 */
export async function openModels(
  piAuthFile: string | undefined,
  installedOnly = false,
): Promise<Models> {
  if (piAuthFile === undefined) {
    return builtinModels();
  }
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
