// What an admin does next to get chat answering, or nothing when it does.
import { listed, type AiProvider, type AiSettings, type UsageStatus } from "@dipper/core/browser";
import { isReady, providerOf } from "./names.ts";

export type NextStep =
  | { readonly kind: "key"; readonly text: string; readonly provider: AiProvider }
  | { readonly kind: "turn_on"; readonly text: string }
  /** Another provider can answer, once one of its models is chosen. */
  | { readonly kind: "choose"; readonly text: string }
  | { readonly kind: "limit"; readonly text: string }
  /** Nothing an admin can do here, so only the words. */
  | { readonly kind: "ask"; readonly text: string };

/** Only the workspace's limit stops a chat that is on. */
function limitReached({ spentUsd, ceilingUsd }: UsageStatus): NextStep | undefined {
  return ceilingUsd === null || spentUsd < ceilingUsd
    ? undefined
    : {
        kind: "limit",
        text: "Dipper stopped answering: the workspace reached its limit for this month.",
      };
}

/** `usage` is the month's, once it is read. */
export function nextStep(settings: AiSettings, usage?: UsageStatus): NextStep | undefined {
  if (settings.chat === "on") {
    return usage === undefined ? undefined : limitReached(usage);
  }
  return toAnswer(settings);
}

function toAnswer(settings: AiSettings): NextStep {
  const { chat, regular, canSaveKeys, providers } = settings;
  const provider = providerOf(settings, regular.model);
  if (chat === "off" && (regular.ready || provider === undefined)) {
    return {
      kind: "turn_on",
      text: `Chat is off. Turn it on with ${regular.name}, or choose another model.`,
    };
  }
  if (provider === undefined || isReady(provider)) {
    return {
      kind: "ask",
      text: `Chat can’t answer, because ${regular.name} isn’t available. Choose another regular model.`,
    };
  }
  const others = providers.filter(isReady).map(({ name }) => name);
  if (chat === "off" && others.length > 0) {
    return {
      kind: "choose",
      text: `Chat is off. Choose a regular model from ${listed(others, "or")} to turn it on.`,
    };
  }
  return needsKey(provider, chat === "off", canSaveKeys);
}

/** The regular model's provider has no key that works. */
function needsKey(provider: AiProvider, off: boolean, canSaveKeys: boolean): NextStep {
  const state = off ? "Chat is off" : "Chat can’t answer";
  if (!canSaveKeys) {
    return { kind: "ask", text: `${state}, because ${provider.name} has no key.` };
  }
  const again = provider.key.source === "unreadable";
  return {
    kind: "key",
    provider,
    // While chat is off, the Models card says that choosing any model turns it on.
    text: again
      ? `${state} until you enter the ${provider.name} key again.`
      : `${state} until ${provider.name} has a key.${off ? "" : " You can also choose a model from another provider."}`,
  };
}
