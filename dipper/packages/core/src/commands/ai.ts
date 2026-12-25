// ai.settings.get, ai.model.list, ai.models.set and ai.model.test (concept/models-and-usage.md): the
// AI models the workspace runs on, for admins. ai-providers.ts has the providers and their keys.
import Type from "typebox";
import { listModels } from "../ai/catalog.ts";
import { mayRaiseWorkspace, needsOwnKey, onHostKey } from "../ai/host-key.ts";
import { setModels, unknownProvider } from "../settings/ai.ts";
import { PUBLIC_ONLY } from "../ai/network.ts";
import { resolveProvider, type ResolvedProvider } from "../ai/providers.ts";
import {
  AiModelList,
  AiModelName,
  AiModelsInput,
  AiModelTested,
  AiSettings,
  ProviderId,
} from "../ai/schemas.ts";
import { aiSettings, findModel, keyStatusOf, knownModels, type AiConfig } from "../ai/settings.ts";
import { configuredModels } from "../ai/settings-file.ts";
import { pricedByDipper, type AiCatalog, type AiTrial } from "../ai/ai-catalog.ts";
import { defineCommand, type Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { kept, needsWebServer } from "../kept.ts";
import { NOTHING, strict } from "../strict.ts";
import { limitMessage } from "../usage/caps.ts";
import { atLimit, bookGeneration } from "../ai-calls/generation.ts";

export const aiSettingsGet = defineCommand({
  name: "ai.settings.get",
  description:
    "Shows the AI models the workspace uses: the regular and the fast one, whether simple questions go to the fast one, each AI provider with its address and where its key comes from, never the key, and whether chat can answer.",
  guidance:
    "Read it before changing a model with ai.models.set. Keys and addresses change only on the AI and API keys page in Settings, so send the person there and never ask for a key in a message.",
  input: NOTHING,
  output: AiSettings,
  effects: "read",
  role: "viewer",
  admin: true,
  mcp: "developer",
  run: async (_input, context) => ({
    result: await aiSettings(context, await readClientConfig(context.repoDir)),
  }),
});

/** Why the provider can't be asked for its models, or the key to ask with. */
async function keyToAsk(
  context: Context,
  { id, name, baseUrl, keyless }: ResolvedProvider,
): Promise<{ readonly key: string | undefined } | { readonly problem: string }> {
  if (keyless) {
    return { key: undefined };
  }
  const key = await context.aiKeys?.open(id, baseUrl);
  if (key !== undefined) {
    return { key };
  }
  const { source } = await keyStatusOf(context, id, baseUrl);
  return {
    problem:
      source === "server"
        ? `The server signs in to ${name} in a way that can't list its models.`
        : `${name} has no key to ask with.`,
  };
}

async function modelsOf(
  context: Context,
  config: AiConfig,
  provider: ResolvedProvider,
): Promise<AiModelList> {
  const { id } = provider;
  const known = knownModels(context, config, id);
  const asked = await keyToAsk(context, provider);
  if ("problem" in asked) {
    return { provider: id, from: "dipper", problem: asked.problem, models: known };
  }
  const network = context.aiNetwork ?? PUBLIC_ONLY;
  const list = await listModels(
    { provider, key: asked.key, network, signal: context.signal },
    known,
  );
  // An admin chose these by name, so they stay whether or not the provider lists them.
  const listed = new Set(list.models.map(({ model }) => model));
  const left = configuredModels(config.aiProviders, id)
    .filter(({ model }) => !listed.has(model))
    .map((each) => findModel(context, config, each.model) ?? each);
  return { ...list, models: [...list.models, ...left] };
}

export const aiModelList = defineCommand({
  name: "ai.model.list",
  description:
    "Lists the models an AI provider offers, read from the provider now, with what Dipper knows of each one's price and limits. When the provider gives no list, it says why and lists the models Dipper knows.",
  guidance:
    "Use it before ai.models.set, for the exact name of a model and whether Dipper knows its price.",
  input: Type.Object({ provider: ProviderId }, strict),
  output: AiModelList,
  effects: "read",
  role: "viewer",
  admin: true,
  mcp: "developer",
  run: async ({ provider: id }, context) => {
    const config = await readClientConfig(context.repoDir);
    const provider = resolveProvider(config.aiProviders, id);
    if (provider === undefined) {
      throw unknownProvider(id);
    }
    return { result: await modelsOf(context, config, provider) };
  },
});

export const aiModelsSet = defineCommand({
  name: "ai.models.set",
  description:
    "Chooses the regular and the fast AI model for everyone in the workspace, whether simple questions go to the fast one, how long each thinks, and whether chat is on at all. A field left out stays as it is, and null goes back to Dipper's default. Choosing the first regular model turns chat on. enabled false turns chat off for everyone and keeps the models, keys, limits, and conversations, and true turns it on again. A model Dipper doesn't know needs its price in details, so spending limits count it, and the workspace's own key.",
  example: { regular: { model: "anthropic/claude-<version>" }, thinking: "high" },
  guidance:
    "Read ai.settings.get first, and say what each model is now and becomes. The provider must have a key already. For a model Dipper doesn't know, ask the person for its price per million tokens, and never guess one. Conversations already under way keep their model. Set enabled only when the person asks to turn chat off or on. While it is off, choosing models leaves it off.",
  input: AiModelsInput,
  output: AiSettings,
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: "developer",
  run: async (input, context) => {
    await setModels(context, input);
    return { result: await aiSettings(context, await readClientConfig(context.repoDir)) };
  },
});

const NOTHING_USED = {
  costUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Refuses a model Dipper doesn't know, and one on the host's key that Dipper can't price. */
async function checkKnown(context: Context, aiCatalog: AiCatalog, model: string): Promise<void> {
  const config = await readClientConfig(context.repoDir);
  if (findModel(context, config, model) === undefined) {
    throw new CommandError("not_found", `Dipper doesn't know the model ${model}.`);
  }
  if (!pricedByDipper(aiCatalog, model) && (await onHostKey(context, config.aiProviders, model))) {
    throw new CommandError("conflict", needsOwnKey(model));
  }
}

/** Asks the model, says how long it took, and books what it cost to the person who asked. */
async function tryModel(context: Context, model: string): Promise<AiModelTested> {
  const { aiCatalog } = context;
  if (aiCatalog === undefined) {
    throw needsWebServer(context, "Trying an AI model", "This web server knows no AI models.");
  }
  await checkKnown(context, aiCatalog, model);
  const ledger = kept(context.ledger, "AI model use is");
  const reached = await atLimit(context, ledger, model);
  if (reached !== undefined) {
    const canRaise = await mayRaiseWorkspace(context, await readClientConfig(context.repoDir));
    throw new CommandError("conflict", limitMessage(reached, { canRaise }));
  }
  const started = performance.now();
  const trial: AiTrial = await aiCatalog.test(model, context.signal);
  const seconds = Math.round(performance.now() - started) / 1000;
  const usage = trial.usage ?? NOTHING_USED;
  if (trial.usage !== undefined) {
    const booking = { ctx: context, ledger, writer: aiCatalog, model };
    // A trial that can't say whose key it used counts as the host's.
    const { hostKey = true } = trial;
    await bookGeneration(booking, "test", { usage: trial.usage, hostKey });
  }
  return {
    model,
    ok: trial.ok,
    seconds,
    costUsd: usage.costUsd,
    ...(trial.ok ? {} : { problem: trial.problem }),
  };
}

export const aiModelTest = defineCommand({
  name: "ai.model.test",
  description:
    "Asks an AI model one tiny question to see that it answers, how fast, and what it cost. The cost counts toward this month's spend.",
  input: Type.Object({ model: AiModelName }, strict),
  output: AiModelTested,
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  admin: true,
  run: async ({ model }, context) => ({ result: await tryModel(context, model) }),
});
