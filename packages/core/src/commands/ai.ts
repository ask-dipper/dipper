// The ai.* commands behind Settings → AI chat (concept/settings.md#workspace): an admin connects a
// provider, tests it, chooses the model, and turns chat on or off. No AI model runs them: the agent
// can't change what it runs on, and a key never passes through a conversation.
import Type from "typebox";
import { AiProviderId, AiSetupView, AiTestResult } from "../ai/schema.ts";
import type { AiSetup } from "../ai/port.ts";
import { saveChatSettings } from "../ai/settings.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { NOTHING } from "../strict.ts";
import { signedIn } from "../surface.ts";
import { atLimit, bookGeneration } from "../usage/generation.ts";

const ADMINS = { role: "viewer", admin: true, mcp: false, agent: false } as const;

const Model = Type.String({
  pattern: "^[a-z0-9][a-z0-9-]*/\\S+$",
  maxLength: 200,
  description: "The AI model as provider/model, as ai.get lists it.",
});

function setupOf({ ai }: Context): AiSetup {
  if (ai === undefined) {
    throw new CommandError("not_set_up", "Open Settings → AI chat in Dipper's web app.");
  }
  return ai;
}

async function viewOf(context: Context): Promise<AiSetupView> {
  const view = await setupOf(context).view();
  return { ...view, ceilingUsd: context.caps?.ceilingUsd ?? null };
}

/** The setup, unless the server was started with a model of its own, which settings can't change. */
async function changeable(context: Context): Promise<AiSetupView> {
  const view = await viewOf(context);
  if (view.managedBy !== "workspace") {
    throw new CommandError(
      "conflict",
      "Dipper was started with its own AI model. Whoever runs it changes it there.",
    );
  }
  return view;
}

/** Refuses a model Dipper doesn't list, except the one already in use, which an operator may have named. */
function checkModel(view: AiSetupView, model: string): void {
  const listed = view.providers.some(({ models }) => models.some(({ id }) => id === model));
  if (!listed && model !== view.model) {
    throw new CommandError("invalid_input", `Dipper doesn't offer the AI model ${model}.`);
  }
}

/**
 * A provider's key as pasted. A personal plan's sign-in token is refused: it belongs to one person,
 * and the provider's terms don't let it answer other people (concept/models-and-usage.md).
 */
function apiKey(pasted: string): string {
  const key = pasted.trim();
  if (!/^[\x21-\x7e]+$/u.test(key)) {
    throw new CommandError("invalid_input", "Paste the API key on its own, with no spaces.");
  }
  if (key.startsWith("sk-ant-oat") || key.startsWith("eyJ") || key.startsWith("{")) {
    throw new CommandError(
      "invalid_input",
      "That's a personal sign-in, not an API key. Create an API key for this workspace in the provider's console.",
    );
  }
  return key;
}

const aiGet = defineCommand({
  ...ADMINS,
  name: "ai.get",
  description:
    "Shows admins whether AI chat is on, why not when it isn't, its AI model, the models they can choose, and which providers have a key, never the key.",
  input: NOTHING,
  output: AiSetupView,
  effects: "read",
  run: async (_input, context) => ({ result: await viewOf(context) }),
});

const aiKeySet = defineCommand({
  ...ADMINS,
  name: "ai.key.set",
  webSession: true,
  description:
    "Saves an AI provider's API key for the workspace's chat, or replaces it, for admins. Only the form in Settings sends it. Returns the setup, never the key.",
  input: Type.Object(
    { provider: AiProviderId, key: Type.String({ minLength: 1, maxLength: 1000 }) },
    { additionalProperties: false },
  ),
  output: AiSetupView,
  effects: "write",
  run: async ({ provider, key }, context) => {
    if (!signedIn(context.surface)) {
      throw new CommandError("forbidden", "Sign in to Dipper's web app to save a key.");
    }
    const ai = setupOf(context);
    await ai.saveKey(provider, apiKey(key), context.person.email);
    await ai.apply();
    return { result: await viewOf(context) };
  },
});

const aiKeyRemove = defineCommand({
  ...ADMINS,
  name: "ai.key.remove",
  description:
    "Deletes an AI provider's API key saved in Settings, for admins. Chat stops when its AI model needs that key. The provider still accepts the key until someone revokes it there.",
  input: Type.Object({ provider: AiProviderId }, { additionalProperties: false }),
  output: AiSetupView,
  effects: "write",
  run: async ({ provider }, context) => {
    const ai = setupOf(context);
    await ai.removeKey(provider);
    await ai.apply();
    return { result: await viewOf(context) };
  },
});

const aiTest = defineCommand({
  ...ADMINS,
  name: "ai.test",
  description:
    "Asks an AI model for one short reply with the workspace's key, to check that the key and model work, for admins. The provider charges for it, usually well under a cent, and it counts toward the month's AI use.",
  input: Type.Object({ model: Model }, { additionalProperties: false }),
  output: AiTestResult,
  effects: "external",
  run: async ({ model }, context) => {
    const ai = setupOf(context);
    const ledger = kept(context.ledger, "AI model use is");
    checkModel(await viewOf(context), model);
    if (await atLimit(context, ledger)) {
      throw new CommandError("conflict", "This month's AI limit has been reached.");
    }
    const { problem, usage } = await ai.test(model);
    if (usage.costUsd > 0) {
      const writer = ai.alert === undefined ? {} : { alert: ai.alert };
      await bookGeneration({ ctx: context, ledger, writer, model }, "test", usage);
    }
    const failed = problem === undefined ? {} : { problem };
    return { result: { ok: problem === undefined, ...failed, costUsd: usage.costUsd } };
  },
});

const aiSet = defineCommand({
  ...ADMINS,
  name: "ai.set",
  description:
    "Turns the workspace's AI chat on or off for everyone, and chooses the AI model new conversations use, for admins. Saved in dipper.config.yaml as a commit.",
  input: Type.Object(
    { enabled: Type.Boolean(), model: Type.Optional(Model) },
    { additionalProperties: false },
  ),
  output: AiSetupView,
  effects: "write",
  run: async ({ enabled, model }, context) => {
    const view = await changeable(context);
    if (model !== undefined) {
      checkModel(view, model);
    }
    if (enabled) {
      checkKey(view, model ?? view.model);
    }
    await saveChatSettings(context, { enabled, model });
    await setupOf(context).apply();
    return { result: await viewOf(context) };
  },
});

/** Turning chat on takes a model, and a key for its provider when it is one admins connect here. */
function checkKey(view: AiSetupView, model: string | null): void {
  if (model === null) {
    throw new CommandError("invalid_input", "Choose an AI model first.");
  }
  const provider = view.providers.find(({ id }) => model.startsWith(`${id}/`));
  if (provider?.key.source === "none") {
    throw new CommandError("conflict", `Save an API key for ${provider.name} first.`);
  }
}

export const aiCommands = [aiGet, aiKeySet, aiKeyRemove, aiTest, aiSet];
