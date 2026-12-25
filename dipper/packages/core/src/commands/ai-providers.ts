// ai.key.set, ai.key.remove, ai.provider.save and ai.provider.remove (concept/models-and-usage.md
// #providers-and-keys): where the workspace's AI requests go, and the keys they carry. Only the
// page in Settings and the CLI run these, never the chat or MCP, since an address decides who reads every
// conversation. Only the page's form and the CLI send a key, and no result, error, or commit holds one.
import Type from "typebox";
import { pricedByDipper } from "../ai/ai-catalog.ts";
import { parseBaseUrl } from "../ai/base-url.ts";
import { checkKey, type KeyCheck } from "../ai/catalog.ts";
import { removeProvider, ROLE_WORDS, saveProvider, unknownProvider } from "../settings/ai.ts";
import { checkReturn, forgetHeldOnHost, withoutSaved } from "../ai/host-key.ts";
import { checkJevKey } from "../ai/jev-key.ts";
import { cannotKeepKeys, cleanKey, type AiKeys } from "../ai/keys.ts";
import { PUBLIC_ONLY } from "../ai/network.ts";
import { resolveProvider } from "../ai/providers.ts";
import {
  AiKeyInput,
  AiKeySaved,
  AiKeyStatus,
  AiProviderInput,
  AiSettings,
  ProviderId,
  TYPESAFE_ORIGIN,
} from "../ai/schemas.ts";
import { TYPESAFE } from "../ai-presets.ts";
import { aiSettings, keyStatusOf, providerIdOf, roleModels, rolesOf } from "../ai/settings.ts";
import { defineCommand, type Context } from "../command.ts";
import { readClientConfig, type ClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock } from "../repo/lock.ts";
import { strict } from "../strict.ts";
import { signedIn } from "../surface.ts";

/** Whose key it is, where it goes, and how to ask whether it works. */
interface KeyOwner {
  readonly name: string;
  readonly address: string;
  readonly keyless: boolean;
  readonly check: (key: string) => Promise<KeyCheck>;
}

function ownerOf(
  context: Context,
  { aiProviders }: Pick<ClientConfig, "aiProviders">,
  id: string,
): KeyOwner {
  const { signal, aiNetwork: network = PUBLIC_ONLY } = context;
  if (id === TYPESAFE) {
    const check = async (key: string) => checkJevKey(key, { signal });
    return { name: "TypeSafe", address: TYPESAFE_ORIGIN, keyless: false, check };
  }
  const provider = resolveProvider(aiProviders, id);
  if (provider === undefined) {
    throw unknownProvider(id);
  }
  return {
    name: provider.name,
    address: provider.baseUrl,
    keyless: provider.keyless,
    check: async (key) => checkKey({ provider, key, network, signal }),
  };
}

/** The owner as the config has it now. Refuses once its address isn't the one the form showed. */
async function shownOwner(context: Context, id: string, showed: string): Promise<KeyOwner> {
  const owner = ownerOf(context, await readClientConfig(context.repoDir), id);
  if (owner.keyless) {
    throw new CommandError("conflict", `${owner.name} takes no key.`);
  }
  if (parseBaseUrl(showed) !== owner.address) {
    throw new CommandError(
      "conflict",
      `${owner.name}'s address changed since this page opened, so the key wasn't sent. Reload the page and enter it again.`,
    );
  }
  return owner;
}

function keysToSave({ surface, aiKeys }: Context): AiKeys {
  if (!signedIn(surface)) {
    throw new CommandError(
      "forbidden",
      "Sign in to Dipper’s web app and enter the key on the AI and API keys page in Settings, or run ai.key.set on its CLI.",
    );
  }
  if (aiKeys?.canSave !== true) {
    throw cannotKeepKeys();
  }
  return aiKeys;
}

export const aiKeySet = defineCommand({
  name: "ai.key.set",
  webSession: true,
  description:
    "Checks an AI provider's key with the provider, or Jev's with TypeSafe, then keeps it encrypted on the server, for that provider's address only. Only the form on the web and the CLI send it, never an AI model. A key the provider refuses isn't kept. Returns where the key stands, never the key.",
  input: AiKeyInput,
  output: AiKeySaved,
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  admin: true,
  run: async ({ provider, key: typed, baseUrl }, context) => {
    const keys = keysToSave(context);
    const key = cleanKey(typed);
    const asked = await (await shownOwner(context, provider, baseUrl)).check(key);
    if (asked.result === "refused") {
      throw new CommandError("invalid_input", `${asked.problem} It wasn't saved.`);
    }
    // The address may have changed while the provider was asked, so look again under the lock.
    const status = await withWriteLock(
      context.repoDir,
      async () => {
        const { address } = await shownOwner(context, provider, baseUrl);
        const { email: setBy } = context.person;
        return keys.save({ provider, address, key, setBy, setAt: context.now() });
      },
      { signal: context.signal },
    );
    const checked = asked.result === "accepted";
    return {
      result: { provider, key: status, checked, ...(checked ? {} : { note: asked.problem }) },
    };
  },
});

/** Whether the host has a key for the address, and lets the provider's models in use run on it. */
function hostCanTakeOver(
  { aiKeys, aiCatalog }: Context,
  config: ClientConfig,
  id: string,
  address: string,
): boolean {
  const { primary, fast } = roleModels(config);
  return (
    aiKeys?.hasServerKey(id, address) === true &&
    (aiCatalog === undefined ||
      [primary, fast]
        .filter((model) => providerIdOf(model) === id)
        .every((model) => pricedByDipper(aiCatalog, model)))
  );
}

/** Removes the saved key, unless that puts Dipper on the host's under a limit raised since. */
async function removeKey(context: Context, id: string): Promise<void> {
  const { aiKeys } = context;
  if (aiKeys === undefined) {
    return;
  }
  const config = await readClientConfig(context.repoDir);
  await checkReturn(context, config, { config, aiKeys: withoutSaved(aiKeys, id) });
  await aiKeys.remove(id);
  await forgetHeldOnHost(context, config);
}

/** Refuses while the regular or the fast model would be left with no key. */
async function mustBeSpare(context: Context, id: string): Promise<void> {
  const config = await readClientConfig(context.repoDir);
  const { name, address } = ownerOf(context, config, id);
  const [role] = rolesOf(config, id).filter((each) => each !== "fallback");
  if (config.models === undefined || role === undefined) {
    return;
  }
  const { source } = await keyStatusOf(context, id, address);
  if (source === "saved" && !hostCanTakeOver(context, config, id, address)) {
    const word = ROLE_WORDS[role];
    throw new CommandError(
      "conflict",
      `The ${word} model runs on this key. Choose a ${word} model from another provider than ${name} first, or replace the key.`,
    );
  }
}

export const aiKeyRemove = defineCommand({
  name: "ai.key.remove",
  description:
    "Deletes an AI provider's saved key, or Jev's. It can't be undone; entering the key again takes its form. A key set on the server is used from then on. Refused while the regular or the fast model runs on the key.",
  input: Type.Object({ provider: ProviderId }, strict),
  output: Type.Object({ provider: ProviderId, key: AiKeyStatus }),
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  admin: true,
  run: async ({ provider }, context) => {
    await withWriteLock(
      context.repoDir,
      async () => {
        await mustBeSpare(context, provider);
        await removeKey(context, provider);
      },
      { signal: context.signal },
    );
    const { address } = ownerOf(context, await readClientConfig(context.repoDir), provider);
    return { result: { provider, key: await keyStatusOf(context, provider, address) } };
  },
});

export const aiProviderSave = defineCommand({
  name: "ai.provider.save",
  description:
    "Adds an AI provider that takes OpenAI or Anthropic requests, such as your own gateway, or changes where a provider's requests go. A key belongs to the address it was entered for, so any change of address deletes the saved key.",
  example: { name: "Acme gateway", api: "openai-completions", baseUrl: "https://ai.acme.com/v1" },
  input: AiProviderInput,
  output: AiSettings,
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  admin: true,
  run: async (input, context) => {
    await saveProvider(context, input);
    return { result: await aiSettings(context, await readClientConfig(context.repoDir)) };
  },
});

export const aiProviderRemove = defineCommand({
  name: "ai.provider.remove",
  description:
    "Removes an AI provider an admin added, with its models and its saved key. Refused while a model in use is one of its own.",
  input: Type.Object({ id: ProviderId }, strict),
  output: AiSettings,
  effects: "write",
  mcp: false,
  agent: false,
  role: "viewer",
  admin: true,
  run: async ({ id }, context) => {
    await removeProvider(context, id);
    return { result: await aiSettings(context, await readClientConfig(context.repoDir)) };
  },
});
