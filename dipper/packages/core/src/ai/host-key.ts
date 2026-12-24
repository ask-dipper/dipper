// The host's AI keys: the ones in the server's environment, which only whoever hosts Dipper sets,
// changes or removes (concept/models-and-usage.md#caps). No command reads or changes one. What may
// be spent on them is the host's own limit, DIPPER_AI_HOST_LIMIT, which no command changes either.
import type { Context } from "../command.ts";
import type { ClientConfig } from "../context.ts";
import { CommandError } from "../errors.ts";
import type { AiKeys } from "./keys.ts";
import { AI_PRESETS, RESERVED_PROVIDERS } from "./presets.ts";
import { resolveProvider } from "./providers.ts";
import { providerIdOf } from "./ready.ts";
import { modelIdOf, roleModels, type AiConfig } from "./settings.ts";
import type { AiProvidersSettings } from "./settings-file.ts";

type HostParts = Pick<Context, "aiKeys" | "aiHost">;

/** A developer's own ChatGPT login, which is nobody's key. */
const LOGIN_PROVIDER = "openai-codex";

/** Whether the next request to the model would go out on the host's key. */
export async function onHostKey(
  { aiKeys, aiHost }: HostParts,
  aiProviders: AiProvidersSettings,
  model: string,
): Promise<boolean> {
  if (aiKeys === undefined || aiHost?.login === true) {
    return false;
  }
  const id = providerIdOf(model);
  const provider = resolveProvider(aiProviders, id);
  if (provider === undefined) {
    // One dipper.config.yaml names by hand, such as google: only the server can hold its key.
    return RESERVED_PROVIDERS.has(id) && id !== LOGIN_PROVIDER;
  }
  return !provider.keyless && (await aiKeys.status(id, provider.baseUrl)).source === "server";
}

/** Why a model Dipper can't price doesn't run on the host's key. */
export function needsOwnKey(model: string): string {
  return `Dipper doesn't know what ${modelIdOf(model)} costs, so it can't run on your host's AI key. Use your own key for this model.`;
}

/** Whether the regular, fast or backup model, or the one the server was started with, is on a host key. */
export async function usesHostKey(context: Context, config: AiConfig): Promise<boolean> {
  const pinned = context.aiCatalog?.pinnedModel;
  const models = [...Object.values(roleModels(config)), ...(pinned === undefined ? [] : [pinned])];
  const found = await Promise.all(
    models.map(async (model) => onHostKey(context, config.aiProviders, model)),
  );
  return found.includes(true);
}

/** Whether the workspace's limit is all that stands between the host's key and any spend. */
const undecided = ({ aiHost }: Pick<Context, "aiHost">): boolean =>
  aiHost?.limit === undefined && aiHost?.local !== true && aiHost?.login !== true;

/**
 * The workspace's limit as it was when Dipper last ran on the host's key, in US dollars a month. While
 * the host hasn't decided, the month's spend may not pass it on that key, whatever models Dipper has
 * now and however far the limit went up since. Undefined where nothing is held, and 0 where Dipper
 * can't read it.
 */
export async function heldLimitUsd(context: HostParts): Promise<number | undefined> {
  const held = undecided(context) ? await context.aiKeys?.heldLimit.read() : undefined;
  return held === "unreadable" ? 0 : (held ?? undefined);
}

/**
 * Whether an admin may raise or clear the workspace's limit. While the host hasn't said what they
 * pay for, the workspace's limit is all that stands between their key and any spend.
 */
export async function mayRaiseWorkspace(context: Context, config: AiConfig): Promise<boolean> {
  return !undecided(context) || !(await usesHostKey(context, config));
}

/** What says whether Dipper runs on the host's key, and up to which workspace limit. */
type LimitedConfig = AiConfig & Pick<ClientConfig, "caps">;

/**
 * Before the workspace's limit changes, under the write lock: off the host's key, remembers what the
 * limit was on it, once. On it, the limit itself is the one that holds.
 */
export async function holdLimit(context: Context, config: LimitedConfig): Promise<void> {
  const { aiKeys } = context;
  const hostHasKey = AI_PRESETS.some(
    ({ id, baseUrl }) => aiKeys?.hasServerKey(id, baseUrl) === true,
  );
  if (aiKeys === undefined || !hostHasKey || !undecided(context)) {
    return;
  }
  if (await usesHostKey(context, config)) {
    await forgetHeldOnHost(context, config);
  } else {
    await holdNow(aiKeys, config);
  }
}

/** Holds the limit as it is, unless one is held since before it changed. */
async function holdNow({ heldLimit }: AiKeys, { caps }: LimitedConfig): Promise<void> {
  if ((await heldLimit.read()) === undefined) {
    await heldLimit.keep(caps?.ceilingUsd ?? null);
  }
}

/**
 * As a change of models takes Dipper off the host's key, remembers the limit it leaves with. Once it
 * has left, nothing says that a key only the server can hold, such as Google's, was in use.
 */
export async function holdOnLeaving(
  context: Context,
  before: LimitedConfig,
  after: LimitedConfig,
): Promise<void> {
  const { aiKeys } = context;
  if (aiKeys?.canSave !== true || !undecided(context)) {
    return;
  }
  if ((await usesHostKey(context, before)) && !(await usesHostKey(context, after))) {
    await holdNow(aiKeys, before);
  }
}

/** The keys as they would be without the provider's saved one. */
export function withoutSaved(aiKeys: AiKeys, id: string): AiKeys {
  return {
    ...aiKeys,
    status: async (provider, address) =>
      provider === id
        ? { source: aiKeys.hasServerKey(provider, address) ? "server" : "none" }
        : aiKeys.status(provider, address),
  };
}

/**
 * Refuses a change that puts Dipper back on the host's key under a higher workspace limit than it
 * last had there. `after` is the config and the keys as the change would leave them.
 */
export async function checkReturn(
  context: Context,
  before: LimitedConfig,
  after: { readonly config: LimitedConfig; readonly aiKeys: AiKeys | undefined },
): Promise<void> {
  const held = await heldLimitUsd(context);
  if (held === undefined || isWithin(after.config, held)) {
    return;
  }
  const returns =
    !(await usesHostKey(context, before)) &&
    (await usesHostKey({ ...context, aiKeys: after.aiKeys }, after.config));
  if (returns) {
    const isLost = (await context.aiKeys?.heldLimit.read()) === "unreadable";
    throw new CommandError(
      "conflict",
      isLost
        ? "This puts Dipper back on your host's AI key, but it can't read what the workspace limit was there. Ask your host to check Dipper's data folder, or keep your own key."
        : `This puts Dipper back on your host's AI key, where the workspace limit was $${String(held)}. Lower the workspace limit to that first, or ask your host to raise it.`,
    );
  }
}

const isWithin = ({ caps }: LimitedConfig, held: number): boolean =>
  (caps?.ceilingUsd ?? Infinity) <= held;

/**
 * Once Dipper is on the host's key under a limit no higher than the one held, that limit is again
 * the one that holds. A higher one, as a file changed by hand can have, leaves the held one in place.
 */
export async function forgetHeldOnHost(context: Context, config: LimitedConfig): Promise<void> {
  const held = (await heldLimitUsd(context)) ?? Infinity;
  if (isWithin(config, held) && (await usesHostKey(context, config))) {
    await context.aiKeys?.heldLimit.forget();
  }
}
