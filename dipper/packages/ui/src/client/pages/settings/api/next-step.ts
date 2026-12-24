// What an admin does next to get chat answering, or nothing when it does.
import {
  isReady,
  listed,
  type AiProvider,
  type AiSettings,
  type UsageStatus,
} from "@dipper/core/browser";
import { onHostKey, providerOf } from "./names.ts";

export type NextStep =
  | { readonly kind: "key"; readonly text: string; readonly provider: AiProvider }
  | { readonly kind: "turn_on"; readonly text: string }
  /** An admin turned chat off, and one press turns it on as it was. */
  | { readonly kind: "back_on"; readonly text: string }
  /** Another provider can answer, once one of its models is chosen. */
  | { readonly kind: "choose"; readonly text: string }
  | { readonly kind: "limit"; readonly text: string }
  /** The host pays for no more, so the admin's own key takes over from the host's. */
  | { readonly kind: "own_key"; readonly text: string; readonly provider: AiProvider }
  /** Nothing an admin can do here, so only the words. */
  | { readonly kind: "ask"; readonly text: string };

/** Only a limit stops a chat that is on: the workspace's first, then the host's. */
function limitReached(settings: AiSettings, usage: UsageStatus): NextStep | undefined {
  const { spentUsd, ceilingUsd, canRaiseWorkspace, host } = usage;
  if (ceilingUsd !== null && spentUsd >= ceilingUsd) {
    const text = "Dipper stopped answering: the workspace reached its limit for this month.";
    return canRaiseWorkspace
      ? { kind: "limit", text }
      : ownKey(
          settings,
          onHostKey(settings),
          `${text} Only your host can raise it while Dipper runs on their key.`,
        );
  }
  const regular = providerOf(settings, settings.regular.model);
  return host?.used === true && regular?.key.source === "server"
    ? ownKey(
        settings,
        regular,
        "Dipper stopped answering: the AI your host pays for is used up for this month.",
      )
    : undefined;
}

/** Offers the admin's own key where one can be entered. */
const ownKey = (
  { canSaveKeys }: AiSettings,
  provider: AiProvider | undefined,
  text: string,
): NextStep =>
  provider === undefined || !canSaveKeys
    ? { kind: "ask", text }
    : { kind: "own_key", text, provider };

/** `usage` is the month's, once it is read. */
export function nextStep(settings: AiSettings, usage?: UsageStatus): NextStep | undefined {
  if (settings.chat === "on") {
    return usage === undefined ? undefined : limitReached(settings, usage);
  }
  return toAnswer(settings);
}

function toAnswer(settings: AiSettings): NextStep {
  const { chat, regular, canSaveKeys, providers } = settings;
  const provider = providerOf(settings, regular.model);
  const notSetUp = chat === "not_set_up";
  if (chat === "off") {
    return {
      kind: "back_on",
      text: "An admin turned AI chat off. Models, keys, limits and conversations are kept.",
    };
  }
  if (notSetUp && (regular.ready || provider === undefined)) {
    return {
      kind: "turn_on",
      text: `Chat isn’t set up yet. Turn it on with ${regular.name}, or choose another model.`,
    };
  }
  if (provider === undefined || isReady(provider)) {
    return {
      kind: "ask",
      text: `Chat can’t answer, because ${regular.name} isn’t available. Choose another regular model.`,
    };
  }
  const others = providers.filter(isReady).map(({ name }) => name);
  if (notSetUp && others.length > 0) {
    return {
      kind: "choose",
      text: `Chat isn’t set up yet. Choose a regular model from ${listed(others, "or")} to turn it on.`,
    };
  }
  return needsKey(provider, notSetUp, canSaveKeys);
}

/** The regular model's provider has no key that works. */
function needsKey(provider: AiProvider, notSetUp: boolean, canSaveKeys: boolean): NextStep {
  const { name } = provider;
  const again = provider.key.source === "unreadable";
  if (!canSaveKeys) {
    const text = notSetUp
      ? `Chat isn’t set up yet, and ${name} has no key.`
      : `Chat can’t answer, because ${name} has no key.`;
    return { kind: "ask", text };
  }
  if (notSetUp) {
    // The Models card says that choosing any model turns chat on.
    const first = again ? `Enter the ${name} key again` : `Add ${name}’s key`;
    return { kind: "key", provider, text: `Chat isn’t set up yet. ${first} to start.` };
  }
  return {
    kind: "key",
    provider,
    text: again
      ? `Chat can’t answer until you enter the ${name} key again.`
      : `Chat can’t answer until ${name} has a key. You can also choose a model from another provider.`,
  };
}
